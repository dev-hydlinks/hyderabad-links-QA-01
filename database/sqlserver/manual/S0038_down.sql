-- Rollback for S0038 (the URL slug registry). **DbUp must never run this** -- see the README here.
--
-- **The rollback window.** It is open for as long as nothing reads this table. That is until the
-- city-first resolver goes live: before the cutover the registry is written to and never read, so
-- dropping it loses only the collision guarantee; after it, dropping it leaves renames unable to
-- move a claim and the next rename silently able to collide. So: roll the API and website back to
-- the pre-cutover build first, then run this.
--
-- Nothing else references dbo.url_slugs -- no foreign key points at it and no view reads it -- and
-- every row in it is derived from dbo.cities, dbo.localities and dbo.categories. Re-applying S0038
-- rebuilds it exactly. That is why this rollback can be a plain DROP rather than a reversal.
--
-- `dbo.slug_history` is deliberately **not** touched. It was created by S0001, it long predates
-- this migration, and its rows are the only record of where a URL has been: deleting them would
-- turn every redirect that is working into a 404.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- Found in sys rather than by name, per decision D57: a name that drifted would make this a no-op
-- that reported success.
IF OBJECT_ID('dbo.url_slugs', 'U') IS NULL
BEGIN
    PRINT 'ok: dbo.url_slugs is not present; nothing to roll back.';
END
ELSE
BEGIN
    DECLARE @rows int = (SELECT COUNT(*) FROM dbo.url_slugs);
    PRINT CONCAT('dropping dbo.url_slugs (', @rows, ' row(s)); every one of them is derived data.');
    DROP TABLE dbo.url_slugs;
    PRINT 'ok: dbo.url_slugs dropped';
END;
GO

/* Then remove the journal row, or DbUp will consider S0038 applied and never re-apply it:

       DELETE FROM dbo.SchemaVersions WHERE ScriptName LIKE '%S0038%';

   And set SchemaContract.MinimumSchemaVersion back to 37 in the build you deploy, or db-verify will
   refuse to call the database ready. */
