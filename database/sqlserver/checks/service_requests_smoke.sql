-- Manual smoke test for the owner Services section (S0044): dbo.service_requests.
--
-- What matters here is not that a row can be inserted -- it is the four rules the Services screens
-- depend on and cannot enforce on their own:
--
--   1. Isolation. One owner's request list must never contain another owner's requests, and
--      ownership is a row in dbo.business_members, not a matching phone number (CLAUDE.md).
--   2. The two CHECKs. A direct INSERT must not be able to invent a sixth status or a service the
--      catalogue has never heard of, because the API's list of five is not the only way in.
--   3. The duplicate guard. The exact query the POST uses must find an open request and must not
--      find a settled one -- otherwise an owner is either told "accepted" and "declined" about the
--      same ask, or blocked forever by something already answered.
--   4. Deleting a listing still works, and the request survives it. The listing reference is
--      ON DELETE SET NULL: the row stays, forgets which listing it was about, and `user_id` still
--      says who asked. A blocking reference would turn the owner's Delete button into a 500.
--
-- Also asserted: the two notification kinds S0044 added, and the `service_request` subject type it
-- widened `notifications_subject_type_check` to admit. Both halves of the notification are written
-- inside the same transaction as the request, so a CHECK that refuses one of them does not lose an
-- email -- it loses the request. That is what this check caught: the first draft of S0044 widened
-- the kinds and forgot the subject.
--
-- It creates its own owner, business, listing, admin account and requests, asserts, then rolls
-- back, so it leaves no data and is safe to re-run. Every slug and address is prefixed
-- `smoke-sr-` / `smoke-sr.` so it cannot collide with another check or a leftover API row.
--
-- No notification is delivered by this: a row in dbo.notifications is a record, and delivery is a
-- separate step the API takes after a commit that never happens here.
--
-- Run:
--   npm run db:check -- service_requests

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

BEGIN TRANSACTION;
GO

DECLARE @failed int = 0;
DECLARE @one bigint, @two bigint, @b1 bigint, @b2 bigint, @l1 bigint, @l2 bigint, @admin bigint;
DECLARE @open bigint, @settled bigint, @general bigint, @found bigint, @n int, @status varchar(20);
DECLARE @locality int, @centre geography;

SELECT @locality = id, @centre = center FROM dbo.localities WHERE slug = 'madhapur';

-- Two unrelated owners, each with their own business and listing.
INSERT INTO dbo.users (phone_e164, phone_verified_at, name, email)
VALUES ('+919999900121', SYSDATETIMEOFFSET(), 'Smoke Sr Owner One', 'smoke-sr.one@example.com');
SET @one = SCOPE_IDENTITY();

INSERT INTO dbo.users (phone_e164, phone_verified_at, name, email)
VALUES ('+919999900122', SYSDATETIMEOFFSET(), 'Smoke Sr Owner Two', 'smoke-sr.two@example.com');
SET @two = SCOPE_IDENTITY();

INSERT INTO dbo.businesses (name) VALUES ('Smoke Sr Business One');
SET @b1 = SCOPE_IDENTITY();
INSERT INTO dbo.business_members (business_id, user_id, role) VALUES (@b1, @one, 'owner');

INSERT INTO dbo.businesses (name) VALUES ('Smoke Sr Business Two');
SET @b2 = SCOPE_IDENTITY();
INSERT INTO dbo.business_members (business_id, user_id, role) VALUES (@b2, @two, 'owner');

INSERT INTO dbo.listings (business_id, locality_id, slug, name, location, phone_primary, status, created_by_user_id)
VALUES (@b1, @locality, 'smoke-sr-one', 'Smoke Sr One', @centre, '+919999900121', 'active', @one);
SET @l1 = SCOPE_IDENTITY();

INSERT INTO dbo.listings (business_id, locality_id, slug, name, location, phone_primary, status, created_by_user_id)
VALUES (@b2, @locality, 'smoke-sr-two', 'Smoke Sr Two', @centre, '+919999900122', 'active', @two);
SET @l2 = SCOPE_IDENTITY();

INSERT INTO dbo.admin_users (email, display_name, password_hash, status)
VALUES ('smoke-sr.admin@example.com', N'Smoke Sr Admin', 'not-a-real-hash', 'active');
SET @admin = SCOPE_IDENTITY();

-- ---------------------------------------------------------------- 1. the defaults
/* The API sends neither status nor timestamps, so if the defaults were missing the first request
   ever made would fail on a NOT NULL column. */
INSERT INTO dbo.service_requests (service_key, listing_id, user_id, note)
VALUES ('advertisements', @l1, @one, N'We want to advertise on the homepage.');
SET @open = SCOPE_IDENTITY();

SELECT @status = status FROM dbo.service_requests WHERE id = @open;
IF @status <> 'new'
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: a new request defaulted to status ' + @status + ', expected new';
END
ELSE PRINT 'ok: a request with no status given starts as new';

IF EXISTS (SELECT 1 FROM dbo.service_requests
           WHERE id = @open AND (created_at IS NULL OR updated_at IS NULL))
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the timestamps were not defaulted';
END
ELSE PRINT 'ok: created_at and updated_at are defaulted';

-- ---------------------------------------------------------------- 2. the CHECKs
BEGIN TRY
    INSERT INTO dbo.service_requests (service_key, listing_id, user_id, status)
    VALUES ('advertisements', @l1, @one, 'approved');
    SET @failed = @failed + 1;
    PRINT 'FAIL: status ''approved'' was accepted; the five statuses are not enforced';
END TRY
BEGIN CATCH
    PRINT 'ok: a status outside the five is refused';
END CATCH

BEGIN TRY
    INSERT INTO dbo.service_requests (service_key, listing_id, user_id)
    VALUES ('mobile_app', @l1, @one);
    SET @failed = @failed + 1;
    PRINT 'FAIL: service_key ''mobile_app'' was accepted; the catalogue is not enforced';
END TRY
BEGIN CATCH
    PRINT 'ok: a service the catalogue does not have is refused';
END CATCH

-- Every one of the five the catalogue offers must be insertable, or a screen offers something the
-- database then refuses.
SET @n = 0;
BEGIN TRY
    INSERT INTO dbo.service_requests (service_key, listing_id, user_id)
    VALUES ('promote', @l1, @one),
           ('website_builder', @l1, @one),
           ('video_shoot', @l1, @one),
           ('video_editing', @l1, @one);
    SET @n = 4;
END TRY
BEGIN CATCH
    PRINT 'FAIL: one of the five catalogue services was refused: ' + ERROR_MESSAGE();
END CATCH
IF @n <> 4
BEGIN
    SET @failed = @failed + 1;
END
ELSE PRINT 'ok: all five services the catalogue offers are accepted';

-- ---------------------------------------------------------------- 3. the duplicate guard
/* The verbatim query from POST /api/v1/me/services/requests. An open request must be found. */
SET @found = NULL;
SELECT TOP (1) @found = id FROM dbo.service_requests
WHERE user_id = @one AND service_key = 'advertisements'
  AND ((@l1 IS NULL AND listing_id IS NULL) OR listing_id = @l1)
  AND status IN ('new', 'in_review');
IF @found IS NULL
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the duplicate guard did not find the open request, so an owner can ask twice';
END
ELSE PRINT 'ok: the duplicate guard finds an open request for the same service and listing';

-- A settled one must not be found, or the owner is blocked forever by something already answered.
INSERT INTO dbo.service_requests (service_key, listing_id, user_id, status, admin_note)
VALUES ('advertisements', @l2, @two, 'declined', N'Not available in this area yet.');
SET @settled = SCOPE_IDENTITY();

SET @found = NULL;
SELECT TOP (1) @found = id FROM dbo.service_requests
WHERE user_id = @two AND service_key = 'advertisements'
  AND ((@l2 IS NULL AND listing_id IS NULL) OR listing_id = @l2)
  AND status IN ('new', 'in_review');
IF @found IS NOT NULL
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the duplicate guard found a declined request, so the owner can never ask again';
END
ELSE PRINT 'ok: a settled request does not block asking again';

/* A request with no listing is a different ask from one about a listing, and the guard has to tell
   them apart -- otherwise asking about one business silently blocks asking in general. */
INSERT INTO dbo.service_requests (service_key, listing_id, user_id)
VALUES ('website_builder', NULL, @two);
SET @general = SCOPE_IDENTITY();

SET @found = NULL;
SELECT TOP (1) @found = id FROM dbo.service_requests
WHERE user_id = @two AND service_key = 'website_builder'
  AND ((@l2 IS NULL AND listing_id IS NULL) OR listing_id = @l2)
  AND status IN ('new', 'in_review');
IF @found IS NOT NULL
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: a request with no listing matched a request about a listing';
END
ELSE PRINT 'ok: a request with no listing is not confused with one about a listing';

-- ---------------------------------------------------------------- 4. isolation
/* The owner's own screen reads WHERE sr.user_id = @user and nothing else. Owner one must not see
   owner two's three rows, and owner two must not see owner one's five. */
SELECT @n = COUNT(*) FROM dbo.service_requests WHERE user_id = @one;
IF @n <> 5
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: owner one sees ' + CAST(@n AS varchar(10)) + ' requests, expected 5';
END
ELSE PRINT 'ok: owner one sees only their own five requests';

SELECT @n = COUNT(*) FROM dbo.service_requests WHERE user_id = @two;
IF @n <> 2
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: owner two sees ' + CAST(@n AS varchar(10)) + ' requests, expected 2';
END
ELSE PRINT 'ok: owner two sees only their own two requests';

/* The ownership join the POST uses, run as owner one against owner two's listing. It must return
   nothing: that is the whole of the rule that stops an owner asking us to advertise a business
   that is not theirs. */
SET @found = NULL;
SELECT @found = li.id
FROM dbo.listings li
JOIN dbo.business_members bm ON bm.business_id = li.business_id AND bm.user_id = @one
WHERE li.id = @l2;
IF @found IS NOT NULL
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: owner one reached owner two''s listing through business_members';
END
ELSE PRINT 'ok: an owner cannot raise a request against somebody else''s listing';

-- ---------------------------------------------------------------- 5. the withdraw query
/* The verbatim UPDATE from POST .../withdraw. Run as the wrong owner it must change nothing, and
   run as the right one it must settle the row. */
UPDATE dbo.service_requests
   SET status = 'withdrawn', updated_at = SYSDATETIMEOFFSET()
 WHERE id = @open AND user_id = @two AND status IN ('new', 'in_review');
IF @@ROWCOUNT <> 0
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the wrong owner withdrew a request';
END
ELSE PRINT 'ok: another owner cannot withdraw a request';

UPDATE dbo.service_requests
   SET status = 'withdrawn', updated_at = SYSDATETIMEOFFSET()
 WHERE id = @open AND user_id = @one AND status IN ('new', 'in_review');
SET @n = @@ROWCOUNT;
IF @n <> 1
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the owner''s own withdraw changed ' + CAST(@n AS varchar(10)) + ' rows, expected 1';
END
ELSE PRINT 'ok: the owner withdraws their own open request';

-- Twice is not an error but it is not a second change either: the second attempt finds nothing open.
UPDATE dbo.service_requests
   SET status = 'withdrawn', updated_at = SYSDATETIMEOFFSET()
 WHERE id = @open AND user_id = @one AND status IN ('new', 'in_review');
IF @@ROWCOUNT <> 0
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: a withdrawn request was withdrawn again';
END
ELSE PRINT 'ok: withdrawing an already settled request changes nothing';

-- ---------------------------------------------------------------- 6. the staff queue ordering
/* The queue puts the open ones first whatever their age, because that is what anybody working from
   it needs. Asserted on the ordering expression itself rather than on a page of rows. */
SELECT TOP (1) @status = status FROM dbo.service_requests
WHERE user_id IN (@one, @two)
ORDER BY CASE WHEN status IN ('new', 'in_review') THEN 0 ELSE 1 END, created_at DESC;
IF @status NOT IN ('new', 'in_review')
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the queue ordering put a settled request (' + @status + ') first';
END
ELSE PRINT 'ok: the staff queue puts open requests first';

-- ---------------------------------------------------------------- 7. an admin decision
UPDATE dbo.service_requests
   SET status = 'accepted', admin_note = N'Call booked for Tuesday.',
       handled_by_admin_id = @admin, updated_at = SYSDATETIMEOFFSET()
 WHERE id = @general;
IF NOT EXISTS (SELECT 1 FROM dbo.service_requests
               WHERE id = @general AND status = 'accepted' AND handled_by_admin_id = @admin)
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the admin decision was not recorded';
END
ELSE PRINT 'ok: a decision records who made it and what the owner is told';

-- ---------------------------------------------------------------- 8. the notification rows
/* Both halves of the conversation go through dbo.notifications, written inside the same transaction
   as the request itself -- so a CHECK that refuses the notification does not merely lose the email,
   it loses the request. Inserted and asserted rather than read from sys: a constraint's definition
   can contain the word and still refuse the row.

   Two things have to be allowed, and S0044 widens both: the kind, and the subject. The subject is
   the request, not the listing, because a request may have no listing at all.

   The staff copy carries user_id NULL on purpose: the recipient is an inbox, not an account. */
BEGIN TRY
    INSERT INTO dbo.notifications (kind, channel, recipient, user_id, subject_type, subject_id)
    VALUES ('service_requested', 'email', 'smoke-sr.staff@example.com', NULL, 'service_request', @general),
           ('service_request_updated', 'email', 'smoke-sr.two@example.com', @two, 'service_request', @general);
    PRINT 'ok: both service notification kinds are accepted, with a service request as the subject';
END TRY
BEGIN CATCH
    SET @failed = @failed + 1;
    PRINT 'FAIL: a service notification was refused: ' + ERROR_MESSAGE();
END CATCH

-- The eight kinds and three subjects that came before must still be accepted. A replacement CHECK
-- that lost one would stop an enquiry notification being recorded, and that shows up as silence.
BEGIN TRY
    INSERT INTO dbo.notifications (kind, channel, recipient, user_id, subject_type, subject_id)
    VALUES ('enquiry_received', 'email', 'smoke-sr.one@example.com', @one, 'listing', @l1);
    PRINT 'ok: the kinds and subjects that came before S0044 are still accepted';
END TRY
BEGIN CATCH
    SET @failed = @failed + 1;
    PRINT 'FAIL: enquiry_received about a listing was refused, so S0044 narrowed a CHECK: ' + ERROR_MESSAGE();
END CATCH

/* And the CHECK is really there, so the two assertions above are not passing because nothing is
   being enforced. Without this, dropping notifications_subject_type_check entirely would make this
   section greener rather than redder. */
BEGIN TRY
    INSERT INTO dbo.notifications (kind, channel, recipient, user_id, subject_type, subject_id)
    VALUES ('service_requested', 'email', 'smoke-sr.staff@example.com', NULL, 'invoice', @general);
    SET @failed = @failed + 1;
    PRINT 'FAIL: subject_type ''invoice'' was accepted, so nothing is enforcing the subject at all';
END TRY
BEGIN CATCH
    PRINT 'ok: a subject the schema does not know is still refused';
END CATCH

-- ---------------------------------------------------------------- 9. deleting the listing
/* The owner's delete path is a real DELETE FROM dbo.listings. With a blocking reference this throws
   as soon as one request exists, and the owner gets a 500 from their own Delete button. With
   ON DELETE SET NULL the request stays and forgets which listing it was about. */
SELECT @n = COUNT(*) FROM dbo.service_requests WHERE listing_id = @l1;
IF @n = 0
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: this check has no request pointing at the listing, so the next assertion proves nothing';
END
ELSE PRINT 'ok: the listing has requests pointing at it before it is deleted';

BEGIN TRY
    DELETE FROM dbo.listings WHERE id = @l1;
    PRINT 'ok: a listing with service requests can still be deleted';
END TRY
BEGIN CATCH
    SET @failed = @failed + 1;
    PRINT 'FAIL: deleting a listing with a service request threw: ' + ERROR_MESSAGE();
END CATCH

SELECT @n = COUNT(*) FROM dbo.service_requests WHERE user_id = @one;
IF @n <> 5
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: owner one has ' + CAST(@n AS varchar(10)) + ' requests after the delete, expected 5';
END
ELSE PRINT 'ok: the requests survived the listing being deleted';

IF EXISTS (SELECT 1 FROM dbo.service_requests WHERE user_id = @one AND listing_id IS NOT NULL)
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: a request still points at the deleted listing';
END
ELSE PRINT 'ok: the surviving requests forgot the listing and still know who asked';

IF @failed > 0
BEGIN
    PRINT '';
    RAISERROR('%d check(s) failed', 16, 1, @failed);
END
ELSE PRINT '';
PRINT 'service requests are isolated per owner, constrained to the catalogue, asked once, and outlive their listing';
GO

ROLLBACK TRANSACTION;
GO
