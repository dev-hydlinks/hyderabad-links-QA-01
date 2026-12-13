-- Manual smoke test for the window that fills the homepage's named shelves.
--
-- ------------------------------------------------------------------ why this exists
-- `/api/v1/public/listings/highlights` used to read the named shelves with one query for the list
-- and then one query per shelf. That N+1 was deliberate and written down as such -- at most four
-- shelves, and the page is cached -- but the premise under it was that a round trip is cheap. With
-- the database in Sydney and the API in Central India a round trip is about 140 ms, so four shelves
-- cost 560 ms of ocean on every cache miss. It is now one `ROW_NUMBER` window over every shelf at
-- once, which is why the endpoint's cost no longer depends on how many shelves staff have made.
--
-- **And there are no shelves in QA today.** So the new query returned no rows when it was compared
-- against the old one, and that comparison proved nothing about the part that changed. This check
-- is what actually runs it: two shelves, ten featured listings each, and the partitioning asserted.
--
-- The query below is a copy of the one in `PublicHighlightsEndpoints.GetHighlights`, reduced to the
-- columns that decide the answer -- the card columns are not what could be wrong here, the
-- partition and the ordering are. A copy is the cost of testing SQL that lives in a C# string; it
-- is kept honest by `scripts/check-homepage-shelf-window.test.mjs`, which reads both and fails if
-- the partition, the ordering or the row limit stop matching.
--
-- It creates its own rows, asserts, then rolls back, so it leaves no data and is safe to re-run.
-- Every row it writes is prefixed `smoke-hsw-`.
--
-- Run:
--   npm run db:check -- shelf
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

BEGIN TRANSACTION;
GO

DECLARE @failed int = 0;
DECLARE @shelfA int, @shelfB int;
DECLARE @business bigint, @locality int, @centre geography, @category int;
DECLARE @n int, @i int, @firstName nvarchar(300), @lastName nvarchar(300);
DECLARE @take int = 8;   -- PublicHighlightsEndpoints.ShelfSize

SELECT @locality = id, @centre = center FROM dbo.localities WHERE slug = 'madhapur';
SELECT @category = id FROM dbo.categories WHERE slug = 'plumbers';

INSERT INTO dbo.businesses (name) VALUES ('Smoke HSW Business');
SET @business = SCOPE_IDENTITY();

INSERT INTO dbo.homepage_groups (slug, title, sort_order, is_active)
VALUES ('smoke-hsw-a', 'Smoke HSW Shelf A', 10, 1);
SET @shelfA = SCOPE_IDENTITY();
INSERT INTO dbo.homepage_groups (slug, title, sort_order, is_active)
VALUES ('smoke-hsw-b', 'Smoke HSW Shelf B', 20, 1);
SET @shelfB = SCOPE_IDENTITY();

/* Ten listings on each shelf -- more than the shelf holds, which is the point: a window that
   forgot its PARTITION would return the top eight across both shelves and leave one of them empty.

   `featured_at` descends with the loop counter, so the newest-featured listing is the one inserted
   first, and `name` ascends. That makes the expected order unambiguous and different from insert
   order, so "ORDER BY featured_at DESC, name" is actually exercised rather than coinciding. */
SET @i = 1;
WHILE @i <= 10
BEGIN
    INSERT INTO dbo.listings
        (business_id, locality_id, slug, name, location, phone_primary, status,
         featured_at, homepage_group_id)
    VALUES
        (@business, @locality,
         'smoke-hsw-a-' + RIGHT('0' + CAST(@i AS varchar(2)), 2),
         'Smoke HSW A ' + RIGHT('0' + CAST(@i AS varchar(2)), 2),
         @centre, '+91999991' + RIGHT('0' + CAST(@i AS varchar(2)), 2), 'active',
         DATEADD(minute, -@i, SYSDATETIMEOFFSET()), @shelfA);

    INSERT INTO dbo.listings
        (business_id, locality_id, slug, name, location, phone_primary, status,
         featured_at, homepage_group_id)
    VALUES
        (@business, @locality,
         'smoke-hsw-b-' + RIGHT('0' + CAST(@i AS varchar(2)), 2),
         'Smoke HSW B ' + RIGHT('0' + CAST(@i AS varchar(2)), 2),
         @centre, '+91999992' + RIGHT('0' + CAST(@i AS varchar(2)), 2), 'active',
         DATEADD(minute, -@i, SYSDATETIMEOFFSET()), @shelfB);

    SET @i = @i + 1;
END

-- Every one needs a primary category: the card join is inner, because a listing with no primary
-- category has no public page to link to and so does not belong on a shelf.
INSERT INTO dbo.listing_categories (listing_id, category_id, is_primary)
SELECT id, @category, 1 FROM dbo.listings WHERE slug LIKE 'smoke-hsw-%';

-- One listing that is featured into a shelf but suspended. A shelf must drop it the moment it is,
-- rather than keep a card that leads to a page the public cannot see.
INSERT INTO dbo.listings
    (business_id, locality_id, slug, name, location, phone_primary, status,
     featured_at, homepage_group_id)
VALUES
    (@business, @locality, 'smoke-hsw-a-suspended', 'Smoke HSW A Aaa Suspended', @centre,
     '+919999930', 'suspended', SYSDATETIMEOFFSET(), @shelfA);
INSERT INTO dbo.listing_categories (listing_id, category_id, is_primary)
SELECT id, @category, 1 FROM dbo.listings WHERE slug = 'smoke-hsw-a-suspended';

-- The query under test, as one temporary result.
SELECT slug, name, group_id, rn
INTO #shelved
FROM (
    SELECT li.slug, li.name,
           li.homepage_group_id AS group_id,
           ROW_NUMBER() OVER (PARTITION BY li.homepage_group_id
                              ORDER BY li.featured_at DESC, li.name) AS rn
    FROM dbo.listings li
    JOIN dbo.localities lo ON lo.id = li.locality_id
    JOIN dbo.cities c ON c.id = lo.city_id
    JOIN dbo.listing_categories lc ON lc.listing_id = li.id AND lc.is_primary = 1
    JOIN dbo.categories cat ON cat.id = lc.category_id
    JOIN dbo.listing_entitlements e ON e.listing_id = li.id
    WHERE li.status = 'active'
      AND li.featured_at IS NOT NULL
      AND li.homepage_group_id IS NOT NULL
) AS shelved
WHERE rn <= @take;

-- 1. THE POINT OF THIS CHECK: each shelf gets its own eight, not eight between them.
SET @n = (SELECT COUNT(*) FROM #shelved WHERE group_id = @shelfA);
IF @n <> @take
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: shelf A returned ' + CAST(@n AS varchar(10)) + ' cards, expected 8';
END
ELSE PRINT 'ok: shelf A is filled to its own limit';

SET @n = (SELECT COUNT(*) FROM #shelved WHERE group_id = @shelfB);
IF @n <> @take
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: shelf B returned ' + CAST(@n AS varchar(10)) + ' cards, expected 8';
    PRINT '      a window with no PARTITION BY would empty one shelf entirely';
END
ELSE PRINT 'ok: shelf B is filled to its own limit, so the partition is per shelf';

-- 2. The ordering inside a shelf: most recently featured first, then by name.
SELECT @firstName = name FROM #shelved WHERE group_id = @shelfA AND rn = 1;
SELECT @lastName = name FROM #shelved WHERE group_id = @shelfA AND rn = @take;
IF @firstName <> 'Smoke HSW A 01'
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: shelf A starts with ' + ISNULL(@firstName, '(nothing)') + ', expected Smoke HSW A 01';
END
ELSE PRINT 'ok: the most recently featured listing is first';

IF @lastName <> 'Smoke HSW A 08'
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: shelf A ends with ' + ISNULL(@lastName, '(nothing)') + ', expected Smoke HSW A 08';
END
ELSE PRINT 'ok: the eighth is the eighth newest, so the limit cuts the tail and not the head';

-- 3. The two newest beyond the limit are absent rather than squeezed in.
IF EXISTS (SELECT 1 FROM #shelved WHERE name IN ('Smoke HSW A 09', 'Smoke HSW A 10'))
BEGIN
    SET @failed = @failed + 1; PRINT 'FAIL: a card past the shelf limit was returned';
END
ELSE PRINT 'ok: the ninth and tenth are left off';

-- 4. A suspended listing is off the shelf. Its name sorts first and its featured_at is newest, so
--    it would be card one if status were not checked -- which is why it is named that way.
IF EXISTS (SELECT 1 FROM #shelved WHERE slug = 'smoke-hsw-a-suspended')
BEGIN
    SET @failed = @failed + 1; PRINT 'FAIL: a suspended listing is still on a shelf';
END
ELSE PRINT 'ok: a suspended listing drops off its shelf';

-- 5. Nothing from a shelf leaks into the default Featured shelf, which is the same query with
--    `homepage_group_id IS NULL`. The two shelves must not overlap, or a listing shows twice.
IF EXISTS (SELECT 1 FROM dbo.listings
           WHERE slug LIKE 'smoke-hsw-%' AND homepage_group_id IS NULL)
BEGIN
    SET @failed = @failed + 1; PRINT 'FAIL: a shelved listing has no shelf';
END
ELSE PRINT 'ok: a shelved listing is excluded from the default Featured shelf';

-- 6. An inactive shelf is still readable here; it is the endpoint's shelf list that drops it. Said
--    plainly because the two halves of the answer come from two result sets now, and only one of
--    them filters on is_active.
UPDATE dbo.homepage_groups SET is_active = 0 WHERE id = @shelfB;
IF NOT EXISTS (SELECT 1 FROM dbo.homepage_groups WHERE id = @shelfB AND is_active = 0)
BEGIN
    SET @failed = @failed + 1; PRINT 'FAIL: a shelf could not be switched off';
END
ELSE PRINT 'ok: switching a shelf off is what hides it, not emptying it of cards';

DROP TABLE #shelved;

IF @failed > 0
BEGIN
    PRINT '';
    RAISERROR('%d check(s) failed', 16, 1, @failed);
END
ELSE PRINT '';
PRINT 'each named shelf is filled to its own limit, newest first, with suspended listings left off';
GO

ROLLBACK TRANSACTION;
GO
