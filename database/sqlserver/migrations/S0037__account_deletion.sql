-- An owner may ask for their account to be deleted, and has seven days to change their mind.
--
-- **The state lives on dbo.users, not in a table of its own**, and that is the whole design. Every
-- query that decides whether an owner may do something already ends in `status = 'active'` --
-- GetOwnerPhone, MeEndpoints, the session rotation, each owner endpoint. Adding a status the check
-- constraint permits means all of them refuse a deletion-pending account on the day this ships,
-- server-side, with no new middleware to remember and nothing for a forgotten endpoint to miss.
-- A separate table would have left every one of those queries still answering yes.
--
-- The two timestamps are kept beside it because "when was it asked for" and "when does it happen"
-- are facts about the account, and the deadline must be the server's: a client that could choose
-- its own would choose now.
--
-- approved-destructive: dropping and recreating users_status_check. It removes no data and no
-- column -- the constraint is replaced in the same transaction with one that permits strictly more
-- than before, so no existing row can fail it. The marker is here because the script drops a
-- constraint at all, which is the rule check-migrations.mjs enforces from S0026 onward.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.users', 'U') IS NULL
BEGIN
    THROW 50037, 'dbo.users does not exist. S0002 must be applied before S0037.', 1;
END;
GO

-- ------------------------------------------------------------------ 1. when it was asked for
IF COL_LENGTH('dbo.users', 'deletion_requested_at') IS NULL
BEGIN
    /* NULL for every account that has not asked. Kept rather than derived from the deadline so the
       audit trail reads in the order things happened. */
    ALTER TABLE dbo.users ADD deletion_requested_at datetimeoffset(3) NULL;
END;
GO

IF COL_LENGTH('dbo.users', 'deletion_scheduled_for') IS NULL
BEGIN
    /* The moment the account becomes eligible for finalisation, decided once by the server when the
       request is confirmed. Nothing recalculates it afterwards: a deadline that moved every time it
       was read would be a deadline nobody could rely on, and a client that could supply one would
       supply the past. */
    ALTER TABLE dbo.users ADD deletion_scheduled_for datetimeoffset(3) NULL;
END;
GO

-- ------------------------------------------------------------------ 2. the status it can hold
/* 'deletion_pending' sits between active and deleted. The constraint is found in sys rather than
   named literally for the reason S0035 gives (D57): the live schema was applied by hand and may
   carry a server-generated name, so a hard-coded DROP passes every test here and fails against the
   only database that matters. */
DECLARE @statusCheck sysname;

SELECT @statusCheck = cc.name
FROM sys.check_constraints cc
WHERE cc.parent_object_id = OBJECT_ID('dbo.users')
  AND cc.definition LIKE '%status%'
  AND cc.definition LIKE '%active%'
  AND cc.definition LIKE '%suspended%';

IF @statusCheck IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.users') AND definition LIKE '%deletion_pending%')
BEGIN
    DECLARE @drop nvarchar(max) =
        N'ALTER TABLE dbo.users DROP CONSTRAINT ' + QUOTENAME(@statusCheck) + N';';
    EXEC sys.sp_executesql @drop;

    ALTER TABLE dbo.users WITH CHECK
        ADD CONSTRAINT users_status_check
            CHECK (status IN ('active', 'suspended', 'deletion_pending', 'deleted'));
END;
GO

-- ------------------------------------------------------------------ 3. the two states agree
/* A pending account has a deadline and a deleted one does not need one, but what must never happen
   is a status of 'deletion_pending' with nothing saying when. The finaliser reads the deadline; a
   NULL there would mean an account stuck pending forever, locked out and never removed. */
IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.users') AND name = 'users_deletion_pending_has_deadline')
BEGIN
    ALTER TABLE dbo.users WITH CHECK
        ADD CONSTRAINT users_deletion_pending_has_deadline CHECK (
            status <> 'deletion_pending'
            OR (deletion_requested_at IS NOT NULL AND deletion_scheduled_for IS NOT NULL)
        );
END;
GO

-- ------------------------------------------------------------------ 4. finding the due accounts
/* Filtered, so it indexes only the accounts actually waiting -- a handful at most -- rather than
   every row in the table. This is the finaliser's only read: "whose deadline has passed", run on a
   schedule, and it must stay cheap as the table grows. */
IF NOT EXISTS (SELECT 1 FROM sys.indexes
               WHERE name = 'users_deletion_due_idx' AND object_id = OBJECT_ID('dbo.users'))
BEGIN
    CREATE INDEX users_deletion_due_idx
        ON dbo.users (deletion_scheduled_for)
        WHERE status = 'deletion_pending';
END;
GO

-- ------------------------------------------------------------------ 5. assert, do not assume
DECLARE @ok bit = 1;

IF COL_LENGTH('dbo.users', 'deletion_requested_at') IS NULL
   OR COL_LENGTH('dbo.users', 'deletion_scheduled_for') IS NULL SET @ok = 0;

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.users') AND definition LIKE '%deletion_pending%') SET @ok = 0;

IF NOT EXISTS (SELECT 1 FROM sys.indexes
               WHERE name = 'users_deletion_due_idx' AND object_id = OBJECT_ID('dbo.users')) SET @ok = 0;

IF @ok = 0
BEGIN
    THROW 50037, 'S0037 did not leave dbo.users in the expected shape. It has been rolled back.', 1;
END;
GO
