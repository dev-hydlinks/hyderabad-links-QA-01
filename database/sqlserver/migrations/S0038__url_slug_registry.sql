-- The slug registry: which word occupies which position in a public URL, and who owns it.
--
-- **Why this table exists.** City-first URLs (decision D61) merge namespaces that used to be
-- separate. At depth 1 a city slug now sits beside the twenty-three words the website already
-- answers on from a file of its own -- /blog, /search, /areas, /pricing. At depth 2 a locality sits
-- beside every segment, category and subcategory: 103 slugs and 158 slugs in one namespace, where
-- before a locality lived under /areas/ and could not collide with anything at all.
--
-- Until now `cities.slug` and `categories.slug` were each unique only in isolation, and the only
-- reserved word guarded anywhere in the code was `areas`. A category slugged `blog` or `pricing`
-- would have been created without complaint, shown up in the menu, and had its link serve the
-- static page instead -- a page that can never be reached, with nothing failing anywhere.
--
-- **Why a table and not a check in C#.** PRIMARY KEY (scope, slug) makes a collision a failed
-- INSERT at write time rather than a wrong page at read time. There is no precedence order to get
-- wrong, no fallback chain to maintain, and no way for two concurrent requests to both pass a check
-- and then both write.
--
-- **Two scopes, and only two.**
--   root        -- depth 1: the cities, and the reserved words
--   city:<id>   -- depth 2: that city's localities, and the whole taxonomy
-- Depth 3 needs no rows (it accepts subcategories only, D70, and nothing else occupies it) and
-- depth 4 needs none either (a listing slug is already unique directory-wide, S0015).
--
-- The taxonomy is registered **per city**. A second city therefore inserts 158 more rows, and a new
-- subcategory inserts one row per city. That is the trade: write amplification in exchange for the
-- locality-versus-category guarantee being a property of the database rather than of application
-- code that has to remember to check. At ten cities it is 1,580 rows.
--
-- **This script inserts and creates only.** It drops nothing, alters no existing constraint and
-- contains no UPDATE of any slug column, so by construction no slug that exists today can change.
-- It needs no approved-destructive marker for that reason.
--
-- Rollback: database/sqlserver/manual/S0038_down.sql, by hand. See the README there.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.cities', 'U') IS NULL OR OBJECT_ID('dbo.categories', 'U') IS NULL
BEGIN
    THROW 50038, 'dbo.cities and dbo.categories must exist. S0001 must be applied before S0038.', 1;
END;
GO

-- ------------------------------------------------------------------ 1. the registry
IF OBJECT_ID('dbo.url_slugs', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.url_slugs (
        /* 'root', or 'city:<cities.id>'. A string rather than a nullable city_id with a computed
           discriminator: the primary key has to cover both namespaces in one index, and a NULL in a
           key column would make 'root' compare unequal to itself under ANSI nulls. */
        scope      nvarchar(140) NOT NULL,
        slug       nvarchar(120) NOT NULL,
        /* city | locality | segment | category | subcategory | reserved.
           Checked rather than free text, because the resolver has one branch per kind and a kind it
           has never heard of would fall through to a 404 on a page that exists. */
        kind       nvarchar(20)  NOT NULL,
        /* NULL only for 'reserved', which is a word the website's own routes answer on and so has
           no row of its own anywhere. Every other kind points at one. */
        entity_id  int           NULL,
        created_at datetimeoffset(3) NOT NULL
                   CONSTRAINT url_slugs_created_default DEFAULT SYSDATETIMEOFFSET(),
        CONSTRAINT url_slugs_pkey PRIMARY KEY (scope, slug),
        CONSTRAINT url_slugs_kind_check CHECK (
            kind IN ('city', 'locality', 'segment', 'category', 'subcategory', 'reserved')),
        CONSTRAINT url_slugs_entity_check CHECK (
            (kind = 'reserved' AND entity_id IS NULL)
            OR (kind <> 'reserved' AND entity_id IS NOT NULL)),
        /* The same rule the cities, localities and categories tables each spell out for their
           own slug column, widened by two characters. This table is what the resolver reads, so a
           malformed word reaching it would be a malformed URL whatever the source table allowed --
           but it also holds the reserved words, and three of those are route files rather than
           slugs: `_next`, `robots.txt` and `favicon.ico`. So '.' and '_' are admitted here and
           nowhere else, and an entity slug is still held to the narrower rule by its own table.
           Over a case-sensitive collation, because the database's own is case-insensitive and
           would otherwise accept 'Abids' as a valid slug. */
        /* **The hyphen is first in the character class, and it has to be.** Written as
           '%[^a-z0-9._-]%' -- hyphen last, which reads more naturally and is how S0001 spells its
           narrower rule -- this constraint rejects every slug containing a hyphen. SQL Server reads
           the `_-]` at the end as a *range* beginning at `_` rather than as two literals, so the
           hyphen ends up outside the set and `real-estate` fails. S0001 gets away with
           '%[^a-z0-9-]%' only because there the hyphen follows the completed `0-9` range, where it
           can only be a literal.

           That is not a hypothesis. On 2026-12-05 this script was applied to the QA database with
           the hyphen last and failed on three of its four backfills: 12 of 103 localities and 120
           of 158 categories were refused, every one of them a correct, plain-ASCII, hyphenated slug
           such as `banjara-hills` and `restaurants-and-food`. A hyphen immediately after the `^` is
           unambiguously a literal, which is why it is there.

           `database/sqlserver/checks/url_slugs.sql` asserts a hyphenated slug is accepted, which is
           the check that would have caught this before the migration was ever run. */
        CONSTRAINT url_slugs_slug_format CHECK (
            LEN(slug) > 0
            AND slug COLLATE Latin1_General_BIN2 NOT LIKE '%[^-a-z0-9._]%'
            AND slug NOT LIKE '-%' AND slug NOT LIKE '%-' AND slug NOT LIKE '%--%'
        )
    );

    /* "What does this entity own?", for a rename and for the url-map report. The primary key
       answers the other direction -- "who owns this word?" -- which is the one every page view
       asks. */
    CREATE INDEX url_slugs_entity_idx ON dbo.url_slugs (kind, entity_id);
END;
GO

-- ------------------------------------------------------------------ 2. the collision checks
/* Refuse before writing, and say which rows are in the way.

   These are the same five blocking checks the read-only `slug-collisions` report runs before this
   script is ever applied. They are repeated here because a report is a photograph: a row added
   between running it and running this would slip through, and the backfill below would then fail on
   a primary key violation with nothing to say which name caused it. */
DECLARE @collisions TABLE (problem nvarchar(200), detail nvarchar(400));

-- The twenty-three words the website serves from a route file of its own.
DECLARE @reserved TABLE (slug nvarchar(120) PRIMARY KEY);
INSERT INTO @reserved (slug) VALUES
    ('_next'), ('about'), ('account'), ('api'), ('areas'), ('blog'), ('categories'),
    ('favicon.ico'), ('groups'), ('health'), ('help'), ('list-your-business'), ('login'),
    ('my'), ('onboarding'), ('pricing'), ('privacy'), ('robots.txt'), ('search'),
    ('sitemap.xml'), ('terms'), ('trending'), ('verified');

-- 1. a taxonomy slug that is one of those words
INSERT INTO @collisions
SELECT 'taxonomy slug is a reserved word', CONCAT('categories.slug = ', c.slug)
FROM dbo.categories c JOIN @reserved r ON r.slug = c.slug WHERE c.is_active = 1;

-- 2. a city slug that is one of those words
INSERT INTO @collisions
SELECT 'city slug is a reserved word', CONCAT('cities.slug = ', ci.slug)
FROM dbo.cities ci JOIN @reserved r ON r.slug = ci.slug WHERE ci.is_active = 1;

-- 3. a locality slug that is one of those words
INSERT INTO @collisions
SELECT 'locality slug is a reserved word', CONCAT('localities.slug = ', lo.slug)
FROM dbo.localities lo JOIN @reserved r ON r.slug = lo.slug WHERE lo.is_active = 1;

/* 4. a locality and a taxonomy slug that are the same word inside one city.
      **This is the collision city-first URLs actually create**: /hyderabad/restaurants could be
      either, and nothing in the path says which. */
INSERT INTO @collisions
SELECT 'locality and category share a slug in one city',
       CONCAT('city ', ci.slug, ', slug ', lo.slug)
FROM dbo.localities lo
JOIN dbo.cities ci ON ci.id = lo.city_id
JOIN dbo.categories c ON c.slug = lo.slug
WHERE lo.is_active = 1 AND ci.is_active = 1 AND c.is_active = 1;

-- 5. a city and a locality that are the same word: the courtesy redirect would contradict a page
INSERT INTO @collisions
SELECT 'city and locality share a slug', CONCAT('slug ', ci.slug)
FROM dbo.cities ci
JOIN dbo.localities lo ON lo.slug = ci.slug
WHERE ci.is_active = 1 AND lo.is_active = 1;

IF EXISTS (SELECT 1 FROM @collisions)
BEGIN
    DECLARE @first nvarchar(600) = (
        SELECT TOP (1) CONCAT(problem, ': ', detail) FROM @collisions ORDER BY problem, detail);
    DECLARE @count int = (SELECT COUNT(*) FROM @collisions);
    PRINT CONCAT('REFUSED: ', @count, ' slug collision(s). First: ', @first);
    PRINT 'Rename the offending row through the admin screens, then re-apply.';
    THROW 50038, 'S0038 refused: existing slugs would collide in the new URL namespaces.', 1;
END;
PRINT 'ok: no slug collisions';
GO

-- ------------------------------------------------------------------ 3. the backfill
/* Idempotent by NOT EXISTS rather than by MERGE. DbUp runs a script once, but this file is also the
   thing a half-applied database is repaired with, and a re-run that inserts nothing is worth more
   than one that throws. */

-- 3a. root: the cities
INSERT INTO dbo.url_slugs (scope, slug, kind, entity_id)
SELECT 'root', ci.slug, 'city', ci.id
FROM dbo.cities ci
WHERE ci.is_active = 1
  AND NOT EXISTS (SELECT 1 FROM dbo.url_slugs u WHERE u.scope = 'root' AND u.slug = ci.slug);

-- 3b. root: the reserved words. No entity: these are the website's own route files.
INSERT INTO dbo.url_slugs (scope, slug, kind, entity_id)
SELECT 'root', r.slug, 'reserved', NULL
FROM (VALUES
    ('_next'), ('about'), ('account'), ('api'), ('areas'), ('blog'), ('categories'),
    ('favicon.ico'), ('groups'), ('health'), ('help'), ('list-your-business'), ('login'),
    ('my'), ('onboarding'), ('pricing'), ('privacy'), ('robots.txt'), ('search'),
    ('sitemap.xml'), ('terms'), ('trending'), ('verified')
) AS r(slug)
WHERE NOT EXISTS (SELECT 1 FROM dbo.url_slugs u WHERE u.scope = 'root' AND u.slug = r.slug);

-- 3c. city:<id>: that city's localities
INSERT INTO dbo.url_slugs (scope, slug, kind, entity_id)
SELECT CONCAT('city:', ci.id), lo.slug, 'locality', lo.id
FROM dbo.localities lo
JOIN dbo.cities ci ON ci.id = lo.city_id AND ci.is_active = 1
WHERE lo.is_active = 1
  AND NOT EXISTS (
      SELECT 1 FROM dbo.url_slugs u
      WHERE u.scope = CONCAT('city:', ci.id) AND u.slug = lo.slug);

-- 3d. city:<id>: the whole taxonomy, in every city
INSERT INTO dbo.url_slugs (scope, slug, kind, entity_id)
SELECT CONCAT('city:', ci.id), c.slug,
       CASE c.level WHEN 0 THEN 'segment' WHEN 1 THEN 'category' ELSE 'subcategory' END,
       c.id
FROM dbo.categories c
CROSS JOIN dbo.cities ci
WHERE c.is_active = 1 AND ci.is_active = 1
  AND NOT EXISTS (
      SELECT 1 FROM dbo.url_slugs u
      WHERE u.scope = CONCAT('city:', ci.id) AND u.slug = c.slug);
GO

-- ------------------------------------------------------------------ 4. assert, do not assume
DECLARE @ok bit = 1;
DECLARE @why nvarchar(400) = '';

IF OBJECT_ID('dbo.url_slugs', 'U') IS NULL
BEGIN
    SET @ok = 0; SET @why = 'the table was not created';
END;

IF @ok = 1 AND NOT EXISTS (
    SELECT 1 FROM sys.key_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.url_slugs')
      AND type = 'PK' AND name = 'url_slugs_pkey')
BEGIN
    SET @ok = 0; SET @why = 'the primary key is missing, so nothing would refuse a collision';
END;

-- Every active city has exactly one root row.
IF @ok = 1 AND EXISTS (
    SELECT 1 FROM dbo.cities ci
    WHERE ci.is_active = 1
      AND (SELECT COUNT(*) FROM dbo.url_slugs u
           WHERE u.scope = 'root' AND u.slug = ci.slug AND u.kind = 'city') <> 1)
BEGIN
    SET @ok = 0; SET @why = 'an active city has no registry row';
END;

-- Every active locality has exactly one row in its own city's scope.
IF @ok = 1 AND EXISTS (
    SELECT 1 FROM dbo.localities lo
    JOIN dbo.cities ci ON ci.id = lo.city_id AND ci.is_active = 1
    WHERE lo.is_active = 1
      AND (SELECT COUNT(*) FROM dbo.url_slugs u
           WHERE u.scope = CONCAT('city:', ci.id) AND u.slug = lo.slug
             AND u.kind = 'locality' AND u.entity_id = lo.id) <> 1)
BEGIN
    SET @ok = 0; SET @why = 'an active locality has no registry row in its city scope';
END;

-- Every active category is registered in every active city.
IF @ok = 1 AND EXISTS (
    SELECT 1
    FROM dbo.categories c
    CROSS JOIN dbo.cities ci
    WHERE c.is_active = 1 AND ci.is_active = 1
      AND NOT EXISTS (
          SELECT 1 FROM dbo.url_slugs u
          WHERE u.scope = CONCAT('city:', ci.id) AND u.slug = c.slug AND u.entity_id = c.id))
BEGIN
    SET @ok = 0; SET @why = 'an active category is not registered in every city';
END;

-- All twenty-three reserved words are present and own no entity.
IF @ok = 1 AND (
    SELECT COUNT(*) FROM dbo.url_slugs
    WHERE scope = 'root' AND kind = 'reserved' AND entity_id IS NULL) <> 23
BEGIN
    SET @ok = 0; SET @why = 'the reserved word list is incomplete';
END;

IF @ok = 0
BEGIN
    PRINT CONCAT('S0038 assertion failed: ', @why);
    THROW 50038, 'S0038 did not leave dbo.url_slugs in the expected shape. It has been rolled back.', 1;
END;

DECLARE @rows int = (SELECT COUNT(*) FROM dbo.url_slugs);
PRINT CONCAT('ok: dbo.url_slugs holds ', @rows, ' row(s)');
GO
