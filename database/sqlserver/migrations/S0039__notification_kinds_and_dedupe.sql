-- S0039: three more notification kinds, a subject that is a person, and a unique index that makes
-- the once-only one impossible to send twice.
--
-- The email system had five kinds, all of them about something that happened to a listing. These
-- three are the events it had no row for:
--
--   owner_registered         an owner finished registration and gave us an address. Once per account.
--   listing_submitted        the owner's acknowledgement that a listing is in the review queue.
--   admin_listing_submitted  staff's copy of the same event, addressed to a shared inbox. The one
--                            kind whose row has no user_id, because nobody owns it.
--
-- `owner_registered` is also the first notification whose subject is a **user** rather than an
-- enquiry or a listing, so notifications_subject_type_check has to admit 'user'.
--
-- What this migration does NOT do: add a status, change a column, or touch a row. It replaces two
-- CHECK constraints with wider versions of themselves and adds one index.
--
-- approved-destructive: replaces notifications_kind_check and notifications_subject_type_check with
-- the same constraints plus the new values, which is how every kind since S0013 has been added. No
-- row is deleted, no column is dropped, and nothing that was permitted before is refused afterwards
-- -- the old value lists are repeated verbatim inside the new ones. The DROP is unavoidable: SQL
-- Server has no ALTER CHECK CONSTRAINT.

-- Spatial and filtered indexes require these to be ON, and a client that leaves either OFF makes
-- the index creation fail rather than silently differ.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- ------------------------------------------------------------------ 1. the kinds
/* The constraint is found in sys rather than named literally, for the reason S0013, S0017 and S0037
   all give (D57): the live schema was applied by hand and may carry a server-generated name, so a
   hard-coded DROP passes every test in this repository and fails against the only database that
   matters. Matched on what it is -- the CHECK on dbo.notifications that mentions the kinds -- not on
   what it is called. */
DECLARE @kindCheck sysname;

SELECT @kindCheck = cc.name
FROM sys.check_constraints cc
WHERE cc.parent_object_id = OBJECT_ID('dbo.notifications')
  AND cc.definition LIKE '%enquiry_received%'
  AND cc.definition LIKE '%listing_approved%';

-- Already widened? Then this migration has nothing to do, and re-running it must stay harmless.
IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.notifications') AND definition LIKE '%owner_registered%')
BEGIN
    IF @kindCheck IS NOT NULL
    BEGIN
        DECLARE @dropKind nvarchar(max) =
            N'ALTER TABLE dbo.notifications DROP CONSTRAINT ' + QUOTENAME(@kindCheck) + N';';
        EXEC sys.sp_executesql @dropKind;
    END;

    /* WITH CHECK: every existing row is tested. It cannot fail -- the five old values are all still
       here -- and asking is how we find out if that assumption was wrong, rather than leaving a
       constraint the server does not trust. */
    ALTER TABLE dbo.notifications WITH CHECK ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
        'enquiry_received',
        'listing_approved',
        'listing_rejected',
        'subscription_activated',
        'listing_alert',
        'owner_registered',
        'listing_submitted',
        'admin_listing_submitted'
    ));
END;
GO

-- ------------------------------------------------------------------ 2. a subject that is a person
/* Every notification so far has been about an enquiry or a listing. A welcome email is about the
   account itself, so (subject_type, subject_id) is ('user', users.id). Keeping it in the same pair
   of columns rather than adding a nullable user-only column is what lets one index answer "everything
   we ever sent about this thing" whatever the thing is. */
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
      AND definition LIKE '%user%')
BEGIN
    IF @subjectCheck IS NOT NULL
    BEGIN
        DECLARE @dropSubject nvarchar(max) =
            N'ALTER TABLE dbo.notifications DROP CONSTRAINT ' + QUOTENAME(@subjectCheck) + N';';
        EXEC sys.sp_executesql @dropSubject;
    END;

    ALTER TABLE dbo.notifications WITH CHECK ADD CONSTRAINT notifications_subject_type_check
        CHECK (subject_type IN ('enquiry', 'listing', 'user'));
END;
GO

-- ------------------------------------------------------------------ 3. one welcome email, ever
/* The duplicate protection that actually holds.

   The API checks for an existing row before writing one, but a check-then-insert is not a guarantee:
   two requests can both read "nothing there" and both insert. This index is what makes that
   impossible. A second welcome email is not a small annoyance -- it is the message that says "your
   account is ready", and arriving twice reads as a second account.

   Filtered to the one kind that is genuinely once-per-subject. Deliberately NOT applied to the
   others:
     * enquiry_received     -- its subject is the enquiry, so it is already one per enquiry;
     * listing_approved /
       listing_rejected     -- a listing can be rejected, corrected and rejected again, and each
                              decision is real news;
     * subscription_activated -- renewals are the point;
     * listing_submitted /
       admin_listing_submitted -- a rejected listing is resubmitted, legitimately. Those two are
                              protected by a fifteen-minute window in the API instead, which absorbs
                              a double-tapped button without swallowing next week's real submission.

   The recipient is in the key because the address is recorded as it was at the time: an owner who
   changes their email has not been welcomed at the new one. */
IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'notifications_once_per_subject_idx' AND object_id = OBJECT_ID('dbo.notifications'))
BEGIN
    CREATE UNIQUE INDEX notifications_once_per_subject_idx
        ON dbo.notifications (kind, subject_type, subject_id, recipient)
        WHERE kind = 'owner_registered';
END;
GO

-- ------------------------------------------------------------------ 4. assert, do not assume
/* The whole script is one transaction (DbUp runs WithTransactionPerScript and this file is not
   named .notx.sql), so a THROW here rolls back everything above it. A migration that reports success
   without checking is how a schema drifts from what the code believes. */
DECLARE @ok bit = 1;

-- The three new kinds are accepted.
IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.notifications')
      AND name = 'notifications_kind_check'
      AND definition LIKE '%owner_registered%'
      AND definition LIKE '%listing_submitted%'
      AND definition LIKE '%admin_listing_submitted%') SET @ok = 0;

-- And the five old ones still are: widening must not have narrowed anything.
IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.notifications')
      AND name = 'notifications_kind_check'
      AND definition LIKE '%enquiry_received%'
      AND definition LIKE '%listing_approved%'
      AND definition LIKE '%listing_rejected%'
      AND definition LIKE '%subscription_activated%'
      AND definition LIKE '%listing_alert%') SET @ok = 0;

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.notifications')
      AND name = 'notifications_subject_type_check'
      AND definition LIKE '%user%'
      AND definition LIKE '%enquiry%'
      AND definition LIKE '%listing%') SET @ok = 0;

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'notifications_once_per_subject_idx'
      AND object_id = OBJECT_ID('dbo.notifications')
      AND is_unique = 1
      AND has_filter = 1) SET @ok = 0;

IF @ok = 0
BEGIN
    THROW 50039, 'S0039 did not leave dbo.notifications in the expected shape. It has been rolled back.', 1;
END;
GO
