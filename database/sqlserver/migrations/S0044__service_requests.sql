-- S0044: an owner asking us for something, written down.
--
-- approved-destructive: replaces notifications_kind_check and notifications_subject_type_check with
-- strictly wider ones, so the two new service kinds and a subject that is a service request are
-- allowed. No row can violate either and no row is touched; both are asserted at the end.
--
-- ------------------------------------------------------------------ what this adds
--   * `dbo.service_requests` -- one row per thing an owner asked for: advertising, promotion, a
--     website, a video shoot, video editing. It is the whole of the Services section's memory.
--   * Two notification kinds, `service_requested` and `service_request_updated`, so the existing
--     `Notifier` can carry both halves of the conversation through the mechanism every other
--     notification already uses rather than a new one.
--   * A third `subject_type`, `service_request`. Both notifications are about a request and not
--     about a listing -- a request may have no listing at all -- so (subject_type, subject_id) is
--     ('service_request', service_requests.id). Without this the CHECK added by S0039 refuses the
--     notification row, and because that row is written inside the same transaction as the request,
--     the request itself would never be stored. Found by the smoke check, not by the build.
--
-- ------------------------------------------------------------------ why a request and not a lead
-- None of these five services is a finished product with a price and a checkout. What exists today
-- is the ability to ask, and somebody answering. So the row records a request and its status, and
-- the Services screens say plainly which services are open to ask about -- rather than presenting a
-- booking flow that ends nowhere, which is the one thing the brief rules out.
--
-- A request belongs to a *listing* and not only to an owner: "advertise my restaurant" and
-- "advertise my clinic" are different requests, and the staff member answering needs to know which
-- business is being talked about. `user_id` is recorded beside it so the request survives the
-- listing being archived or deleted -- the listing reference is ON DELETE SET NULL -- and so the
-- owner's own screen can list everything they have ever asked for in one query.
--
-- ------------------------------------------------------------------ the status values
--   new        -- submitted, nobody has looked
--   in_review  -- somebody is dealing with it
--   accepted   -- we are doing it; what that means is in `admin_note`
--   declined   -- we are not; the reason is in `admin_note`
--   withdrawn  -- the owner changed their mind
--
-- A CHECK, not a lookup table: five values that change when the business changes, and a join for
-- five words is a join nobody benefits from.
--
-- ------------------------------------------------------------------ rows
-- The table is created empty and no existing row is written. `dbo.notifications` is not touched --
-- only the constraint on it is replaced, by one that allows strictly more.

SET XACT_ABORT, NOCOUNT ON;
GO

IF OBJECT_ID('tempdb..#s0044_before') IS NULL
BEGIN
    SELECT COUNT_BIG(*) AS notification_count INTO #s0044_before FROM dbo.notifications;
END
GO

-- ------------------------------------------------------------------ 1. the table
IF OBJECT_ID('dbo.service_requests', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.service_requests (
        id            bigint IDENTITY(1,1) NOT NULL CONSTRAINT service_requests_pkey PRIMARY KEY,
        /* Which service. A key from `OwnerServices.Catalogue`, not a free-text label: the screen's
           wording changes, the key is what a report groups by. The API refuses a key it does not
           know, and the CHECK below keeps a direct INSERT to the same five. */
        service_key   varchar(40) NOT NULL,
        /* The business this is about. ON DELETE SET NULL: a request is a record of something
           somebody asked for, and it should outlive the listing being deleted rather than vanish
           with it -- so the row stays and forgets which listing it was about, with `user_id` still
           saying who asked.

           Not NO ACTION, which was the first draft and was wrong twice over. The owner's own delete
           path is a real `DELETE FROM dbo.listings`, so a blocking foreign key would turn pressing
           Delete into a 500 the moment one request existed; and `owner_listing_delete` asserts in so
           many words that nothing references dbo.listings with NO ACTION. Not CASCADE either: that
           would quietly destroy the record of the conversation. */
        listing_id    bigint NULL CONSTRAINT service_requests_listing_fk
                          REFERENCES dbo.listings (id) ON DELETE SET NULL,
        -- Who asked. Kept even when the listing is gone, so the owner's own list stays complete.
        user_id       bigint NOT NULL CONSTRAINT service_requests_user_fk REFERENCES dbo.users (id),
        status        varchar(20) NOT NULL CONSTRAINT service_requests_status_default DEFAULT 'new',
        /* What the owner told us. Optional: "I want to advertise" is a complete request, and making
           somebody write a paragraph before they can ask is how a request never gets made. */
        note          nvarchar(1000) NULL,
        -- What we told them. Shown to the owner, so it is written as something they will read.
        admin_note    nvarchar(1000) NULL,
        handled_by_admin_id bigint NULL
            CONSTRAINT service_requests_admin_fk REFERENCES dbo.admin_users (id),
        created_at    datetimeoffset(3) NOT NULL
            CONSTRAINT service_requests_created_default DEFAULT SYSDATETIMEOFFSET(),
        updated_at    datetimeoffset(3) NOT NULL
            CONSTRAINT service_requests_updated_default DEFAULT SYSDATETIMEOFFSET(),
        CONSTRAINT service_requests_status_check CHECK (
            status IN ('new', 'in_review', 'accepted', 'declined', 'withdrawn')),
        CONSTRAINT service_requests_service_check CHECK (
            service_key IN ('advertisements', 'promote', 'website_builder', 'video_shoot', 'video_editing'))
    );

    -- The owner's own screen: everything I asked for, newest first.
    CREATE INDEX service_requests_user_idx ON dbo.service_requests (user_id, created_at DESC);
    -- The staff queue: what is outstanding. Filtered, because 'new' and 'in_review' are the only
    -- two anybody works from and the index should not carry a year of settled rows.
    CREATE INDEX service_requests_open_idx ON dbo.service_requests (created_at DESC)
        WHERE status IN ('new', 'in_review');
    -- "Has this listing already asked for this?", which is what stops a double request.
    CREATE INDEX service_requests_listing_idx ON dbo.service_requests (listing_id, service_key);
END
GO

-- ------------------------------------------------------------------ 2. the two notification kinds
/* Found in sys rather than named literally (D57): the live schema was applied by hand and may carry
   a server-generated name, so a hard-coded DROP passes every test here and fails on the database
   that matters. Matched on what it is -- the CHECK on dbo.notifications listing the kinds. */
DECLARE @kindCheck sysname;

SELECT @kindCheck = cc.name
FROM sys.check_constraints cc
WHERE cc.parent_object_id = OBJECT_ID('dbo.notifications')
  AND cc.definition LIKE '%enquiry_received%'
  AND cc.definition LIKE '%listing_approved%';

-- Already widened? Then re-running has nothing to do, and must stay harmless.
IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.notifications') AND definition LIKE '%service_requested%')
BEGIN
    IF @kindCheck IS NOT NULL
    BEGIN
        DECLARE @dropKind nvarchar(max) =
            N'ALTER TABLE dbo.notifications DROP CONSTRAINT ' + QUOTENAME(@kindCheck) + N';';
        EXEC sys.sp_executesql @dropKind;
    END;

    -- WITH CHECK: every existing row is tested against the new list. It cannot fail, because the
    -- list is the old one plus two -- and asking is how we would find out if that were wrong.
    ALTER TABLE dbo.notifications WITH CHECK ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
        'enquiry_received',
        'listing_approved',
        'listing_rejected',
        'subscription_activated',
        'listing_alert',
        'owner_registered',
        'listing_submitted',
        'admin_listing_submitted',
        -- S0044. The first goes to the staff inbox, the second to the owner.
        'service_requested',
        'service_request_updated'
    ));
END;
GO

-- ------------------------------------------------------------------ 2b. the subject type
/* The same shape as above, and the same reason for finding the constraint in sys rather than naming
   it (D57). Widening, not replacing: the three subjects S0039 left behind all stay. */
DECLARE @subjectCheck sysname;

SELECT @subjectCheck = cc.name
FROM sys.check_constraints cc
WHERE cc.parent_object_id = OBJECT_ID('dbo.notifications')
  AND cc.definition LIKE '%subject_type%'
  AND cc.definition LIKE '%enquiry%'
  AND cc.definition LIKE '%listing%'
  AND cc.definition NOT LIKE '%kind%';

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.notifications')
      AND definition LIKE '%subject_type%'
      AND definition LIKE '%service_request%')
BEGIN
    IF @subjectCheck IS NOT NULL
    BEGIN
        DECLARE @dropSubject nvarchar(max) =
            N'ALTER TABLE dbo.notifications DROP CONSTRAINT ' + QUOTENAME(@subjectCheck) + N';';
        EXEC sys.sp_executesql @dropSubject;
    END;

    ALTER TABLE dbo.notifications WITH CHECK ADD CONSTRAINT notifications_subject_type_check
        CHECK (subject_type IN ('enquiry', 'listing', 'user', 'service_request'));
END;
GO

-- ------------------------------------------------------------------ 3. postconditions
IF OBJECT_ID('dbo.service_requests', 'U') IS NULL
BEGIN
    THROW 50440, 'S0044: dbo.service_requests is missing.', 1;
END
GO

IF EXISTS (SELECT 1 FROM dbo.service_requests)
BEGIN
    THROW 50441, 'S0044: the table is not empty; this script must not invent a request.', 1;
END
GO

-- Deleting a listing must stay possible. A blocking reference here would make the owner's own
-- Delete button throw as soon as one request existed, and `owner_listing_delete` asserts the same
-- rule for every child of dbo.listings.
IF NOT EXISTS (
    SELECT 1 FROM sys.foreign_keys
    WHERE name = 'service_requests_listing_fk'
      AND delete_referential_action_desc = 'SET_NULL')
BEGIN
    THROW 50447, 'S0044: the listing reference must be ON DELETE SET NULL or deleting a listing breaks.', 1;
END
GO

-- Both CHECKs are in force and trusted, so a direct INSERT cannot invent a sixth status or a
-- service the catalogue does not have.
IF (SELECT COUNT(*) FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.service_requests')
      AND is_disabled = 0 AND is_not_trusted = 0) < 2
BEGIN
    THROW 50442, 'S0044: the status and service_key CHECKs must both be in force and trusted.', 1;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.notifications')
      AND definition LIKE '%service_requested%'
      AND definition LIKE '%service_request_updated%'
      AND is_disabled = 0 AND is_not_trusted = 0)
BEGIN
    THROW 50443, 'S0044: the notification kinds were not widened; a service notification would be refused.', 1;
END
GO

-- The old eight kinds are still allowed. A replacement that dropped one would stop an enquiry
-- notification being recorded, which is the kind of failure that shows up as silence.
IF EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.notifications')
      AND definition LIKE '%service_requested%'
      AND (definition NOT LIKE '%enquiry_received%'
           OR definition NOT LIKE '%listing_approved%'
           OR definition NOT LIKE '%listing_rejected%'
           OR definition NOT LIKE '%subscription_activated%'
           OR definition NOT LIKE '%listing_alert%'
           OR definition NOT LIKE '%owner_registered%'
           OR definition NOT LIKE '%listing_submitted%'
           OR definition NOT LIKE '%admin_listing_submitted%'))
BEGIN
    THROW 50444, 'S0044: the new kind CHECK lost one of the eight kinds that came before it.', 1;
END
GO

-- Only one CHECK on `kind` survives. Two would mean the narrower one still refuses the new kinds.
IF (SELECT COUNT(*) FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.notifications')
      AND definition LIKE '%enquiry_received%') <> 1
BEGIN
    THROW 50445, 'S0044: more than one CHECK on notifications.kind survived.', 1;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.notifications')
      AND definition LIKE '%subject_type%'
      AND definition LIKE '%service_request%'
      AND is_disabled = 0 AND is_not_trusted = 0)
BEGIN
    THROW 50448, 'S0044: subject_type does not admit service_request, so the notification would be refused.', 1;
END
GO

-- And the three subjects that came before are still admitted.
IF EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.notifications')
      AND definition LIKE '%subject_type%'
      AND definition LIKE '%service_request%'
      AND (definition NOT LIKE '%enquiry%'
           OR definition NOT LIKE '%listing%'
           OR definition NOT LIKE '%user%'))
BEGIN
    THROW 50449, 'S0044: the new subject_type CHECK lost one of the three subjects that came before it.', 1;
END
GO

IF (SELECT notification_count FROM #s0044_before) <> (SELECT COUNT_BIG(*) FROM dbo.notifications)
BEGIN
    THROW 50446, 'S0044: the notification row count changed. This script must not touch rows.', 1;
END
GO

PRINT 'S0044: service requests have a table, and the notifier has two kinds for them.';
GO
