-- Manual smoke test for a category's uploaded icon (S0047).
--
-- The columns are small and the constraints are the whole subject, so that is what this asserts:
-- the two columns travel together, the 100 KB limit holds in the database as well as in the code,
-- and a key may only name an object under `categories/`.
--
-- Why the database holds those rules at all, when the API already refuses a bad upload: the API is
-- one caller. A repair script, a later endpoint, or somebody fixing a row by hand is another, and
-- `icon_storage_key` without `icon_byte_size` is the specific mistake that cannot be recovered
-- from -- the ledger would have no number to give back when the icon is replaced, so the storage
-- account drifts upward until the cap refuses a real upload.
--
-- It writes to one existing category, asserts, then rolls back, so it leaves no data and is safe to
-- re-run. Nothing it writes reaches the bucket: these are rows about objects, not objects.
--
-- Run:
--   npm run db:check -- category_icon
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

BEGIN TRANSACTION;
GO

DECLARE @failed int = 0;
DECLARE @category int;

SELECT TOP (1) @category = id FROM dbo.categories WHERE level = 1 ORDER BY id;

IF @category IS NULL
BEGIN
    SET @failed = @failed + 1; PRINT 'FAIL: no top-level category to test against';
END
ELSE PRINT 'ok: testing against a real category';

-- ---------------------------------------------------------------- the columns
-- 1. Both exist, both nullable. Nullable is the ordinary state: almost every category will never
--    have an uploaded icon, because the automatic default is the point.
IF COL_LENGTH('dbo.categories', 'icon_storage_key') IS NULL
   OR COL_LENGTH('dbo.categories', 'icon_byte_size') IS NULL
BEGIN
    SET @failed = @failed + 1; PRINT 'FAIL: the icon image columns are missing; S0047 is not applied';
END
ELSE IF EXISTS (SELECT 1 FROM sys.columns
                WHERE object_id = OBJECT_ID('dbo.categories')
                  AND name IN ('icon_storage_key', 'icon_byte_size')
                  AND is_nullable = 0)
BEGIN
    SET @failed = @failed + 1; PRINT 'FAIL: an icon image column is NOT NULL';
END
ELSE PRINT 'ok: icon_storage_key and icon_byte_size are both nullable';

-- 2. The key is wide enough for the keys the API generates. `categories/<id>/icon/<22 chars>.png`
--    is about forty characters; 400 is what `listing_media.storage_key` uses, and matching it means
--    a key can be moved between the two without being truncated.
IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID('dbo.categories') AND name = 'icon_storage_key'
             AND max_length <> 800)
BEGIN
    SET @failed = @failed + 1; PRINT 'FAIL: categories.icon_storage_key is not NVARCHAR(400)';
END
ELSE PRINT 'ok: categories.icon_storage_key is NVARCHAR(400)';

-- ---------------------------------------------------------------- a real icon
-- 3. A plausible row is accepted. Asserted before the refusals, so a CHECK that refuses everything
--    cannot pass this file by being strict.
BEGIN TRY
    UPDATE dbo.categories
    SET icon_storage_key = 'categories/' + CAST(@category AS varchar(12)) + '/icon/smokehcimage01.png',
        icon_byte_size = 4096
    WHERE id = @category;
    PRINT 'ok: a category may point at an icon object';
END TRY BEGIN CATCH
    SET @failed = @failed + 1; PRINT 'FAIL: a valid icon image row was refused';
END CATCH;

-- 4. Exactly 100 KB is allowed. The limit is inclusive on both sides of the application, and a
--    database that disagreed by one byte would refuse a file the API had just accepted -- after the
--    object was already in the bucket.
BEGIN TRY
    UPDATE dbo.categories SET icon_byte_size = 102400 WHERE id = @category;
    PRINT 'ok: an icon of exactly 102,400 bytes is allowed';
END TRY BEGIN CATCH
    SET @failed = @failed + 1; PRINT 'FAIL: 102,400 bytes was refused; the CHECK is off by one';
END CATCH;

-- 5. And it can be taken off again, which is what "use the automatic icon" does.
BEGIN TRY
    UPDATE dbo.categories SET icon_storage_key = NULL, icon_byte_size = NULL WHERE id = @category;
    PRINT 'ok: an uploaded icon can be removed';
END TRY BEGIN CATCH
    SET @failed = @failed + 1; PRINT 'FAIL: clearing an uploaded icon was refused';
END CATCH;

-- ---------------------------------------------------------------- what must be refused
-- 6. One byte over the limit. This is the assertion the whole 100 KB rule rests on in the database.
BEGIN TRY
    UPDATE dbo.categories
    SET icon_storage_key = 'categories/x/icon/smokehcimage02.png', icon_byte_size = 102401
    WHERE id = @category;
    SET @failed = @failed + 1; PRINT 'FAIL: an icon over 100 KB was stored';
END TRY BEGIN CATCH
    PRINT 'ok: an icon over 100 KB is refused';
END CATCH;

-- 7. A key with no size. The ledger would have nothing to give back.
BEGIN TRY
    UPDATE dbo.categories
    SET icon_storage_key = 'categories/x/icon/smokehcimage03.png', icon_byte_size = NULL
    WHERE id = @category;
    SET @failed = @failed + 1; PRINT 'FAIL: an icon key with no byte size was stored';
END TRY BEGIN CATCH
    PRINT 'ok: an icon key without its byte size is refused';
END CATCH;

-- 8. A size with no key. Bytes charged for an object that does not exist.
BEGIN TRY
    UPDATE dbo.categories SET icon_storage_key = NULL, icon_byte_size = 4096 WHERE id = @category;
    SET @failed = @failed + 1; PRINT 'FAIL: a byte size with no icon key was stored';
END TRY BEGIN CATCH
    PRINT 'ok: a byte size without an icon key is refused';
END CATCH;

-- 9. Zero bytes. An empty object is not an icon, and the API refuses an empty file too.
BEGIN TRY
    UPDATE dbo.categories
    SET icon_storage_key = 'categories/x/icon/smokehcimage04.png', icon_byte_size = 0
    WHERE id = @category;
    SET @failed = @failed + 1; PRINT 'FAIL: an icon of zero bytes was stored';
END TRY BEGIN CATCH
    PRINT 'ok: an icon of zero bytes is refused';
END CATCH;

-- 10. A key pointing into the listings tree. `media-reconcile` matches objects to rows by key, and
--     a category claiming a listing's photo would make that photo look referenced twice -- and
--     deleting the category's icon would delete the listing's photo out of the bucket.
BEGIN TRY
    UPDATE dbo.categories
    SET icon_storage_key = 'listings/41/photo/smokehcimage05.png', icon_byte_size = 4096
    WHERE id = @category;
    SET @failed = @failed + 1; PRINT 'FAIL: a category pointed at an object in the listings tree';
END TRY BEGIN CATCH
    PRINT 'ok: an icon key outside categories/ is refused';
END CATCH;

-- ---------------------------------------------------------------- the ledger's own rule
-- 11. The reservation kind the icon upload uses must be one the ledger's CHECK allows. If it is
--     not, every icon upload fails at the reservation with a constraint violation -- and it fails
--     there, before the bytes are stored, which is the safe direction but is still a feature that
--     does not work.
BEGIN TRY
    INSERT INTO dbo.media_storage_reservations
        (storage_key, byte_size, kind, listing_id, user_id, state, expires_at)
    VALUES ('categories/9/icon/smokehcimage06.png', 4096, 'logo', NULL, NULL, 'pending',
            DATEADD(minute, 10, SYSDATETIMEOFFSET()));
    PRINT 'ok: an icon reservation with no listing is accepted by the ledger';
END TRY BEGIN CATCH
    SET @failed = @failed + 1;
    PRINT 'FAIL: the ledger refused an icon reservation (kind or null listing_id)';
END CATCH;

-- 12. And the automatic defaults are not a database concern, but the backfilled names are: a
--     category that S0042 gave a name must still have it, because the websites read `icon_key`
--     ahead of the slug default and a cleared one changes a live page.
IF EXISTS (SELECT 1 FROM dbo.categories
           WHERE slug IN ('home-services', 'restaurants-and-food', 'healthcare')
             AND icon_key IS NULL)
BEGIN
    SET @failed = @failed + 1; PRINT 'FAIL: a category S0042 backfilled has lost its icon_key';
END
ELSE PRINT 'ok: the backfilled icon names are still there';

IF @failed > 0
BEGIN
    PRINT '';
    RAISERROR('%d check(s) failed', 16, 1, @failed);
END
ELSE PRINT '';
PRINT 'an uploaded icon is at most 100 KB, always carries its size, and can only name an object of its own';
GO

ROLLBACK TRANSACTION;
GO
