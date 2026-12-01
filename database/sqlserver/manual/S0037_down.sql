-- Rollback for S0037 (account deletion). **DbUp must never run this** -- see the README here.
--
-- Read this before running it. The script is safe only while no account is mid-request; it refuses
-- otherwise rather than guessing, because the alternatives are both wrong. Dropping the columns
-- under a pending account loses the deadline somebody is relying on, and silently setting those
-- accounts back to 'active' restores access that a verified request asked to remove.
--
-- So: finalise or revoke the outstanding requests first, by the application, then run this.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

DECLARE @pending int = (SELECT COUNT(*) FROM dbo.users WHERE status = 'deletion_pending');

IF @pending > 0
BEGIN
    PRINT CONCAT('REFUSED: ', @pending, ' account(s) are deletion_pending. Resolve them first.');
    THROW 51370, 'Accounts are mid-deletion; S0037 cannot be rolled back safely.', 1;
END;
PRINT 'ok: no account is deletion_pending';
GO

-- 1. the index
IF EXISTS (SELECT 1 FROM sys.indexes
           WHERE name = 'users_deletion_due_idx' AND object_id = OBJECT_ID('dbo.users'))
BEGIN
    DROP INDEX users_deletion_due_idx ON dbo.users;
END;
GO

-- 2. the agreement constraint
IF EXISTS (SELECT 1 FROM sys.check_constraints
           WHERE parent_object_id = OBJECT_ID('dbo.users')
             AND name = 'users_deletion_pending_has_deadline')
BEGIN
    ALTER TABLE dbo.users DROP CONSTRAINT users_deletion_pending_has_deadline;
END;
GO

-- 3. the status constraint, back to the three it allowed before
DECLARE @statusCheck sysname;

SELECT @statusCheck = cc.name
FROM sys.check_constraints cc
WHERE cc.parent_object_id = OBJECT_ID('dbo.users')
  AND cc.definition LIKE '%deletion_pending%';

IF @statusCheck IS NOT NULL
BEGIN
    DECLARE @drop nvarchar(max) =
        N'ALTER TABLE dbo.users DROP CONSTRAINT ' + QUOTENAME(@statusCheck) + N';';
    EXEC sys.sp_executesql @drop;

    ALTER TABLE dbo.users WITH CHECK
        ADD CONSTRAINT users_status_check CHECK (status IN ('active', 'suspended', 'deleted'));
END;
GO

-- 4. the columns
IF COL_LENGTH('dbo.users', 'deletion_scheduled_for') IS NOT NULL
    ALTER TABLE dbo.users DROP COLUMN deletion_scheduled_for;
GO

IF COL_LENGTH('dbo.users', 'deletion_requested_at') IS NOT NULL
    ALTER TABLE dbo.users DROP COLUMN deletion_requested_at;
GO

PRINT 'S0037 rolled back.';
GO
