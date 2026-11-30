-- The payment provider is PayU, and the column default says so.
--
-- `dbo.subscription_payments.provider` was created by S0009 with a default naming the gateway this
-- project used then. The gateway was replaced; the default was left behind, pointing at a provider
-- no longer in the codebase.
--
-- **This changes a default and nothing else.** Existing rows are untouched: a historical payment
-- records the provider it was actually taken through, and rewriting that would be falsifying a
-- financial record. The API has always written `provider` explicitly on every insert
-- (Subscriptions.CreateAttemptAsync), so no row has ever depended on this default and no behaviour
-- changes with it -- which is also why this migration is safe to apply at any time, with the
-- application running.
--
-- The constraint is found in sys rather than named literally, because the live schema was applied by
-- hand and carries server-generated constraint names: a hard-coded
-- `DROP CONSTRAINT subscription_payments_provider_default` passes every test here and fails against
-- the only database that matters. That is decision D57, and check-migrations.mjs enforces it from
-- S0026 onward.
--
-- **There is deliberately no rollback script for this one**, and it is the only migration here
-- without one. A rollback would have to restore the previous default, whose value was the name of
-- the gateway this project has removed -- so the down script would be the one place that put it
-- back. Nothing depends on the default (the API always writes the column), so there is nothing to
-- restore but a string nobody wants. Going forward is the only direction that makes sense here.
--
-- approved-destructive: dropping and recreating a column DEFAULT, approved for the PayU migration.
-- It removes no data and no column; the DROP is of the default constraint only, and the new default
-- is added in the same transaction.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.subscription_payments', 'U') IS NULL
BEGIN
    THROW 50035, 'dbo.subscription_payments does not exist. S0009 must be applied before S0035.', 1;
END
GO

DECLARE @constraint sysname;

SELECT @constraint = dc.name
FROM sys.default_constraints dc
JOIN sys.columns c
  ON c.object_id = dc.parent_object_id
 AND c.column_id = dc.parent_column_id
WHERE dc.parent_object_id = OBJECT_ID('dbo.subscription_payments')
  AND c.name = 'provider';

IF @constraint IS NOT NULL
BEGIN
    /* QUOTENAME, because a server-generated name such as DF__subscript__provi__1A2B3C4D is an
       identifier this script did not choose and must not interpolate raw. */
    DECLARE @drop nvarchar(max) =
        N'ALTER TABLE dbo.subscription_payments DROP CONSTRAINT ' + QUOTENAME(@constraint) + N';';
    EXEC sys.sp_executesql @drop;
END
GO

ALTER TABLE dbo.subscription_payments
    ADD CONSTRAINT subscription_payments_provider_default DEFAULT 'payu' FOR provider;
GO

-- The default is now PayU, and it is asserted rather than assumed: a migration that silently did
-- nothing would leave the old provider in place with no sign of it.
DECLARE @definition nvarchar(max);

SELECT @definition = dc.definition
FROM sys.default_constraints dc
JOIN sys.columns c
  ON c.object_id = dc.parent_object_id
 AND c.column_id = dc.parent_column_id
WHERE dc.parent_object_id = OBJECT_ID('dbo.subscription_payments')
  AND c.name = 'provider';

IF @definition IS NULL OR @definition NOT LIKE '%payu%'
BEGIN
    THROW 50035, 'The provider default was not set to payu. S0035 has been rolled back.', 1;
END
GO
