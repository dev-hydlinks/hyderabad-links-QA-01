-- S0046: where a paid listing's financial record goes when the listing is deleted.
--
-- Purely additive: one new table, one new nullable column and one new foreign key. No existing
-- table, column, constraint, index or row is altered or dropped, so there is no
-- `approved-destructive` marker to give.
--
-- ------------------------------------------------------------------ the problem this solves
-- Two cascades meet on the money:
--
--     listings.id      --ON DELETE CASCADE-->  subscriptions.listing_id
--     subscriptions.id --ON DELETE CASCADE-->  subscription_payments.subscription_id
--
-- SQL Server walks that chain, so `DELETE FROM dbo.listings WHERE id = @id` removes the listing's
-- subscription periods *and, through them, every payment row linked to one* -- the amount, the
-- provider's payment id, `paid_at`, all of it. No application code is involved and nothing is kept.
--
-- That is why `DELETE /api/v1/super-admin/listings/{id}` refused a listing with any financial
-- history at all and told staff to archive it instead. The refusal was correct and the advice was
-- good, but it left a super admin unable to remove a listing permanently, which they sometimes have
-- to be able to do -- a test listing bought a plan with a sandbox payment, a business asked for its
-- record to be removed, a duplicate was paid for twice.
--
-- `subscription_payments.listing_id` carries no foreign key, on purpose and since S0009: it would
-- give SQL Server two cascade paths to the same table, which it refuses outright. So the payments
-- *not* linked to a subscription already survive a listing delete, with a `listing_id` pointing at
-- nothing. Half-erased and half-orphaned was the worst of both.
--
-- ------------------------------------------------------------------ what this adds
--   * `dbo.retained_subscriptions` -- the subscription period, copied out of `dbo.subscriptions`
--     immediately before the listing is deleted, together with the identity of the listing it
--     belonged to. It has no foreign key to `dbo.listings`, because the whole point is that the
--     listing is about to stop existing. It copies the grant columns too (S0033): a complimentary
--     period has no payment row anywhere, so those three columns are the only record that a year
--     of Verified was given away, and by whom.
--   * `dbo.subscription_payments.retained_subscription_id` -- where a payment points once the
--     subscription it paid for has been retained. The delete sets this and sets `subscription_id`
--     to NULL in the same statement, which is what takes the payment row out of the cascade's
--     reach: nothing links it to the row being deleted any more, so it is left exactly as it is,
--     every column intact.
--
-- Nothing deletes from `dbo.retained_subscriptions`, and nothing is allowed to cascade into it:
-- the new foreign key is NO ACTION in both directions, so a retention row cannot be removed while a
-- payment still points at it. That is the one guarantee this table exists to give.
--
-- ------------------------------------------------------------------ what it deliberately does not do
-- It keeps no customer and no card data, because neither table holds any: a payment row has the
-- provider's own order and payment ids, an amount, a currency, a status and some timestamps. The
-- listing's slug and name are copied so the record can be read later without a join to a row that
-- has gone; nothing about the owner is.

IF OBJECT_ID('dbo.retained_subscriptions', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.retained_subscriptions (
        id                      bigint IDENTITY(1,1) NOT NULL
                                    CONSTRAINT retained_subscriptions_pkey PRIMARY KEY,

        -- The `dbo.subscriptions` row this was copied from. Not a foreign key: that row is deleted
        -- moments later by the cascade. Kept so a retained period can be matched to anything else
        -- that recorded the old id -- an audit entry, a provider's dashboard, a support thread.
        original_id             bigint NOT NULL,

        /* The listing it belonged to, by id and by name. Also not a foreign key, and for the same
           reason: a row here outlives the listing. The id stays readable alongside
           `subscription_payments.listing_id`, which is the other place that number survives. */
        listing_id              bigint NOT NULL,
        listing_slug            nvarchar(120) NOT NULL,
        listing_name            nvarchar(300) NOT NULL,

        /* The period itself, column for column out of `dbo.subscriptions`. `plan_slug` has no
           foreign key to `dbo.plans` either: reference data is seeded and re-seeded, and a
           retention row must never be blocked, cascaded or rewritten by a change to a plan. */
        plan_slug               nvarchar(50) NOT NULL,
        status                  varchar(20) NOT NULL,
        starts_at               datetimeoffset(3) NOT NULL,
        expires_at              datetimeoffset(3) NOT NULL,
        subscription_created_at datetimeoffset(3) NOT NULL,

        /* Whether the period was paid for or given, and if given, by whom and why (S0033). Copied
           because this is the half of the record that is *not* in `subscription_payments`: a
           complimentary period has no payment row at all, so without these three columns the only
           trace of a granted year would be the audit entry. `granted_by_admin_id` is a bare number
           here, like `deleted_by_admin_id` below and for the same reason. */
        source                  varchar(20) NOT NULL,
        granted_by_admin_id     bigint NULL,
        grant_reason            nvarchar(1000) NULL,

        -- When it was retained, and which administrator's deletion retained it. `admin_users.id`
        -- without a foreign key, so that removing an administrator can never touch this row; the
        -- audit entry written by the same transaction carries their name.
        retained_at             datetimeoffset(3) NOT NULL
                                    CONSTRAINT retained_subscriptions_retained_default
                                        DEFAULT SYSDATETIMEOFFSET(),
        deleted_by_admin_id     bigint NULL,

        CONSTRAINT retained_subscriptions_status_check
            CHECK (status IN ('pending', 'active', 'expired', 'cancelled')),
        CONSTRAINT retained_subscriptions_source_check CHECK (source IN ('payment', 'complimentary')),
        CONSTRAINT retained_subscriptions_period_check CHECK (expires_at > starts_at)
    );
END;
GO

-- One retention row per subscription: retaining the same period twice would double it in any
-- revenue read. The delete is transactional and the listing is gone afterwards, so a second attempt
-- cannot reach the same subscription -- this is the constraint that says so rather than assuming it.
IF OBJECT_ID('dbo.retained_subscriptions', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes
                   WHERE name = 'retained_subscriptions_original_idx'
                     AND object_id = OBJECT_ID('dbo.retained_subscriptions'))
BEGIN
    CREATE UNIQUE INDEX retained_subscriptions_original_idx
        ON dbo.retained_subscriptions (original_id);
END;
GO

-- "What did this deleted listing pay for?" is the question this table is read with.
IF OBJECT_ID('dbo.retained_subscriptions', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes
                   WHERE name = 'retained_subscriptions_listing_idx'
                     AND object_id = OBJECT_ID('dbo.retained_subscriptions'))
BEGIN
    CREATE INDEX retained_subscriptions_listing_idx
        ON dbo.retained_subscriptions (listing_id)
        INCLUDE (plan_slug, starts_at, expires_at);
END;
GO

IF COL_LENGTH('dbo.subscription_payments', 'retained_subscription_id') IS NULL
BEGIN
    ALTER TABLE dbo.subscription_payments ADD retained_subscription_id bigint NULL;
END;
GO

/* NO ACTION in both directions, which is the default and is spelled out here because it is the
   point: a retention row may not be deleted while a payment points at it, and deleting a payment
   may not touch the retention row. Neither of those happens in the application -- nothing deletes
   from either table -- and this is what would stop it if something tried. */
IF OBJECT_ID('dbo.retained_subscriptions', 'U') IS NOT NULL
   AND COL_LENGTH('dbo.subscription_payments', 'retained_subscription_id') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.foreign_keys
                   WHERE name = 'subscription_payments_retained_fk'
                     AND parent_object_id = OBJECT_ID('dbo.subscription_payments'))
BEGIN
    ALTER TABLE dbo.subscription_payments WITH CHECK
        ADD CONSTRAINT subscription_payments_retained_fk
            FOREIGN KEY (retained_subscription_id)
            REFERENCES dbo.retained_subscriptions (id)
            ON DELETE NO ACTION ON UPDATE NO ACTION;
END;
GO

-- The money of a deleted listing, found the way a report would look for it.
IF COL_LENGTH('dbo.subscription_payments', 'retained_subscription_id') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes
                   WHERE name = 'subscription_payments_retained_idx'
                     AND object_id = OBJECT_ID('dbo.subscription_payments'))
BEGIN
    CREATE INDEX subscription_payments_retained_idx
        ON dbo.subscription_payments (retained_subscription_id)
        WHERE retained_subscription_id IS NOT NULL;
END;
GO
