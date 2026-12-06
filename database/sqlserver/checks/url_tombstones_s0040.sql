-- dbo.url_tombstones (S0040): where a public address goes once the thing it named has been deleted.
-- The transactional part inserts, asserts and rolls back, so it leaves no data and is safe to
-- re-run.
--
-- Why these assertions and not others. The resolver reads this table with one primary-key seek and
-- redirects to whatever it finds, for ever, on a path that would otherwise be 404. So the shape of
-- a row is the whole safety story: a target that is not a site-relative path is an open redirect to
-- another host, and a row pointing at itself is an infinite loop. Both are refused by CHECK
-- constraints rather than by the C# that writes them, because `UrlTombstones.RecordListingDeletionAsync`
-- is not the only thing that will ever insert here -- a locality merge or a category retirement is
-- the obvious next writer -- and a rule enforced in one caller is a rule the second caller skips.
--
-- Also asserted: the key is the path. `MERGE` in UrlTombstones relies on that to replace a row
-- rather than accumulate duplicates when a listing is restored and deleted again.
--
-- Every row this creates is prefixed `/tombchk-`, so the check does not depend on the database
-- being pristine and cannot collide with another check's rows.
--
-- Run:
--   npm run db:check -- url_tombstones

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- S0040 may not be applied yet; this check is then a skip rather than a failure. Said out loud,
-- because a check that silently passes against a missing table is worse than no check at all.
IF OBJECT_ID('dbo.url_tombstones', 'U') IS NULL
BEGIN
    PRINT 'SKIP: dbo.url_tombstones does not exist. Apply S0040 first (npm run db:migrate).';
END
ELSE
BEGIN

DECLARE @failed int = 0;
DECLARE @path nvarchar(400) = '/tombchk-hyderabad/tombchk-area/tombchk-cat/tombchk-business';
DECLARE @target nvarchar(400) = '/tombchk-hyderabad/tombchk-area/tombchk-cat';

BEGIN TRANSACTION;

-- 1. A retired address can be recorded, and `reason` is the only value the API writes today.
BEGIN TRY
    INSERT INTO dbo.url_tombstones (path, target, reason)
    VALUES (@path, @target, 'listing_deleted');
    PRINT 'ok: a deleted listing''s address can be recorded';
END TRY
BEGIN CATCH
    SET @failed = @failed + 1;
    PRINT 'FAIL: recording a tombstone was refused: ' + ERROR_MESSAGE();
END CATCH

-- 2. created_at defaults, so no caller has to remember it.
IF NOT EXISTS (
    SELECT 1 FROM dbo.url_tombstones
    WHERE path = @path AND created_at IS NOT NULL)
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: created_at was not defaulted';
END
ELSE PRINT 'ok: created_at defaults to now';

/* 3. The path is the key. The resolver asks "where does this address go?" and there can only be
      one answer; two rows for one path would make the redirect depend on which the engine read
      first. It is also what lets the API's MERGE replace rather than accumulate. */
BEGIN TRY
    INSERT INTO dbo.url_tombstones (path, target, reason)
    VALUES (@path, '/tombchk-somewhere-else', 'listing_deleted');
    SET @failed = @failed + 1;
    PRINT 'FAIL: the same path was recorded twice';
END TRY
BEGIN CATCH
    PRINT 'ok: one address has one destination';
END CATCH

/* 4. A target must be site-relative. This is the one that matters most: the resolver turns this
      column straight into a 308, so a row holding `https://elsewhere.example` would make this
      directory redirect its visitors off the site, permanently, from a table nobody looks at. */
BEGIN TRY
    INSERT INTO dbo.url_tombstones (path, target, reason)
    VALUES ('/tombchk-offsite', 'https://elsewhere.example/x', 'listing_deleted');
    SET @failed = @failed + 1;
    PRINT 'FAIL: an absolute URL was accepted as a redirect target';
END TRY
BEGIN CATCH
    PRINT 'ok: a target must be a path on this site';
END CATCH

-- 5. And so must the path, for the same reason read backwards: a row whose key is not a path can
--    never be found, so it is a row that does nothing and hides the fact.
BEGIN TRY
    INSERT INTO dbo.url_tombstones (path, target, reason)
    VALUES ('tombchk-no-leading-slash', @target, 'listing_deleted');
    SET @failed = @failed + 1;
    PRINT 'FAIL: a path without a leading slash was accepted';
END TRY
BEGIN CATCH
    PRINT 'ok: a path must start with a slash';
END CATCH

-- 6. A row pointing at itself is an infinite redirect. The resolver would never read one -- it only
--    asks about paths that are already 404 -- so this is refused rather than merely unreachable.
BEGIN TRY
    INSERT INTO dbo.url_tombstones (path, target, reason)
    VALUES ('/tombchk-loop', '/tombchk-loop', 'listing_deleted');
    SET @failed = @failed + 1;
    PRINT 'FAIL: a self-referential redirect was accepted';
END TRY
BEGIN CATCH
    PRINT 'ok: an address cannot redirect to itself';
END CATCH

-- 7. An unknown reason is refused, so the column stays a usable filter in a report rather than
--    becoming free text.
BEGIN TRY
    INSERT INTO dbo.url_tombstones (path, target, reason)
    VALUES ('/tombchk-reason', @target, 'because-i-said-so');
    SET @failed = @failed + 1;
    PRINT 'FAIL: an unrecognised reason was accepted';
END TRY
BEGIN CATCH
    PRINT 'ok: reason is constrained to the values the code writes';
END CATCH

/* 8. The lookup the resolver actually does: one seek on the key, returning the target. Asserted as
      a query rather than as an index definition, because what the resolver needs is the answer --
      and the primary key is what makes it a seek. */
IF NOT EXISTS (
    SELECT 1 FROM dbo.url_tombstones WHERE path = @path AND target = @target)
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the recorded address does not resolve to its target';
END
ELSE PRINT 'ok: a retired address resolves to its destination in one seek';

IF NOT EXISTS (
    SELECT 1
    FROM sys.key_constraints kc
    JOIN sys.index_columns ic ON ic.object_id = kc.parent_object_id AND ic.index_id = kc.unique_index_id
    JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
    WHERE kc.parent_object_id = OBJECT_ID('dbo.url_tombstones')
      AND kc.type = 'PK' AND ic.key_ordinal = 1 AND c.name = 'path')
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the primary key is not on path, so the resolver''s lookup is not a seek';
END
ELSE PRINT 'ok: the primary key is the path';

ROLLBACK TRANSACTION;

IF @failed > 0
BEGIN
    DECLARE @message nvarchar(200) = CAST(@failed AS nvarchar(10)) + ' url_tombstones check(s) failed.';
    THROW 51040, @message, 1;
END
PRINT 'url_tombstones: all checks passed.';

END;
GO
