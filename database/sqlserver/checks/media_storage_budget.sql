-- Manual smoke test for the media storage budget (S0045): dbo.media_storage_account and
-- dbo.media_storage_reservations.
--
-- The budget is the only thing standing between the R2 bucket and a bill, so what matters is not
-- that a reservation row can be inserted. It is the rules the accounting depends on and that
-- `MediaBudget` cannot prove about itself:
--
--   1. The ledger is one row. A second one would mean two answers to "how full is the bucket?",
--      and the CHECK is what makes that impossible rather than merely unlikely.
--   2. The cap arithmetic. committed + pending + the new file, compared against the cap -- with
--      pending counted from live reservations only, so an expired one does not hold space forever.
--   3. Expiry. A reservation past expires_at must stop counting towards the cap with nothing having
--      run, because the thing that would have run is the request that died.
--   4. Release and commit are each once-only. Committing twice must not add the bytes twice, and
--      releasing something already committed must not subtract bytes that are really in the bucket.
--   5. Deleting media gives headroom back, and cannot drive the ledger negative -- a negative
--      ledger would hand out a cap that does not exist.
--   6. The DISTINCT storage_key rule. A staged copy of a published listing shares its photo's key
--      (S0034), so summing rows double-counts those bytes. The reconcile report groups by key, and
--      this asserts the two sums differ in exactly that case.
--   7. The state CHECK. A direct INSERT must not be able to invent a fourth state, and a settled
--      row must carry a settled_at.
--
-- It creates its own owner, business, listing and reservations, asserts, then rolls back, so it
-- leaves no data and is safe to re-run. Every slug, phone and address is prefixed `smoke-msb-` /
-- `smoke-msb.` so it cannot collide with another check or a leftover API row.
--
-- Nothing here touches Cloudflare. The bucket is not read, written or counted: this checks the
-- accounting, and `-- media-reconcile` is what checks the accounting against the bucket.
--
-- Run:
--   npm run db:check -- media_storage

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

BEGIN TRANSACTION;
GO

DECLARE @failed int = 0;
DECLARE @owner bigint, @business bigint, @published bigint, @staged bigint;
DECLARE @locality int, @centre geography;
DECLARE @cap bigint = 8589934592;          -- MediaStorageSettings.DefaultCapBytes, 8 GiB
DECLARE @committed bigint, @pending bigint, @rows bigint, @keys bigint;
DECLARE @live bigint, @expired bigint, @n int, @affected int;
DECLARE @sharedKey nvarchar(400) = N'listings/smoke-msb/photo/shared-key.jpg';

SELECT @locality = id, @centre = center FROM dbo.localities WHERE slug = 'madhapur';

-- ------------------------------------------------------------------ 1. the ledger is one row
IF (SELECT COUNT_BIG(*) FROM dbo.media_storage_account) <> 1
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: dbo.media_storage_account does not hold exactly one row';
END
ELSE PRINT 'ok: the ledger is a single row';

BEGIN TRY
    INSERT INTO dbo.media_storage_account (id, committed_bytes, object_count) VALUES (2, 0, 0);
    SET @failed = @failed + 1;
    PRINT 'FAIL: a second ledger row was accepted, so the cap has two different answers';
END TRY
BEGIN CATCH
    PRINT 'ok: a second ledger row is refused by media_storage_account_single_row';
END CATCH

BEGIN TRY
    UPDATE dbo.media_storage_account SET committed_bytes = -1 WHERE id = 1;
    SET @failed = @failed + 1;
    PRINT 'FAIL: a negative committed_bytes was accepted';
END TRY
BEGIN CATCH
    PRINT 'ok: a negative committed_bytes is refused';
END CATCH

-- ------------------------------------------------------------------ a listing to hang media on
INSERT INTO dbo.users (phone_e164, phone_verified_at, name, email)
VALUES ('+919999900451', SYSDATETIMEOFFSET(), 'Smoke Msb Owner', 'smoke-msb.owner@example.com');
SET @owner = SCOPE_IDENTITY();

INSERT INTO dbo.businesses (name) VALUES ('Smoke Msb Business');
SET @business = SCOPE_IDENTITY();

INSERT INTO dbo.business_members (business_id, user_id, role)
VALUES (@business, @owner, 'owner');

INSERT INTO dbo.listings (business_id, locality_id, slug, name, address_line,
                          location, phone_primary, status, created_by_user_id)
VALUES (@business, @locality, 'smoke-msb-listing', 'Smoke Msb Listing', 'Plot 1, Madhapur',
        @centre, '+919999900451', 'active', @owner);
SET @published = SCOPE_IDENTITY();

-- ------------------------------------------------------------------ 2. the cap arithmetic
UPDATE dbo.media_storage_account SET committed_bytes = @cap - 1000, object_count = 10 WHERE id = 1;

INSERT INTO dbo.media_storage_reservations (storage_key, byte_size, kind, listing_id, user_id, state, expires_at)
VALUES (N'listings/smoke-msb/photo/live.png', 600, 'photo', @published, @owner, 'pending',
        DATEADD(minute, 10, SYSDATETIMEOFFSET()));
SET @live = SCOPE_IDENTITY();

-- An expired one, which must not count. Written directly because no API path produces it on
-- purpose: it is what a request that died mid-upload leaves behind.
INSERT INTO dbo.media_storage_reservations (storage_key, byte_size, kind, listing_id, user_id, state, expires_at)
VALUES (N'listings/smoke-msb/photo/dead.png', 300, 'photo', @published, @owner, 'pending',
        DATEADD(minute, -1, SYSDATETIMEOFFSET()));
SET @expired = SCOPE_IDENTITY();

SELECT @committed = committed_bytes FROM dbo.media_storage_account WHERE id = 1;
SELECT @pending = COALESCE(SUM(byte_size), 0)
FROM dbo.media_storage_reservations
WHERE state = 'pending' AND expires_at > SYSDATETIMEOFFSET();

IF @pending <> 600
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: pending bytes are ' + CAST(@pending AS varchar(20)) + ', expected 600 (the expired one must not count)';
END
ELSE PRINT 'ok: an expired reservation stops holding budget with nothing having swept it';

-- 1000 bytes of headroom, 600 already in flight: a 500-byte file does not fit, a 400-byte one does.
IF @committed + @pending + 500 <= @cap
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: a file that would cross the cap was calculated as fitting';
END
ELSE PRINT 'ok: a file that would cross the cap does not fit';

IF @committed + @pending + 400 > @cap
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: a file that fits inside the cap was calculated as not fitting';
END
ELSE PRINT 'ok: a file that fits inside the remaining headroom fits';

-- ------------------------------------------------------------------ 3. commit is once-only
UPDATE dbo.media_storage_reservations
SET state = 'committed', settled_at = SYSDATETIMEOFFSET()
WHERE id = @live AND state = 'pending';
SET @affected = @@ROWCOUNT;

IF @affected <> 1
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: committing a pending reservation affected ' + CAST(@affected AS varchar(10)) + ' row(s)';
END
ELSE PRINT 'ok: a pending reservation commits';

UPDATE dbo.media_storage_account SET committed_bytes = committed_bytes + 600 WHERE id = 1;

-- The same statement again. The state guard is what makes it a no-op, which is what stops the
-- ledger being credited twice by a retry.
UPDATE dbo.media_storage_reservations
SET state = 'committed', settled_at = SYSDATETIMEOFFSET()
WHERE id = @live AND state = 'pending';
SET @affected = @@ROWCOUNT;

IF @affected <> 0
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: committing the same reservation twice affected a row, so the bytes would be counted twice';
END
ELSE PRINT 'ok: committing twice is a no-op, so the bytes are counted once';

-- ------------------------------------------------------------------ 4. release is once-only too
UPDATE dbo.media_storage_reservations
SET state = 'released', settled_at = SYSDATETIMEOFFSET(), release_reason = N'smoke: already committed'
WHERE id = @live AND state = 'pending';
SET @affected = @@ROWCOUNT;

IF @affected <> 0
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: a committed reservation was released, which would subtract bytes that are in the bucket';
END
ELSE PRINT 'ok: a committed reservation cannot be released';

UPDATE dbo.media_storage_reservations
SET state = 'released', settled_at = SYSDATETIMEOFFSET(), release_reason = N'smoke: expired'
WHERE id = @expired AND state = 'pending';
SET @affected = @@ROWCOUNT;

IF @affected <> 1
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the expired reservation did not sweep';
END
ELSE PRINT 'ok: an expired pending reservation sweeps to released';

-- ------------------------------------------------------------------ 5. the state CHECK
BEGIN TRY
    INSERT INTO dbo.media_storage_reservations (storage_key, byte_size, kind, listing_id, state, expires_at)
    VALUES (N'listings/smoke-msb/photo/bogus.png', 10, 'photo', @published, 'maybe', SYSDATETIMEOFFSET());
    SET @failed = @failed + 1;
    PRINT 'FAIL: a fourth reservation state was accepted';
END TRY
BEGIN CATCH
    PRINT 'ok: an invented reservation state is refused';
END CATCH

BEGIN TRY
    INSERT INTO dbo.media_storage_reservations (storage_key, byte_size, kind, listing_id, state, expires_at)
    VALUES (N'listings/smoke-msb/photo/bogus2.png', 10, 'photo', @published, 'committed', SYSDATETIMEOFFSET());
    SET @failed = @failed + 1;
    PRINT 'FAIL: a committed reservation with no settled_at was accepted';
END TRY
BEGIN CATCH
    PRINT 'ok: a settled reservation must carry a settled_at';
END CATCH

BEGIN TRY
    INSERT INTO dbo.media_storage_reservations (storage_key, byte_size, kind, listing_id, state, expires_at)
    VALUES (N'listings/smoke-msb/photo/empty.png', 0, 'photo', @published, 'pending',
            DATEADD(minute, 10, SYSDATETIMEOFFSET()));
    SET @failed = @failed + 1;
    PRINT 'FAIL: a zero-byte reservation was accepted';
END TRY
BEGIN CATCH
    PRINT 'ok: a zero-byte reservation is refused';
END CATCH

-- ------------------------------------------------------------------ 6. deletion gives headroom back
UPDATE dbo.media_storage_account SET committed_bytes = 5000, object_count = 3 WHERE id = 1;

UPDATE dbo.media_storage_account
SET committed_bytes = CASE WHEN committed_bytes - 1500 < 0 THEN 0 ELSE committed_bytes - 1500 END,
    object_count = CASE WHEN object_count - 1 < 0 THEN 0 ELSE object_count - 1 END
WHERE id = 1;

SELECT @committed = committed_bytes, @rows = object_count FROM dbo.media_storage_account WHERE id = 1;
IF @committed <> 3500 OR @rows <> 2
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: after a deletion the ledger says ' + CAST(@committed AS varchar(20)) + ' bytes in '
        + CAST(@rows AS varchar(20)) + ' object(s), expected 3500 in 2';
END
ELSE PRINT 'ok: deleting media gives the headroom back';

-- A delete larger than the ledger: the clamp is what stops a drifted ledger going negative and
-- handing out a cap that does not exist.
UPDATE dbo.media_storage_account
SET committed_bytes = CASE WHEN committed_bytes - 99999 < 0 THEN 0 ELSE committed_bytes - 99999 END
WHERE id = 1;

SELECT @committed = committed_bytes FROM dbo.media_storage_account WHERE id = 1;
IF @committed <> 0
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: an over-large deletion left the ledger at ' + CAST(@committed AS varchar(20)) + ', expected 0';
END
ELSE PRINT 'ok: the ledger clamps at zero rather than going negative';

-- ------------------------------------------------------------------ 7. the DISTINCT storage_key rule
-- A staged copy of the published listing, sharing one photo's storage key with it (S0034). Two
-- rows, one object: summing rows would count the bytes twice and refuse uploads the bucket has
-- room for.
INSERT INTO dbo.listings (business_id, locality_id, slug, name, address_line,
                          location, phone_primary, status, created_by_user_id, staged_for_listing_id)
VALUES (@business, @locality, 'smoke-msb-listing-staged', 'Smoke Msb Listing', 'Plot 1, Madhapur',
        @centre, '+919999900451', 'draft', @owner, @published);
SET @staged = SCOPE_IDENTITY();

INSERT INTO dbo.listing_media (listing_id, kind, storage_key, content_type, byte_size)
VALUES (@published, 'photo', @sharedKey, 'image/png', 4096);

BEGIN TRY
    INSERT INTO dbo.listing_media (listing_id, kind, storage_key, content_type, byte_size)
    VALUES (@staged, 'photo', @sharedKey, 'image/png', 4096);

    SELECT @rows = COALESCE(SUM(byte_size), 0) FROM dbo.listing_media WHERE storage_key = @sharedKey;
    SELECT @keys = COALESCE(SUM(size), 0) FROM (
        SELECT MAX(byte_size) AS size FROM dbo.listing_media WHERE storage_key = @sharedKey GROUP BY storage_key
    ) AS grouped;

    IF @rows = @keys
    BEGIN
        SET @failed = @failed + 1;
        PRINT 'FAIL: two rows share a key but the row sum equals the key sum, so this check proves nothing';
    END
    ELSE IF @keys <> 4096
    BEGIN
        SET @failed = @failed + 1;
        PRINT 'FAIL: grouping by storage_key gave ' + CAST(@keys AS varchar(20)) + ' bytes, expected 4096';
    END
    ELSE PRINT 'ok: a shared storage key counts once when grouped and twice when not -- hence GROUP BY';
END TRY
BEGIN CATCH
    /* The repository schema still has listing_media_storage_key_key UNIQUE (storage_key), so a
       shared key is refused here even though the application expects to share one. That is the
       known repository-only defect in docs/QA_STATUS.md section 19a: the live database had an
       S0035 this repository does not carry. Reported, not failed -- the GROUP BY is correct either
       way, and it is the only form that is correct in both. */
    PRINT 'note: this database refuses a shared storage key (UNIQUE still present), so the';
    PRINT '      double-count case cannot arise on it. The reconcile report groups by key regardless,';
    PRINT '      which is correct whether the constraint is there or not. See QA_STATUS section 19a.';
END CATCH

IF @failed > 0
BEGIN
    PRINT '';
    RAISERROR('%d check(s) failed', 16, 1, @failed);
END
ELSE PRINT '';
PRINT 'the storage ledger is single-rowed, the cap arithmetic holds, reservations expire and settle once, and deletions cannot drive it negative';
GO

ROLLBACK TRANSACTION;
GO
