-- Several SEO configurations per page, any number of them live, exactly one effective.
--
-- S0021 gave every page at most one override, through a unique index on
-- (entity_type, entity_id, page_key). That was right while the panel wrote one row per page. Staff
-- now want several -- a main title, a campaign title, a brand title -- kept side by side, and want
-- to mark more than one of them live without the panel quietly switching the others off.
--
-- **The problem that creates, and how it is solved.** A page renders one title and one description.
-- If several live configurations exist for one page, something has to choose, and the choice must be
-- the same every time anyone asks or the page's metadata changes under them for no visible reason.
--
-- So the choice is an explicit, total order over the live rows of a page:
--
--     priority DESC, updated_at DESC, id DESC
--
-- Highest priority wins. Equal priority is broken by which was edited most recently, and that in
-- turn by id -- which is unique, so the order is total and there is never a tie. The public read
-- applies it with ROW_NUMBER() and returns exactly one row per page, so the website cannot receive
-- two configurations for one URL and cannot render conflicting tags. Determinism lives in the query
-- rather than in the website, which never sees the alternatives at all.
--
-- **Why not a unique index on the live flag.** An earlier draft of this migration enforced one live
-- row per page that way. It makes the invariant airtight and it also makes "mark this one live too"
-- impossible, which is the thing being asked for. The index is gone; the order replaces it.
--
-- **Nothing currently live changes.** Every existing row backfills to is_active = 1, priority = 0
-- and name = 'Main SEO', and there is at most one per page today -- so each page's single
-- configuration is still the one that wins its own ordering, by being the only candidate.
--
-- approved-destructive: dropping the old unique index on dbo.page_meta, approved for the
-- multiple-SEO-configuration work. No row is deleted and no column is removed.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.page_meta', 'U') IS NULL
BEGIN
    THROW 50036, 'dbo.page_meta does not exist. S0021 must be applied before S0036.', 1;
END
GO

-- ---------------------------------------------------------------- the name
/* What the person who wrote it calls this configuration, and the only thing distinguishing two rows
   for the same page in a list. NOT NULL with a default, so existing rows are named rather than
   blank: 'Main SEO' is what the single override every page has today actually is. */
IF COL_LENGTH('dbo.page_meta', 'name') IS NULL
BEGIN
    ALTER TABLE dbo.page_meta
        ADD name nvarchar(120) NOT NULL CONSTRAINT page_meta_name_default DEFAULT 'Main SEO';
END
GO

/* A name of spaces is not a name. Checked here rather than only in the API, because the list screen
   is unusable when a row cannot be identified. */
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'page_meta_name_not_blank')
BEGIN
    ALTER TABLE dbo.page_meta
        ADD CONSTRAINT page_meta_name_not_blank CHECK (LEN(LTRIM(RTRIM(name))) > 0);
END
GO

-- ---------------------------------------------------------------- live or saved
IF COL_LENGTH('dbo.page_meta', 'is_active') IS NULL
BEGIN
    ALTER TABLE dbo.page_meta
        ADD is_active bit NOT NULL CONSTRAINT page_meta_is_active_default DEFAULT 1;
END
GO

-- ---------------------------------------------------------------- which live one wins
/* The first key of the order that decides a page's effective configuration. Higher wins; the
   default of 0 means "no opinion", which is what every existing row has and what a staff member who
   never touches the field gets. Ties fall through to updated_at and then to id, so the order is
   total whatever anybody sets here. */
IF COL_LENGTH('dbo.page_meta', 'priority') IS NULL
BEGIN
    ALTER TABLE dbo.page_meta
        ADD priority int NOT NULL CONSTRAINT page_meta_priority_default DEFAULT 0;
END
GO

-- ---------------------------------------------------------------- drop the one-row-per-page rule
/* The old index is found by what it is rather than named literally (D57): this database's schema was
   applied by hand, so an index name declared in a migration is not necessarily the name the server
   gave it. Dropped only if a unique index on exactly those three columns is still there. */
DECLARE @oldIndex sysname;

SELECT TOP (1) @oldIndex = i.name
FROM sys.indexes i
WHERE i.object_id = OBJECT_ID('dbo.page_meta')
  AND i.is_unique = 1
  AND i.has_filter = 0
  AND (SELECT COUNT(*) FROM sys.index_columns ic WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id) = 3
  AND NOT EXISTS (
        SELECT 1
        FROM sys.index_columns ic
        JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
        WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id
          AND c.name NOT IN ('entity_type', 'entity_id', 'page_key'))
  AND i.is_primary_key = 0;

IF @oldIndex IS NOT NULL
BEGIN
    DECLARE @drop nvarchar(max) =
        N'DROP INDEX ' + QUOTENAME(@oldIndex) + N' ON dbo.page_meta;';
    EXEC sys.sp_executesql @drop;
END
GO

/* The lookup index the unique one used to provide. Reads are "every configuration for this page",
   which the filtered index cannot serve because it excludes the saved rows. */
IF NOT EXISTS (SELECT 1 FROM sys.indexes
               WHERE name = 'page_meta_entity_lookup_idx' AND object_id = OBJECT_ID('dbo.page_meta'))
BEGIN
    /* The public read groups by page and orders by the three tie-breakers, so they are in the
       index rather than being fetched per row. */
    CREATE INDEX page_meta_entity_lookup_idx
        ON dbo.page_meta (entity_type, entity_id, page_key, is_active)
        INCLUDE (priority, updated_at);
END
GO

-- ---------------------------------------------------------------- assert, rather than assume
DECLARE @problems int = 0;

IF COL_LENGTH('dbo.page_meta', 'name') IS NULL
   OR COL_LENGTH('dbo.page_meta', 'is_active') IS NULL
   OR COL_LENGTH('dbo.page_meta', 'priority') IS NULL
    SET @problems = @problems + 1;

/* The old unique index must be gone, or a second configuration for a page is still refused and the
   whole migration has achieved nothing. */
IF EXISTS (
    SELECT 1 FROM sys.indexes i
    WHERE i.object_id = OBJECT_ID('dbo.page_meta') AND i.is_unique = 1 AND i.has_filter = 0
      AND i.is_primary_key = 0
      AND (SELECT COUNT(*) FROM sys.index_columns ic WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id) = 3)
    SET @problems = @problems + 1;

IF @problems > 0
BEGIN
    THROW 50036, 'S0036 did not leave page_meta in the expected shape. It has been rolled back.', 1;
END
GO
