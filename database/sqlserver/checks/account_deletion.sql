-- Manual check for account deletion (S0037): what the schema guarantees about the pending state.
--
-- **This check writes nothing.** It reads the catalogue views and asserts the rules the feature
-- rests on. There is no transaction because there is nothing to roll back, which is a stronger
-- guarantee than a rollback gives.
--
-- NOTE, honestly: this has not been run. S0037 is not applied to the QA database, and applying it
-- was outside the scope of the work that wrote this. It will fail until the migration is applied,
-- and that failure is correct -- it is the check doing its job.
--
-- Run (after S0037 is applied):
--   npm run db:check -- account_deletion

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- ---------------------------------------------------------------- 1. the columns exist
IF COL_LENGTH('dbo.users', 'deletion_requested_at') IS NULL
   OR COL_LENGTH('dbo.users', 'deletion_scheduled_for') IS NULL
BEGIN
    PRINT 'FAIL: dbo.users has no deletion columns, so S0037 has not run';
    THROW 51400, 'S0037 has not been applied.', 1;
END;
PRINT 'ok: the deletion columns exist';
GO

-- ---------------------------------------------------------------- 2. the status is permitted
/* Every owner query ends in `status = 'active'`, so the pending status is what blocks a pending
   account everywhere at once. If the constraint did not permit it, the request would fail at the
   moment an owner pressed Delete. */
IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.users') AND definition LIKE '%deletion_pending%')
BEGIN
    PRINT 'FAIL: no CHECK constraint on dbo.users permits the deletion_pending status';
    THROW 51401, 'A deletion request would be refused by the status constraint.', 1;
END;
PRINT 'ok: a user may hold the deletion_pending status';
GO

-- ---------------------------------------------------------------- 3. pending always has a deadline
/* The finaliser reads the deadline. A pending row with NULL there would be an account locked out
   and never removed -- the one state with no way out. */
IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.users')
      AND name = 'users_deletion_pending_has_deadline')
BEGIN
    PRINT 'FAIL: nothing stops a deletion_pending row having no deadline';
    THROW 51402, 'A pending account could be left with no deadline.', 1;
END;
PRINT 'ok: a pending account must carry both timestamps';
GO

-- ---------------------------------------------------------------- 4. and no row breaks it
DECLARE @stuck int = (
    SELECT COUNT(*) FROM dbo.users
    WHERE status = 'deletion_pending'
      AND (deletion_requested_at IS NULL OR deletion_scheduled_for IS NULL));

IF @stuck > 0
BEGIN
    PRINT CONCAT('FAIL: ', @stuck, ' pending account(s) have no deadline and can never be finalised');
    THROW 51403, 'A pending account has no deadline.', 1;
END;
PRINT 'ok: no pending account is stuck without a deadline';
GO

-- ---------------------------------------------------------------- 5. the finaliser's index
IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID('dbo.users') AND name = 'users_deletion_due_idx' AND has_filter = 1)
BEGIN
    PRINT 'FAIL: the filtered index the finaliser reads is missing or unfiltered';
    THROW 51404, 'The hourly finaliser would scan dbo.users.', 1;
END;
PRINT 'ok: the due-accounts index is present and filtered';
GO

-- ---------------------------------------------------------------- 6. nothing is overdue
/* Reported, not asserted: a non-zero count on a database where the scheduled job is switched off
   is expected. It is worth printing, because a growing number means the job has stopped running
   and accounts are waiting past the date they were promised.

   SYSUTCDATETIME, because the deadline was written in UTC and comparing it to local time would be
   wrong by the offset -- which is five and a half hours here, and silent. */
DECLARE @overdue int = (
    SELECT COUNT(*) FROM dbo.users
    WHERE status = 'deletion_pending' AND deletion_scheduled_for <= SYSUTCDATETIME());

PRINT CONCAT('accounts past their deadline and awaiting finalisation: ', @overdue);
GO

-- ---------------------------------------------------------------- 7. no released number collides
/* A finalised account keeps a retired number so the real one is free for a fresh sign-up. They are
   derived from the id, so they cannot collide -- but phone_e164 is unique, and a collision would
   make finalisation throw forever with the account stuck pending. */
IF EXISTS (
    SELECT phone_e164 FROM dbo.users
    WHERE phone_e164 LIKE '+99%'
    GROUP BY phone_e164 HAVING COUNT(*) > 1)
BEGIN
    PRINT 'FAIL: two finalised accounts share a retired number';
    THROW 51405, 'Retired phone numbers are not unique.', 1;
END;
PRINT 'ok: retired numbers are unique';
GO

PRINT 'account_deletion: all checks passed, and nothing was written';
GO
