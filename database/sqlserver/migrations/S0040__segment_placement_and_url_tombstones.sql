-- S0040: finish placing the categories under their segments, and give a deleted listing's URL
-- somewhere to go.
--
-- Two unrelated-looking changes, both of which came out of the URL audit and both of which are
-- purely additive: one UPDATE that only ever fills a NULL, and one new table.
--
-- ------------------------------------------------------------------ 1. the unplaced categories
-- S0030 added the segment tier and carried the mapping from all 17 categories to their 7 segments.
-- On this database the mapping did not take effect: `/api/v1/public/segments` answers
-- `categories: []` for every segment and every category reports `segmentSlug: null`. The schema
-- here was adopted rather than built by DbUp (see `npm run db:baseline`), so S0030 was journalled
-- as applied without its data step ever running.
--
-- What that cost, visibly: all seven segment pages -- /hyderabad/food, /hyderabad/services and the
-- rest -- answer 200 and `noindex, follow`, because `IndexEligibility` refuses to index a segment
-- with no categories under it. Seven live addresses that index nothing and say nothing.
--
-- This repeats S0030's own mapping verbatim, including its two flagged-as-ambiguous rows. It is not
-- a new decision: it is the decision S0030 recorded, applied. And it stays additive -- `WHERE
-- c.parent_id IS NULL` means an admin who has since placed a category by hand is never overruled.
--
-- ------------------------------------------------------------------ 2. url_tombstones
-- A listing that is *renamed* leaves a `slug_history` row, so its old URL resolves through the
-- listing's id and redirects in one hop. A listing that is *deleted* leaves nothing at all: the row
-- is gone, so there is no identity for history to point at, and
-- `/hyderabad/nacharam/car-repair-and-service/rithik-automotives` -- a real address this directory
-- advertised in its sitemap -- became a bare 404. Everything that URL had earned was discarded.
--
-- A tombstone records the one thing still true about the address at the moment it stops working:
-- which locality and category the business was filed under. The resolver reads it last, after every
-- live lookup and after history, so a tombstone can never shadow a business that exists now.
--
-- Deliberately a path-to-path map rather than a reference to anything. The row it would reference
-- is the row being deleted.

-- Spatial and filtered indexes require these to be ON, and a client that leaves either OFF makes
-- index creation fail rather than silently differ.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- ------------------------------------------------------------------ 1. placing the categories
/* Matched by slug, exactly as S0030 did: a category this mapping has never heard of is simply not
   in the join, which is what keeps the script safe against a tree that has diverged from the seed.
   `WHERE c.level = 1 AND c.parent_id IS NULL` is what makes it both idempotent and non-destructive
   -- a second run matches nothing, and a category somebody has already placed is left alone. */
UPDATE c
SET parent_id = s.id,
    parent_level = 0,
    updated_at = SYSDATETIMEOFFSET()
FROM dbo.categories c
JOIN (VALUES
    ('restaurants-and-food',       'food'),
    ('travel-and-hotels',          'stays'),
    ('shopping',                   'retail'),
    ('healthcare',                 'health-and-wellness'),
    ('beauty-and-salons',          'health-and-wellness'),
    ('fitness-and-sports',         'health-and-wellness'),
    ('education-and-training',     'education'),
    ('professional-services',      'professional'),
    ('it-and-digital',             'professional'),
    ('business-services',          'professional'),
    ('home-services',              'services'),
    ('automotive',                 'services'),
    ('construction-and-interiors', 'services'),
    ('events-and-weddings',        'services'),
    ('movers-and-transport',       'services'),
    -- Ambiguous, and flagged as such by S0030: a service business rather than a place to stay.
    ('real-estate',                'services'),
    -- Ambiguous, and flagged: vets and grooming could be Health & Wellness.
    ('pets',                       'services')
) AS m(category_slug, segment_slug) ON m.category_slug = c.slug
JOIN dbo.categories s ON s.slug = m.segment_slug AND s.level = 0
WHERE c.level = 1 AND c.parent_id IS NULL;
GO

/* Anything still unplaced belongs to whoever added it, and the admin panel can place it. Not an
   error -- but not silent either, which is the same choice S0030 made. */
DECLARE @unplaced nvarchar(max) = (
    SELECT STRING_AGG(slug, ', ')
    FROM dbo.categories
    WHERE level = 1 AND parent_id IS NULL);

IF @unplaced IS NOT NULL
BEGIN
    PRINT 'S0040: these categories have no segment yet and can be placed in the admin panel: ' + @unplaced;
END
ELSE
BEGIN
    PRINT 'S0040: every category is under a segment.';
END;
GO

-- ------------------------------------------------------------------ 2. url_tombstones
IF OBJECT_ID('dbo.url_tombstones', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.url_tombstones (
        /* The retired address, exactly as the resolver will ask for it: leading slash, no trailing
           slash, no query string, lower case. nvarchar(400) keeps the clustered key inside SQL
           Server's 900-byte limit with room to spare -- the longest address this scheme can
           produce is four slugs of 60-odd characters. */
        path        nvarchar(400) NOT NULL,

        /* Where to send the visitor. A path on this site, never an absolute URL: a redirect to
           another host is a thing this table must not be able to express. */
        target      nvarchar(400) NOT NULL,

        /* Why the address was retired. One value today; a column rather than a comment because the
           next reason (a locality merged, a category retired for good) will want telling apart
           from this one in a report. */
        reason      varchar(40) NOT NULL,

        created_at  datetimeoffset NOT NULL
            CONSTRAINT url_tombstones_created_at_default DEFAULT SYSDATETIMEOFFSET(),

        CONSTRAINT url_tombstones_pk PRIMARY KEY (path),

        /* A path and a target are both site-relative and neither is empty. Checked in the database
           because a malformed target would be a redirect to nowhere, served for ever. */
        CONSTRAINT url_tombstones_path_shape
            CHECK (LEN(path) > 1 AND LEFT(path, 1) = '/'),
        CONSTRAINT url_tombstones_target_shape
            CHECK (LEN(target) > 1 AND LEFT(target, 1) = '/'),

        /* A row pointing at itself is an infinite redirect. The resolver would never read one --
           it only asks about paths that are already 404 -- but this is the cheap place to make it
           impossible rather than merely unreachable. */
        CONSTRAINT url_tombstones_not_self CHECK (path <> target),

        CONSTRAINT url_tombstones_reason_check CHECK (reason IN ('listing_deleted'))
    );
END;
GO

-- ------------------------------------------------------------------ 3. assert, do not assume
/* The whole script is one transaction (DbUp runs WithTransactionPerScript and this file is not
   named .notx.sql), so a THROW here rolls back everything above it. */
DECLARE @ok bit = 1;

IF OBJECT_ID('dbo.url_tombstones', 'U') IS NULL SET @ok = 0;

IF NOT EXISTS (
    SELECT 1 FROM sys.key_constraints
    WHERE name = 'url_tombstones_pk' AND parent_object_id = OBJECT_ID('dbo.url_tombstones')) SET @ok = 0;

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.url_tombstones')
      AND name = 'url_tombstones_not_self') SET @ok = 0;

/* Every category that this mapping names and that exists here is now under a segment. Asserted
   against the mapping rather than against "no category has a NULL parent", because a category
   somebody added after S0030 is legitimately unplaced and must not fail a migration. */
IF EXISTS (
    SELECT 1
    FROM dbo.categories c
    JOIN (VALUES
        ('restaurants-and-food'), ('travel-and-hotels'), ('shopping'), ('healthcare'),
        ('beauty-and-salons'), ('fitness-and-sports'), ('education-and-training'),
        ('professional-services'), ('it-and-digital'), ('business-services'), ('home-services'),
        ('automotive'), ('construction-and-interiors'), ('events-and-weddings'),
        ('movers-and-transport'), ('real-estate'), ('pets')
    ) AS m(slug) ON m.slug = c.slug
    WHERE c.level = 1 AND c.parent_id IS NULL) SET @ok = 0;

IF @ok = 0
BEGIN
    THROW 50040, 'S0040 did not leave the schema in the expected shape. It has been rolled back.', 1;
END;
GO
