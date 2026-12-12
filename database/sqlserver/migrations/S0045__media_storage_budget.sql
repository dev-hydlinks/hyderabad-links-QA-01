-- S0045: a total-size budget for the media bucket, and the reservation that enforces it.
--
-- Purely additive: two new tables and one seeded row. No existing table, column, constraint, index
-- or row is altered or dropped, so there is no `approved-destructive` marker to give.
--
-- ------------------------------------------------------------------ what this adds
--   * `dbo.media_storage_account` -- one row, the ledger. How many bytes and objects the
--     application believes are in the bucket. Its row lock is what serialises reservations.
--   * `dbo.media_storage_reservations` -- one row per upload attempt: the budget it is holding, and
--     whether that ended as committed, released or expired. Also the attempt log the per-owner
--     upload rate limit counts.
--
-- ------------------------------------------------------------------ why the application needs a cap
-- R2 Standard includes 10 GB-month of storage. An R2 bucket has no size limit and no spend limit of
-- its own, so nothing on the Cloudflare side stops the bucket growing past the free allowance and
-- starting to cost money. The limit therefore has to sit in front of every upload, and it needs
-- somewhere transactional to live -- which is here, beside the `listing_media` rows it is counting.
--
-- The default cap is 8 GiB (`MediaStorageSettings.DefaultCapBytes`), not 10. The margin covers the
-- two things this accounting cannot see exactly: R2 bills storage by the GB-hour, so bytes deleted
-- halfway through a month have already been charged for, and the bucket may hold objects no row
-- here knows about. `media-reconcile` is what finds the second kind.
--
-- ------------------------------------------------------------------ why a ledger row and not a SUM
-- `SUM(byte_size)` over `listing_media` is the obvious way to ask how full the bucket is, and it is
-- the wrong one for two reasons.
--
-- The first is correctness. A staged copy of a published listing shares its photo's `storage_key`
-- with the published row (S0034), so two rows can name one object; summing rows would count those
-- bytes twice and refuse uploads the bucket has room for. Anything that does sum the table has to
-- sum `DISTINCT storage_key`, and the reconcile report does exactly that.
--
-- The second is that a SUM cannot be reserved against. Two uploads running at once both read the
-- same total, both decide there is room, and the bucket ends up over the cap by one file. A single
-- row that every reservation must UPDATE gives the whole check somewhere to queue.
--
-- ------------------------------------------------------------------ the reservation states
--   pending    -- budget taken, bytes not in the bucket yet
--   committed  -- the object is stored and a listing_media row points at it
--   released   -- the upload failed, was refused later on, or the reservation expired
--
-- A pending row stops counting towards the cap at `expires_at`, so a request that died mid-upload
-- frees its budget without anything having to run. The sweep in `MediaBudget.SweepExpiredAsync`
-- only tidies the state column afterwards.
--
-- Settled rows are kept rather than deleted. They are the per-owner rate limit's memory, and they
-- are the only record of an upload that was refused -- which is the thing you want when asked why
-- somebody could not add a photo. `media-reconcile --apply` prunes them past the retention window.
--
-- ------------------------------------------------------------------ rows
-- Both tables are created empty, except for the single ledger row, which starts at zero bytes. That
-- is the correct starting value for QA, whose bucket does not exist yet. Adopting a bucket that
-- already has objects in it means running `media-reconcile --apply`, which recomputes the ledger
-- from the bucket's own object listing rather than trusting this zero.

SET XACT_ABORT, NOCOUNT ON;
GO

-- ------------------------------------------------------------------ 1. the ledger
IF OBJECT_ID('dbo.media_storage_account', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.media_storage_account (
        /* One row, forever. The CHECK is the whole design: there is no second bucket to account
           for, and a second row would mean two different answers to "how full is it?". */
        id                tinyint NOT NULL CONSTRAINT media_storage_account_pkey PRIMARY KEY,

        /* Bytes the application believes are in the bucket. Maintained by MediaBudget: incremented
           when a reservation commits, decremented when an object is deleted, and recomputed from
           the bucket itself by `media-reconcile --apply`. */
        committed_bytes   bigint NOT NULL CONSTRAINT media_storage_committed_default DEFAULT 0,

        /* Objects, for the same reason. It makes a drifting ledger obvious: bytes can be slightly
           wrong without anybody noticing, a count that is out by fifty cannot be. */
        object_count      bigint NOT NULL CONSTRAINT media_storage_objects_default DEFAULT 0,

        /* Timestamps, for reading the table by hand when something looks wrong. Nothing branches
           on them. */
        last_reserved_at  datetimeoffset(3) NULL,
        last_committed_at datetimeoffset(3) NULL,
        last_deleted_at   datetimeoffset(3) NULL,

        /* When the ledger was last checked against the bucket, and what the bucket said. Null until
           `media-reconcile --apply` has run once: "never reconciled" is a meaningful state and is
           worth being able to see. */
        last_reconciled_at    datetimeoffset(3) NULL,
        reconciled_bytes      bigint NULL,
        reconciled_object_count bigint NULL,

        CONSTRAINT media_storage_account_single_row CHECK (id = 1),
        CONSTRAINT media_storage_committed_not_negative CHECK (committed_bytes >= 0),
        CONSTRAINT media_storage_objects_not_negative CHECK (object_count >= 0)
    );
END
GO

-- The single row. Idempotent, so re-running the script on a database that already has it is a no-op.
IF NOT EXISTS (SELECT 1 FROM dbo.media_storage_account WHERE id = 1)
BEGIN
    INSERT INTO dbo.media_storage_account (id, committed_bytes, object_count) VALUES (1, 0, 0);
END
GO

-- ------------------------------------------------------------------ 2. the reservations
IF OBJECT_ID('dbo.media_storage_reservations', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.media_storage_reservations (
        id             bigint IDENTITY(1,1) NOT NULL CONSTRAINT media_storage_reservations_pkey PRIMARY KEY,

        /* The key the bytes will land under, chosen before the upload starts so a reservation can be
           matched to an orphaned object afterwards. Not unique and not a foreign key: a failed
           attempt has a key that nothing in `listing_media` will ever reference, and that row is
           precisely the evidence `media-reconcile` needs to identify an orphan. */
        storage_key    nvarchar(400) NOT NULL,

        byte_size      bigint NOT NULL,
        kind           varchar(20) NOT NULL,

        /* Which listing and which owner. Both ON DELETE SET NULL / nullable, so deleting a listing
           or a user does not erase the accounting history -- the bytes may still be in the bucket,
           and a row that says which key to look for is worth more than tidiness. */
        listing_id     bigint NULL CONSTRAINT media_storage_reservations_listing_fk
                           REFERENCES dbo.listings (id) ON DELETE SET NULL,
        user_id        bigint NULL CONSTRAINT media_storage_reservations_user_fk
                           REFERENCES dbo.users (id),

        state          varchar(20) NOT NULL,
        release_reason nvarchar(200) NULL,

        created_at     datetimeoffset(3) NOT NULL CONSTRAINT media_storage_reservations_created_default
                           DEFAULT SYSDATETIMEOFFSET(),
        /* After this, the reservation stops counting towards the cap even if nothing has swept it.
           That is what stops a crashed upload holding space indefinitely. */
        expires_at     datetimeoffset(3) NOT NULL,
        settled_at     datetimeoffset(3) NULL,

        CONSTRAINT media_storage_reservations_size_positive CHECK (byte_size > 0),
        CONSTRAINT media_storage_reservations_state_check
            CHECK (state IN ('pending', 'committed', 'released')),
        CONSTRAINT media_storage_reservations_kind_check
            CHECK (kind IN ('logo', 'photo', 'video', 'award')),
        /* A settled row has a settled_at and a pending one does not. Keeps "is this still holding
           budget?" answerable from the row alone. */
        CONSTRAINT media_storage_reservations_settled_check CHECK (
            (state = 'pending' AND settled_at IS NULL)
            OR (state <> 'pending' AND settled_at IS NOT NULL)
        )
    );
END
GO

-- Summing the budget in flight: the hot read on every upload.
IF NOT EXISTS (SELECT 1 FROM sys.indexes
               WHERE object_id = OBJECT_ID('dbo.media_storage_reservations')
                 AND name = 'media_storage_reservations_pending_idx')
BEGIN
    CREATE INDEX media_storage_reservations_pending_idx
        ON dbo.media_storage_reservations (expires_at)
        INCLUDE (byte_size)
        WHERE state = 'pending';
END
GO

-- The per-owner rate limit's read: attempts by one user in the last minute and the last hour.
IF NOT EXISTS (SELECT 1 FROM sys.indexes
               WHERE object_id = OBJECT_ID('dbo.media_storage_reservations')
                 AND name = 'media_storage_reservations_user_idx')
BEGIN
    CREATE INDEX media_storage_reservations_user_idx
        ON dbo.media_storage_reservations (user_id, created_at);
END
GO

-- Matching a bucket object back to the attempt that created it, for the reconcile report.
IF NOT EXISTS (SELECT 1 FROM sys.indexes
               WHERE object_id = OBJECT_ID('dbo.media_storage_reservations')
                 AND name = 'media_storage_reservations_key_idx')
BEGIN
    CREATE INDEX media_storage_reservations_key_idx
        ON dbo.media_storage_reservations (storage_key);
END
GO

-- ------------------------------------------------------------------ 3. assert what was built
IF OBJECT_ID('dbo.media_storage_account', 'U') IS NULL
    THROW 50451, 'S0045: dbo.media_storage_account was not created.', 1;
GO

IF OBJECT_ID('dbo.media_storage_reservations', 'U') IS NULL
    THROW 50452, 'S0045: dbo.media_storage_reservations was not created.', 1;
GO

IF NOT EXISTS (SELECT 1 FROM dbo.media_storage_account WHERE id = 1)
    THROW 50453, 'S0045: the media_storage_account ledger row is missing.', 1;
GO

IF (SELECT COUNT_BIG(*) FROM dbo.media_storage_account) <> 1
    THROW 50454, 'S0045: media_storage_account must hold exactly one row.', 1;
GO

-- The single-row CHECK is the one constraint the design depends on, so it is asserted by name
-- rather than assumed from the CREATE TABLE above having run.
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
               WHERE parent_object_id = OBJECT_ID('dbo.media_storage_account')
                 AND name = 'media_storage_account_single_row')
    THROW 50455, 'S0045: media_storage_account_single_row is missing.', 1;
GO
