-- Manual smoke test: a staged edit reaches the moderation queue (Phase 2).
--
-- Whole-listing staging (S0034) gave a published listing an editable copy. The details form writes
-- that copy's status; the thirteen section handlers -- photos, opening hours, questions, About
-- content, offerings, languages, Good to know, links -- write their own tables and have never
-- touched dbo.listings at all. A staged copy is created as a 'draft', and the moderator's pending
-- change queue selects `s.status = 'pending_review'` by default. So an owner who opened a pending
-- change, corrected their opening hours and went away left a copy that:
--
--   * was saved,
--   * was not in anybody's queue,
--   * would never reach the site,
--
-- and nothing on any screen said so. StagedWrites.QueueSql is the statement that closes it, run by
-- the endpoint filter after any successful section write. This check is that statement against real
-- rows, because a C# unit test can assert the text of the SQL and nothing about what it does.
--
-- The statement below must stay character-identical to StagedWrites.QueueSql.
-- `scripts/check-staged-requeue-sql.test.mjs` fails if the two drift apart, which is the only thing
-- stopping this check from passing while the code does something else.
--
-- What is asserted:
--
--   1. A ready staged copy is queued, and the previous status comes back in the same round trip.
--   2. The moderator's own queue query finds it afterwards -- and did not find it before. This is
--      the fault, end to end, rather than a column changing value.
--   3. Running it again changes nothing. An eleven-photo upload runs it eleven times.
--   4. A rejection being corrected is queued again, and the stale rejection note is cleared.
--   5. A staged copy that is not ready -- no address, or too short a description -- is NOT queued,
--      because the API refuses an unreviewable submission everywhere else and this must agree.
--   6. An ordinary draft that is nobody's staged copy is NOT queued. A first listing being built
--      over several sittings still waits for its owner. That behaviour is deliberate, and if this
--      assertion ever fails, every half-written draft in the directory has landed in the queue.
--
-- It creates its own owner, business and listings, asserts, then rolls back, so it leaves no data
-- and is safe to re-run. Every slug and address is prefixed `smoke-rq-` / `smoke-rq.` so it cannot
-- collide with another check or a leftover API row.
--
-- Run:
--   npm run db:check -- staged_edit_requeue

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

BEGIN TRANSACTION;
GO

DECLARE @failed int = 0;
DECLARE @owner bigint, @biz bigint, @live bigint, @live2 bigint, @staged bigint;
DECLARE @plain bigint, @short bigint;
DECLARE @locality int, @centre geography;
DECLARE @status varchar(20), @note nvarchar(500), @n int;
DECLARE @prior TABLE (status varchar(20));

-- 20 is ListingReadiness.MinimumDescriptionLength, which the API passes as @minimumDescription.
DECLARE @minimumDescription int = 20;
DECLARE @ok nvarchar(100) = N'A real description, comfortably past the minimum length.';

SELECT @locality = id, @centre = center FROM dbo.localities WHERE slug = 'madhapur';

INSERT INTO dbo.users (phone_e164, phone_verified_at, name, email)
VALUES ('+919999900141', SYSDATETIMEOFFSET(), 'Smoke Rq Owner', 'smoke-rq.owner@example.com');
SET @owner = SCOPE_IDENTITY();

INSERT INTO dbo.businesses (name) VALUES ('Smoke Rq Business');
SET @biz = SCOPE_IDENTITY();
INSERT INTO dbo.business_members (business_id, user_id, role) VALUES (@biz, @owner, 'owner');

-- The listing that is on the site. Its public page must keep working throughout.
INSERT INTO dbo.listings
    (business_id, locality_id, slug, name, description, address_line, location, phone_primary,
     status, created_by_user_id)
VALUES
    (@biz, @locality, 'smoke-rq-live', 'Smoke Rq Live', @ok, 'smoke-rq. 1 Road', @centre,
     '+919999900141', 'active', @owner);
SET @live = SCOPE_IDENTITY();

-- The staged copy, as StagedListings.CreateAsync makes it: a draft, pointing at the live listing.
INSERT INTO dbo.listings
    (business_id, locality_id, slug, name, description, address_line, location, phone_primary,
     status, created_by_user_id, staged_for_listing_id)
VALUES
    (@biz, @locality, 'smoke-rq-staged', 'Smoke Rq Live', @ok, 'smoke-rq. 1 Road', @centre,
     '+919999900141', 'draft', @owner, @live);
SET @staged = SCOPE_IDENTITY();

-- ------------------------------------------------------------------ 2a. invisible before the fix
-- The moderator's queue query, with its default status, exactly as AdminPendingChangeEndpoints runs
-- it. This is the assertion that says the bug was real.
SELECT @n = COUNT(*)
FROM dbo.listings s
JOIN dbo.listings li ON li.id = s.staged_for_listing_id
WHERE s.staged_for_listing_id IS NOT NULL AND s.status = 'pending_review' AND s.id = @staged;

IF @n <> 0
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: a freshly created staged copy is already in the queue; this check proves nothing';
END
ELSE PRINT 'ok: a staged copy starts as a draft, which the moderator''s queue does not select';

-- ------------------------------------------------------------------ 1. a ready copy is queued
DELETE FROM @prior;

UPDATE dbo.listings
SET status = 'pending_review',
    review_note = NULL,
    updated_at = SYSDATETIMEOFFSET()
OUTPUT DELETED.status INTO @prior (status)
WHERE id = @staged
  AND staged_for_listing_id IS NOT NULL
  AND status IN ('draft', 'rejected')
  AND is_placeholder = 0
  AND address_line IS NOT NULL
  AND LEN(LTRIM(RTRIM(address_line))) > 0
  AND description IS NOT NULL
  AND LEN(LTRIM(RTRIM(description))) >= @minimumDescription;

SELECT @status = status FROM @prior;
IF @status <> 'draft'
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the previous status came back as ' + ISNULL(@status, 'NULL') + ', expected draft';
END
ELSE PRINT 'ok: a ready staged copy is queued, and its previous status comes back with it';

SELECT @status = status FROM dbo.listings WHERE id = @staged;
IF @status <> 'pending_review'
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the staged copy is ' + @status + ' after the requeue, expected pending_review';
END
ELSE PRINT 'ok: the staged copy is pending_review';

-- The live listing must not have moved. The whole point of a staged copy is that the public page
-- keeps serving the old version until a moderator approves the new one.
SELECT @status = status FROM dbo.listings WHERE id = @live;
IF @status <> 'active'
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the published listing became ' + @status + '; the live page was taken down';
END
ELSE PRINT 'ok: the published listing is untouched and still active';

-- ------------------------------------------------------------------ 2b. visible after it
SELECT @n = COUNT(*)
FROM dbo.listings s
JOIN dbo.listings li ON li.id = s.staged_for_listing_id
WHERE s.staged_for_listing_id IS NOT NULL AND s.status = 'pending_review' AND s.id = @staged;

IF @n <> 1
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the moderator''s queue still does not contain the edit';
END
ELSE PRINT 'ok: the edit is in the moderator''s queue, by the queue''s own query';

-- ------------------------------------------------------------------ 3. idempotent
DELETE FROM @prior;

UPDATE dbo.listings
SET status = 'pending_review', review_note = NULL, updated_at = SYSDATETIMEOFFSET()
OUTPUT DELETED.status INTO @prior (status)
WHERE id = @staged
  AND staged_for_listing_id IS NOT NULL
  AND status IN ('draft', 'rejected')
  AND is_placeholder = 0
  AND address_line IS NOT NULL AND LEN(LTRIM(RTRIM(address_line))) > 0
  AND description IS NOT NULL AND LEN(LTRIM(RTRIM(description))) >= @minimumDescription;

IF EXISTS (SELECT 1 FROM @prior)
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: running it a second time changed the row again, so every photo re-notifies';
END
ELSE PRINT 'ok: a second run matches nothing, so an eleven-photo upload notifies once';

-- ------------------------------------------------------------------ 4. a corrected rejection
UPDATE dbo.listings
SET status = 'rejected', review_note = N'The address does not match the pincode.'
WHERE id = @staged;

DELETE FROM @prior;

UPDATE dbo.listings
SET status = 'pending_review', review_note = NULL, updated_at = SYSDATETIMEOFFSET()
OUTPUT DELETED.status INTO @prior (status)
WHERE id = @staged
  AND staged_for_listing_id IS NOT NULL
  AND status IN ('draft', 'rejected')
  AND is_placeholder = 0
  AND address_line IS NOT NULL AND LEN(LTRIM(RTRIM(address_line))) > 0
  AND description IS NOT NULL AND LEN(LTRIM(RTRIM(description))) >= @minimumDescription;

SELECT @status = status FROM @prior;
SELECT @note = review_note FROM dbo.listings WHERE id = @staged;

IF @status <> 'rejected'
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: a corrected rejection reported its previous status as ' + ISNULL(@status, 'NULL');
END
ELSE PRINT 'ok: a corrected rejection is queued again, and says it was a rejection';

IF @note IS NOT NULL
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the old rejection note survived; the owner reads a reason about the old version';
END
ELSE PRINT 'ok: the stale rejection note is cleared';

-- ------------------------------------------------------------------ 5. not ready, not queued
-- No address.
UPDATE dbo.listings SET status = 'draft', address_line = NULL WHERE id = @staged;

UPDATE dbo.listings
SET status = 'pending_review', review_note = NULL, updated_at = SYSDATETIMEOFFSET()
WHERE id = @staged
  AND staged_for_listing_id IS NOT NULL
  AND status IN ('draft', 'rejected')
  AND is_placeholder = 0
  AND address_line IS NOT NULL AND LEN(LTRIM(RTRIM(address_line))) > 0
  AND description IS NOT NULL AND LEN(LTRIM(RTRIM(description))) >= @minimumDescription;

SELECT @status = status FROM dbo.listings WHERE id = @staged;
IF @status <> 'draft'
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: a staged copy with no address was queued; a moderator sees an unreviewable listing';
END
ELSE PRINT 'ok: a staged copy with no address is not queued';

-- A description under the minimum. Whitespace padded, to check the TRIM as well.
--
-- It needs a published listing of its own: `listings_staged_for_key` is a filtered unique index, so
-- one listing may have exactly one staged copy. That is the constraint that makes "start a pending
-- change" safe under two open tabs, and it refused the first draft of this check -- which is the
-- kind of thing only a run against a real database finds.
INSERT INTO dbo.listings
    (business_id, locality_id, slug, name, description, address_line, location, phone_primary,
     status, created_by_user_id)
VALUES
    (@biz, @locality, 'smoke-rq-live-2', 'Smoke Rq Live Two', @ok, 'smoke-rq. 3 Road', @centre,
     '+919999900141', 'active', @owner);
SET @live2 = SCOPE_IDENTITY();

INSERT INTO dbo.listings
    (business_id, locality_id, slug, name, description, address_line, location, phone_primary,
     status, created_by_user_id, staged_for_listing_id)
VALUES
    (@biz, @locality, 'smoke-rq-short', 'Smoke Rq Live Two', N'   too short   ', 'smoke-rq. 3 Road',
     @centre, '+919999900141', 'draft', @owner, @live2);
SET @short = SCOPE_IDENTITY();

UPDATE dbo.listings
SET status = 'pending_review', review_note = NULL, updated_at = SYSDATETIMEOFFSET()
WHERE id = @short
  AND staged_for_listing_id IS NOT NULL
  AND status IN ('draft', 'rejected')
  AND is_placeholder = 0
  AND address_line IS NOT NULL AND LEN(LTRIM(RTRIM(address_line))) > 0
  AND description IS NOT NULL AND LEN(LTRIM(RTRIM(description))) >= @minimumDescription;

SELECT @status = status FROM dbo.listings WHERE id = @short;
IF @status <> 'draft'
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: a staged copy with a too-short description was queued';
END
ELSE PRINT 'ok: a too-short description is not queued, and the length is measured after trimming';

-- ------------------------------------------------------------------ 6. an ordinary draft is left alone
INSERT INTO dbo.listings
    (business_id, locality_id, slug, name, description, address_line, location, phone_primary,
     status, created_by_user_id)
VALUES
    (@biz, @locality, 'smoke-rq-plain', 'Smoke Rq Plain', @ok, 'smoke-rq. 2 Road', @centre,
     '+919999900141', 'draft', @owner);
SET @plain = SCOPE_IDENTITY();

UPDATE dbo.listings
SET status = 'pending_review', review_note = NULL, updated_at = SYSDATETIMEOFFSET()
WHERE id = @plain
  AND staged_for_listing_id IS NOT NULL
  AND status IN ('draft', 'rejected')
  AND is_placeholder = 0
  AND address_line IS NOT NULL AND LEN(LTRIM(RTRIM(address_line))) > 0
  AND description IS NOT NULL AND LEN(LTRIM(RTRIM(description))) >= @minimumDescription;

SELECT @status = status FROM dbo.listings WHERE id = @plain;
IF @status <> 'draft'
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: a complete new draft was queued by a section write; owners lost their workspace';
END
ELSE PRINT 'ok: a new listing being built is left alone, section writes and all';

IF @failed > 0
BEGIN
    PRINT '';
    RAISERROR('%d check(s) failed', 16, 1, @failed);
END
ELSE PRINT '';
PRINT 'a staged edit reaches the moderation queue once, keeps the live page up, and nothing else is queued';
GO

ROLLBACK TRANSACTION;
GO
