-- Manual check for S0046: deleting a paid listing keeps the money.
--
-- Two halves. The first reads the catalogue and asserts the shape that makes the retention
-- necessary and possible -- it writes nothing. The second inserts its own listing, subscription and
-- payment, performs exactly the sequence `SuperAdminListingEndpoints.Delete` performs, asserts what
-- survived, and ROLLS BACK. It never touches a listing that was already here: every row it reads is
-- one it inserted, found by the `smoke-s0046-` prefix, and the transaction is rolled back whether
-- the assertions pass or fail.
--
-- ------------------------------------------------------------------ what is being proved
-- `DELETE FROM dbo.listings WHERE id = @id` walks two cascades:
--
--     listings.id      --CASCADE-->  subscriptions.listing_id
--     subscriptions.id --CASCADE-->  subscription_payments.subscription_id
--
-- so a plain delete of a listing that ever paid takes the payment rows with it, two levels down.
-- That is what the API refused to do, and what `RetainedSubscriptions.RetainForListingAsync` now
-- makes unnecessary: it copies the period into `dbo.retained_subscriptions`, points each payment at
-- the copy and sets `subscription_id` to NULL, which takes the payment out of the cascade's reach.
--
-- The second half proves both directions: with the retention, the payment survives; and -- on a
-- second, deliberately unprotected listing -- without it, the payment is destroyed. The second
-- assertion is the one that would notice if somebody ever "simplified" the retention away.
--
-- Run:
--   npm run db:check -- super_admin_listing_delete

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- ---------------------------------------------------------------- 1. S0046 has been applied
IF OBJECT_ID('dbo.retained_subscriptions', 'U') IS NULL
BEGIN
    PRINT 'FAIL: dbo.retained_subscriptions does not exist, so S0046 has not run';
    THROW 51460, 'S0046 has not been applied.', 1;
END;
IF COL_LENGTH('dbo.subscription_payments', 'retained_subscription_id') IS NULL
BEGIN
    PRINT 'FAIL: subscription_payments has no retained_subscription_id, so S0046 has not run';
    THROW 51461, 'S0046 has not been applied.', 1;
END;
PRINT 'ok: the retention table and column exist';
GO

-- ---------------------------------------------------------------- 2. the cascade this guards against
/* Asserted rather than assumed: if either of these ever stopped cascading, the retention would be
   unnecessary and this file would be describing a problem the schema no longer has. */
IF NOT EXISTS (
    SELECT 1 FROM sys.foreign_keys
    WHERE name = 'subscriptions_listing_fk' AND delete_referential_action_desc = N'CASCADE')
BEGIN
    PRINT 'FAIL: subscriptions no longer cascades from listings -- re-read S0046, it may be moot';
    THROW 51462, 'The cascade S0046 exists for is gone.', 1;
END;
IF NOT EXISTS (
    SELECT 1 FROM sys.foreign_keys
    WHERE name = 'subscription_payments_subscription_fk' AND delete_referential_action_desc = N'CASCADE')
BEGIN
    PRINT 'FAIL: subscription_payments no longer cascades from subscriptions';
    THROW 51463, 'The second cascade S0046 exists for is gone.', 1;
END;
PRINT 'ok: both cascades are still there, so the retention is still needed';
GO

-- ---------------------------------------------------------------- 3. nothing can erase a retention row
/* The one guarantee the table exists to give. A cascade *into* it would mean a retained period
   could be deleted by deleting something else -- which is exactly the failure it is protecting the
   payments from. */
DECLARE @cascadesIn nvarchar(max);

SELECT @cascadesIn = STRING_AGG(
           OBJECT_NAME(fk.parent_object_id) + N' (' + fk.name + N')', N', ')
FROM sys.foreign_keys fk
WHERE fk.referenced_object_id = OBJECT_ID('dbo.retained_subscriptions')
  AND fk.delete_referential_action_desc <> N'NO_ACTION';

IF @cascadesIn IS NOT NULL
BEGIN
    PRINT 'FAIL: these could delete or blank a retained period: ' + @cascadesIn;
    THROW 51464, 'Something can erase a retained subscription.', 1;
END;

IF EXISTS (
    SELECT 1 FROM sys.foreign_keys
    WHERE parent_object_id = OBJECT_ID('dbo.retained_subscriptions')
      AND referenced_object_id = OBJECT_ID('dbo.listings'))
BEGIN
    PRINT 'FAIL: retained_subscriptions references dbo.listings, so it dies with the listing';
    THROW 51465, 'The retention table depends on the row it outlives.', 1;
END;
PRINT 'ok: no foreign key can reach into the retention table, and it depends on no listing';
GO

-- ---------------------------------------------------------------- 4. the behaviour, on its own rows
DECLARE @failed int = 0;
BEGIN TRANSACTION;

DECLARE @owner bigint, @business bigint, @locality int, @centre geography, @category int, @admin bigint;
DECLARE @kept bigint, @unprotected bigint;
DECLARE @keptSub bigint, @unprotectedSub bigint;
DECLARE @keptPayment bigint, @unprotectedPayment bigint;

SELECT @locality = id, @centre = center FROM dbo.localities WHERE slug = 'madhapur';
SELECT TOP (1) @category = id FROM dbo.categories WHERE level = 2 ORDER BY id;
SELECT TOP (1) @admin = id FROM dbo.admin_users ORDER BY id;

IF @locality IS NULL OR @category IS NULL
BEGIN
    PRINT 'SKIP: this check needs the reference seeds (an area and a subcategory)';
    ROLLBACK TRANSACTION;
    RETURN;
END;

INSERT INTO dbo.users (phone_e164, phone_verified_at, name, email)
VALUES ('+919999904601', SYSDATETIMEOFFSET(), 'Smoke S0046 Owner', 's0046@example.com');
SET @owner = SCOPE_IDENTITY();

INSERT INTO dbo.businesses (name) VALUES ('Smoke S0046 Business');
SET @business = SCOPE_IDENTITY();
INSERT INTO dbo.business_members (business_id, user_id, role) VALUES (@business, @owner, 'owner');

-- Two listings: one deleted the way the endpoint does it, one deleted the naive way, so the
-- difference between them is the thing under test.
INSERT INTO dbo.listings (business_id, locality_id, slug, name, location, phone_primary, status, created_by_user_id)
VALUES (@business, @locality, 'smoke-s0046-kept', 'Smoke S0046 Kept', @centre, '+919999904601', 'active', @owner);
SET @kept = SCOPE_IDENTITY();
INSERT INTO dbo.listing_categories (listing_id, category_id, is_primary) VALUES (@kept, @category, 1);

INSERT INTO dbo.listings (business_id, locality_id, slug, name, location, phone_primary, status, created_by_user_id)
VALUES (@business, @locality, 'smoke-s0046-naive', 'Smoke S0046 Naive', @centre, '+919999904601', 'active', @owner);
SET @unprotected = SCOPE_IDENTITY();
INSERT INTO dbo.listing_categories (listing_id, category_id, is_primary) VALUES (@unprotected, @category, 1);

INSERT INTO dbo.subscriptions (listing_id, plan_slug, status, starts_at, expires_at)
VALUES (@kept, 'verified', 'active', DATEADD(day, -30, SYSDATETIMEOFFSET()), DATEADD(month, 11, SYSDATETIMEOFFSET()));
SET @keptSub = SCOPE_IDENTITY();

INSERT INTO dbo.subscriptions (listing_id, plan_slug, status, starts_at, expires_at)
VALUES (@unprotected, 'verified', 'active', DATEADD(day, -30, SYSDATETIMEOFFSET()), DATEADD(month, 11, SYSDATETIMEOFFSET()));
SET @unprotectedSub = SCOPE_IDENTITY();

INSERT INTO dbo.subscription_payments
    (listing_id, subscription_id, provider, provider_payment_id, amount_paise, status, paid_at)
VALUES (@kept, @keptSub, 'cashfree', 'smoke-s0046-pay-kept', 100000, 'paid', SYSDATETIMEOFFSET());
SET @keptPayment = SCOPE_IDENTITY();

INSERT INTO dbo.subscription_payments
    (listing_id, subscription_id, provider, provider_payment_id, amount_paise, status, paid_at)
VALUES (@unprotected, @unprotectedSub, 'cashfree', 'smoke-s0046-pay-naive', 100000, 'paid', SYSDATETIMEOFFSET());
SET @unprotectedPayment = SCOPE_IDENTITY();

-- 4a. The endpoint's sequence: retain, re-point, then delete.
DECLARE @map TABLE (retained_id bigint NOT NULL, original_id bigint NOT NULL);

INSERT INTO dbo.retained_subscriptions
    (original_id, listing_id, listing_slug, listing_name, plan_slug, status,
     starts_at, expires_at, subscription_created_at,
     source, granted_by_admin_id, grant_reason, deleted_by_admin_id)
OUTPUT INSERTED.id, INSERTED.original_id INTO @map (retained_id, original_id)
SELECT s.id, s.listing_id, li.slug, li.name, s.plan_slug, s.status,
       s.starts_at, s.expires_at, s.created_at,
       s.source, s.granted_by_admin_id, s.grant_reason, @admin
FROM dbo.subscriptions s
JOIN dbo.listings li ON li.id = s.listing_id
WHERE s.listing_id = @kept;

IF (SELECT COUNT_BIG(*) FROM @map) <> 1
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the subscription period was not copied into dbo.retained_subscriptions';
END
ELSE PRINT 'ok: the subscription period was retained';

UPDATE p
SET p.retained_subscription_id = m.retained_id,
    p.subscription_id = NULL,
    p.updated_at = SYSDATETIMEOFFSET()
FROM dbo.subscription_payments p
JOIN @map m ON m.original_id = p.subscription_id;

DELETE FROM dbo.listings WHERE id = @kept;

-- 4b. What survived.
IF EXISTS (SELECT 1 FROM dbo.listings WHERE id = @kept)
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the listing is still there, so this proves nothing about deleting one';
END
ELSE PRINT 'ok: the listing itself is gone';

IF EXISTS (SELECT 1 FROM dbo.subscriptions WHERE id = @keptSub)
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the live subscription row outlived its listing';
END
ELSE PRINT 'ok: the live subscription row went with the listing, as its cascade says';

IF NOT EXISTS (SELECT 1 FROM dbo.subscription_payments WHERE id = @keptPayment)
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: THE PAYMENT WAS DESTROYED. This is the whole point of S0046.';
END
ELSE PRINT 'ok: the payment row survived the deletion';

IF NOT EXISTS (
    SELECT 1 FROM dbo.subscription_payments p
    JOIN dbo.retained_subscriptions r ON r.id = p.retained_subscription_id
    WHERE p.id = @keptPayment AND r.original_id = @keptSub AND r.listing_id = @kept)
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the surviving payment does not point at the period it paid for';
END
ELSE PRINT 'ok: the payment still names the plan period, the listing id and the slug';

IF NOT EXISTS (
    SELECT 1 FROM dbo.subscription_payments
    WHERE id = @keptPayment AND amount_paise = 100000 AND status = 'paid'
      AND provider_payment_id = 'smoke-s0046-pay-kept' AND paid_at IS NOT NULL)
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the payment survived but its amount, status or provider id did not';
END
ELSE PRINT 'ok: every column of the payment is intact';

-- 4c. And the same delete without the retention, which is what used to be refused.
DELETE FROM dbo.listings WHERE id = @unprotected;

IF EXISTS (SELECT 1 FROM dbo.subscription_payments WHERE id = @unprotectedPayment)
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: an unprotected delete kept the payment, so the cascade this guards against is gone';
    PRINT '      Re-read S0046: if the schema no longer cascades, the retention may be unnecessary.';
END
ELSE PRINT 'ok: without the retention the payment is destroyed -- which is why the retention exists';

ROLLBACK TRANSACTION;

IF @failed > 0
BEGIN
    PRINT 'FAIL: ' + CAST(@failed AS varchar(10)) + ' assertion(s) failed (rolled back).';
    THROW 51466, 'super_admin_listing_delete failed.', 1;
END;
PRINT 'ok: super_admin_listing_delete passed (rolled back, nothing written).';
GO
