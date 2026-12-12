-- S0042: the icon a category wears, chosen by staff rather than compiled into the website.
--
-- ------------------------------------------------------------------ what this adds
--   * `categories.icon_key`, nullable, NVARCHAR(64). The *name* of an icon -- `graduation-cap`,
--     `utensils` -- not a file, a URL or an upload. Nothing is stored in media storage, which is
--     the point: QA has no bucket configured and answers 503, so an icon feature built on uploads
--     could not be used or tested here at all.
--   * A CHECK on its shape, not its value: lowercase letters, digits and hyphens, 1 to 64
--     characters. The list of icons that actually exist lives in
--     `backend/BusinessDirectory.Api/Listings/CategoryIcons.cs`, which refuses an unknown key on
--     the way in. That split is deliberate -- a CHECK naming the forty keys would have to be
--     altered to add an icon, and altering a CHECK on a shared table to ship a drawing is the kind
--     of migration that eventually gets skipped.
--   * The seventeen icons the public homepage already drew, copied in by slug, so the page looks
--     exactly the same the moment this runs and staff start from what is there rather than from
--     nothing.
--
-- ------------------------------------------------------------------ why a column and not a table
-- A category has one icon. A `category_icons` table would hold one row per category with a unique
-- index on `category_id` -- a column with extra steps -- and every read of the homepage would join
-- for it.
--
-- ------------------------------------------------------------------ what happens to NULL
-- NULL is the ordinary state and always will be: a subcategory is not expected to carry an icon.
-- Both sites fall back the way the website already did -- the slug's historic icon, then the
-- category's first letter -- so a NULL is a normal page, not a hole. `DEFAULT_ICON_BY_SLUG` in
-- `packages/category-icons` holds that same slug map, which is why the backfill below and that
-- file agree: they were written from each other.
--
-- ------------------------------------------------------------------ the reference seed
-- `R002_categories.sql` re-runs on every migrate and is insert-only (`WHERE NOT EXISTS` on the
-- slug), so it cannot overwrite a chosen icon. Nothing was added to it here: a seed that set
-- `icon_key` would undo staff's choices on the next deployment, which is precisely the failure
-- R004 was corrected for in S0041.
--
-- ------------------------------------------------------------------ rows
-- The only DML is the backfill, and it is bounded: seventeen slugs, `WHERE icon_key IS NULL`, so
-- re-running it changes nothing and no other column is written. Row counts are fingerprinted
-- before and compared after.

SET XACT_ABORT, NOCOUNT ON;
GO

-- 1. Before: what must not change.
--
-- The baseline lives in a temp table because a variable does not survive a GO, and the column has
-- to be added in a batch of its own before anything can reference it. It is never dropped: a
-- `#table` belongs to the connection and goes when DbUp closes it, and a `DROP TABLE` -- even of
-- this -- would make `check-migrations.mjs` classify an additive script as destructive, which is
-- the marker CI reads to decide whether a pending migration may be applied unattended. Guarded on
-- OBJECT_ID so a second run on the same connection keeps the first run's baseline rather than
-- failing on the SELECT INTO.
IF OBJECT_ID('tempdb..#s0042_before') IS NULL
BEGIN
    SELECT
        COUNT_BIG(*) AS category_count,
        CHECKSUM_AGG(CHECKSUM(id, slug, name, level, sort_order, is_active, is_popular)) AS fingerprint
    INTO #s0042_before
    FROM dbo.categories;
END
GO

-- 2. The column.
IF COL_LENGTH('dbo.categories', 'icon_key') IS NULL
BEGIN
    ALTER TABLE dbo.categories ADD icon_key NVARCHAR(64) NULL;
END
GO

-- 3. Its shape. Named `categories_icon_key_check` so a later migration can find it by name as well
--    as by definition; dropped only ever through QUOTENAME (D57), which nothing here needs to do.
IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.categories')
      AND name = 'categories_icon_key_check')
BEGIN
    ALTER TABLE dbo.categories WITH CHECK
        ADD CONSTRAINT categories_icon_key_check
        CHECK (icon_key IS NULL OR (LEN(icon_key) BETWEEN 1 AND 64
                                    AND icon_key NOT LIKE '%[^a-z0-9-]%' COLLATE Latin1_General_BIN2));
END
GO

-- 4. The icons the homepage already drew. `WHERE icon_key IS NULL` so this is a backfill and never
--    a reset: a staff choice made before a re-run survives it.
UPDATE c
   SET icon_key = v.icon_key
  FROM dbo.categories c
  JOIN (VALUES
        ('home-services',             'wrench'),
        ('restaurants-and-food',      'utensils'),
        ('healthcare',                'circle-plus'),
        ('beauty-and-salons',         'scissors'),
        ('education-and-training',    'graduation-cap'),
        ('automotive',                'car'),
        ('real-estate',               'home'),
        ('construction-and-interiors','ruler'),
        ('events-and-weddings',       'rings'),
        ('shopping',                  'shopping-bag'),
        ('professional-services',     'briefcase'),
        ('it-and-digital',            'laptop'),
        ('travel-and-hotels',         'send'),
        ('pets',                      'paw-print'),
        ('business-services',         'clipboard'),
        ('fitness-and-sports',        'dumbbell'),
        ('movers-and-transport',      'truck')
       ) AS v(slug, icon_key) ON v.slug = c.slug
 WHERE c.icon_key IS NULL;
GO

-- 5a. Postcondition: the column is there, nullable, and wide enough for every key in the registry.
IF COL_LENGTH('dbo.categories', 'icon_key') IS NULL
BEGIN
    THROW 50420, 'S0042: categories.icon_key is missing.', 1;
END
GO

IF EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID('dbo.categories') AND name = 'icon_key'
      AND (is_nullable = 0 OR max_length <> 128))
BEGIN
    THROW 50421, 'S0042: categories.icon_key must be a nullable NVARCHAR(64).', 1;
END
GO

-- 5b. The CHECK is in force, and it really does refuse a bad key rather than merely exist.
IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.categories')
      AND name = 'categories_icon_key_check'
      AND is_disabled = 0 AND is_not_trusted = 0)
BEGIN
    THROW 50422, 'S0042: categories_icon_key_check is missing, disabled or untrusted.', 1;
END
GO

IF EXISTS (SELECT 1 FROM dbo.categories
           WHERE icon_key IS NOT NULL
             AND (LEN(icon_key) > 64 OR icon_key LIKE '%[^a-z0-9-]%' COLLATE Latin1_General_BIN2))
BEGIN
    THROW 50423, 'S0042: a category holds an icon key the CHECK should have refused.', 1;
END
GO

-- 5c. Every category that had a drawn icon still has one, under its new name. Seventeen slugs were
--     listed; however many of them this database holds, none of them may be left without a key.
IF EXISTS (
    SELECT 1 FROM dbo.categories
    WHERE slug IN ('home-services','restaurants-and-food','healthcare','beauty-and-salons',
                   'education-and-training','automotive','real-estate','construction-and-interiors',
                   'events-and-weddings','shopping','professional-services','it-and-digital',
                   'travel-and-hotels','pets','business-services','fitness-and-sports',
                   'movers-and-transport')
      AND icon_key IS NULL)
BEGIN
    THROW 50424, 'S0042: a category that had a drawn icon was left without an icon_key.', 1;
END
GO

-- 5d. Nothing else moved: no row added, removed, renamed, reordered, retired or promoted.
IF (SELECT category_count FROM #s0042_before) <> (SELECT COUNT_BIG(*) FROM dbo.categories)
BEGIN
    THROW 50425, 'S0042: the category row count changed. This script adds a column, nothing else.', 1;
END
GO

IF (SELECT fingerprint FROM #s0042_before)
   <> (SELECT CHECKSUM_AGG(CHECKSUM(id, slug, name, level, sort_order, is_active, is_popular))
       FROM dbo.categories)
BEGIN
    THROW 50426, 'S0042: a category row changed. Only icon_key may be written by this script.', 1;
END
GO

PRINT 'S0042: categories.icon_key is in place and the seventeen drawn icons are named.';
GO
