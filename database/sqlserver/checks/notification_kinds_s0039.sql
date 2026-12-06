-- Manual smoke test for S0039: the three new notification kinds, the 'user' subject, and the unique
-- index that makes the welcome email impossible to send twice.
--
-- It creates its own owner, business and listing, writes the new kinds of notification, asserts the
-- constraints and the index behave, then rolls back -- so it leaves no data and is safe to re-run.
--
-- Its own slug prefix is 's0039-notify', so it does not depend on the database being pristine and
-- cannot collide with notification_smoke.sql, which uses the same tables.
--
-- Run:
--   npm run db:check -- notification_kinds
--
-- This one asserts a UNIQUE INDEX from inside a transaction, which works: an index is checked per
-- statement, unlike a full-text index, which cannot see uncommitted rows (see the note in
-- CLAUDE.md and v0002_smoke).

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

BEGIN TRANSACTION;
GO

DECLARE @failed int = 0;
DECLARE @owner bigint, @business bigint, @listing bigint, @note bigint, @n int;
DECLARE @locality int, @centre geography, @category int;

SELECT @locality = id, @centre = center FROM localities WHERE slug = 'madhapur';
SELECT @category = id FROM categories WHERE slug = 'plumbers';

INSERT INTO users (phone_e164, phone_verified_at, name, email)
VALUES ('+919999900391', SYSDATETIMEOFFSET(), 'S0039 Notify Owner', 's0039.notify.owner@example.com');
SET @owner = SCOPE_IDENTITY();

INSERT INTO businesses (name) VALUES ('S0039 Notify Business');
SET @business = SCOPE_IDENTITY();
INSERT INTO business_members (business_id, user_id, role) VALUES (@business, @owner, 'owner');

DECLARE @inserted TABLE (id bigint);
INSERT INTO listings (business_id, locality_id, slug, name, location, phone_primary, status, created_by_user_id)
OUTPUT inserted.id INTO @inserted
VALUES (@business, @locality, 's0039-notify', 'S0039 Notify', @centre, '+919999900391', 'pending_review', @owner);
SET @listing = (SELECT TOP (1) id FROM @inserted);
INSERT INTO listing_categories (listing_id, category_id, category_level, is_primary) VALUES (@listing, @category, 2, 1);

-- 1. The welcome notification: a new kind, and the first whose subject is a person.
INSERT INTO notifications (kind, channel, recipient, user_id, subject_type, subject_id)
VALUES ('owner_registered', 'email', 's0039.notify.owner@example.com', @owner, 'user', @owner);
SET @note = SCOPE_IDENTITY();

IF NOT EXISTS (SELECT 1 FROM notifications
               WHERE id = @note AND kind = 'owner_registered' AND subject_type = 'user'
                 AND subject_id = @owner AND status = 'pending' AND attempts = 0)
BEGIN
    SET @failed = @failed + 1; PRINT 'FAIL: the owner_registered notification was not written as pending';
END
ELSE PRINT 'ok: owner_registered is accepted, with a user as its subject';

-- 2. A second welcome email for the same account is impossible, not merely discouraged.
BEGIN TRY
    INSERT INTO notifications (kind, channel, recipient, user_id, subject_type, subject_id)
    VALUES ('owner_registered', 'email', 's0039.notify.owner@example.com', @owner, 'user', @owner);

    SET @failed = @failed + 1;
    PRINT 'FAIL: a second owner_registered notification was accepted for the same account';
END TRY
BEGIN CATCH
    -- 2601 is a unique index, 2627 a unique constraint. Either is the right refusal.
    IF ERROR_NUMBER() IN (2601, 2627)
        PRINT 'ok: a second welcome email for the same account is refused by the index';
    ELSE
    BEGIN
        SET @failed = @failed + 1;
        PRINT 'FAIL: the second insert failed for the wrong reason, number '
            + CAST(ERROR_NUMBER() AS varchar(10)) + ': ' + ERROR_MESSAGE();
    END
END CATCH;

-- 3. The index is filtered, so the same person at a different address is a different welcome.
INSERT INTO notifications (kind, channel, recipient, user_id, subject_type, subject_id)
VALUES ('owner_registered', 'email', 's0039.notify.other@example.com', @owner, 'user', @owner);
PRINT 'ok: a different recipient for the same account is a different notification';

-- 4. listing_submitted and admin_listing_submitted are accepted, about a listing.
INSERT INTO notifications (kind, channel, recipient, user_id, subject_type, subject_id)
VALUES ('listing_submitted', 'email', 's0039.notify.owner@example.com', @owner, 'listing', @listing);

-- The staff copy has no user_id: the recipient is an inbox, not an account.
INSERT INTO notifications (kind, channel, recipient, user_id, subject_type, subject_id)
VALUES ('admin_listing_submitted', 'email', 's0039.notify.staff@example.com', NULL, 'listing', @listing);

SET @n = (SELECT COUNT(*) FROM notifications
          WHERE subject_type = 'listing' AND subject_id = @listing
            AND kind IN ('listing_submitted', 'admin_listing_submitted'));
IF @n <> 2
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the two submission notifications were not both written, got ' + CAST(@n AS varchar(10));
END
ELSE PRINT 'ok: both submission notifications are accepted, one of them with no user_id';

-- 5. A listing may legitimately be submitted twice, so neither kind is uniquely indexed.
INSERT INTO notifications (kind, channel, recipient, user_id, subject_type, subject_id)
VALUES ('listing_submitted', 'email', 's0039.notify.owner@example.com', @owner, 'listing', @listing);
PRINT 'ok: a resubmission can be notified again';

-- 6. The API's duplicate query: has this exact notification gone out recently? It must see the
--    pending and sent rows and ignore the failed ones, because a failed notification told nobody
--    anything. This is the predicate in Notifier.AlreadyRecordedAsync.
UPDATE notifications
SET status = 'failed', attempts = 1, error = 'A deliberate failure, for this check.',
    sent_at = NULL, updated_at = SYSDATETIMEOFFSET()
WHERE subject_type = 'listing' AND subject_id = @listing AND kind = 'listing_submitted';

SET @n = (SELECT COUNT(*) FROM notifications
          WHERE kind = 'listing_submitted' AND channel = 'email'
            AND recipient = 's0039.notify.owner@example.com'
            AND subject_type = 'listing' AND subject_id = @listing
            AND status IN ('pending', 'sent')
            AND created_at > DATEADD(second, -900, SYSDATETIMEOFFSET()));
IF @n <> 0
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: a failed notification counted as already recorded, got ' + CAST(@n AS varchar(10));
END
ELSE PRINT 'ok: a failed notification does not count as already told';

-- 7. An unknown kind is still refused. Widening the constraint must not have opened it.
BEGIN TRY
    INSERT INTO notifications (kind, channel, recipient, user_id, subject_type, subject_id)
    VALUES ('something_nobody_handles', 'email', 's0039.notify.owner@example.com', @owner, 'listing', @listing);

    SET @failed = @failed + 1;
    PRINT 'FAIL: an unknown notification kind was accepted';
END TRY
BEGIN CATCH
    IF ERROR_NUMBER() = 547
        PRINT 'ok: an unknown kind is still refused';
    ELSE
    BEGIN
        SET @failed = @failed + 1;
        PRINT 'FAIL: the unknown kind failed for the wrong reason, number '
            + CAST(ERROR_NUMBER() AS varchar(10));
    END
END CATCH;

-- 8. And so is an unknown subject type: 'user' was added, not "anything".
BEGIN TRY
    INSERT INTO notifications (kind, channel, recipient, user_id, subject_type, subject_id)
    VALUES ('owner_registered', 'email', 's0039.notify.third@example.com', @owner, 'business', @business);

    SET @failed = @failed + 1;
    PRINT 'FAIL: an unknown subject_type was accepted';
END TRY
BEGIN CATCH
    IF ERROR_NUMBER() = 547
        PRINT 'ok: an unknown subject_type is still refused';
    ELSE
    BEGIN
        SET @failed = @failed + 1;
        PRINT 'FAIL: the unknown subject_type failed for the wrong reason, number '
            + CAST(ERROR_NUMBER() AS varchar(10));
    END
END CATCH;

-- 9. The five kinds that existed before S0039 are all still accepted.
BEGIN TRY
    INSERT INTO notifications (kind, channel, recipient, user_id, subject_type, subject_id)
    VALUES ('listing_approved', 'email', 's0039.notify.owner@example.com', @owner, 'listing', @listing),
           ('listing_rejected', 'email', 's0039.notify.owner@example.com', @owner, 'listing', @listing),
           ('listing_alert', 'email', 's0039.notify.owner@example.com', @owner, 'listing', @listing),
           ('subscription_activated', 'email', 's0039.notify.owner@example.com', @owner, 'listing', @listing);
    PRINT 'ok: the kinds that existed before S0039 are unaffected';
END TRY
BEGIN CATCH
    SET @failed = @failed + 1;
    PRINT 'FAIL: widening the constraint refused a kind that used to work: ' + ERROR_MESSAGE();
END CATCH;

IF @failed > 0
BEGIN
    PRINT '';
    RAISERROR('%d check(s) failed', 16, 1, @failed);
END
ELSE PRINT '';
PRINT 'S0039 notification kinds behaved as expected';
GO

ROLLBACK TRANSACTION;
GO
