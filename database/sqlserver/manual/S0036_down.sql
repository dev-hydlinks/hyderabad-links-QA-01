-- Rollback for S0036__page_meta_multiple_configs.sql.
--
-- DbUp must never run this file: see the README in this folder. Applied by hand, and only to undo
-- S0036.
--
-- **It can lose data, and that is unavoidable.** S0036 allows several configurations per page; the
-- schema it restores allows one. Any page with more than one has to lose all but the live one
-- before the old unique index can be created. The deletion is deliberate, reported, and is why this
-- script exists rather than being assumed.
--
-- Run it only if S0036 is being abandoned. If you simply want one configuration per page again,
-- delete the extra rows in the panel instead and leave the schema alone.
--
-- approved-destructive: deletes non-live page_meta rows and drops two indexes, to restore the
-- one-override-per-page shape S0021 created.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* What is about to be lost, named before it goes.

   Everything except each page's effective configuration: the schema this restores holds one row per
   page, and the effective one is the only one that was reaching the public site anyway. The order
   is the same one the public read used, so the row kept here is the row that was live. */
WITH ranked AS (
    SELECT id,
           ROW_NUMBER() OVER (
               PARTITION BY entity_type, entity_id, page_key
               ORDER BY is_active DESC, priority DESC, updated_at DESC, id DESC) AS rank_in_page
    FROM dbo.page_meta
)
SELECT m.entity_type, m.entity_id, m.page_key, m.name, m.is_active, m.priority
FROM dbo.page_meta m
JOIN ranked r ON r.id = m.id
WHERE r.rank_in_page > 1;
GO

WITH ranked AS (
    SELECT id,
           ROW_NUMBER() OVER (
               PARTITION BY entity_type, entity_id, page_key
               ORDER BY is_active DESC, priority DESC, updated_at DESC, id DESC) AS rank_in_page
    FROM dbo.page_meta
)
DELETE m FROM dbo.page_meta m JOIN ranked r ON r.id = m.id WHERE r.rank_in_page > 1;
GO

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'page_meta_entity_lookup_idx' AND object_id = OBJECT_ID('dbo.page_meta'))
    DROP INDEX page_meta_entity_lookup_idx ON dbo.page_meta;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'page_meta_entity_idx' AND object_id = OBJECT_ID('dbo.page_meta'))
    CREATE UNIQUE INDEX page_meta_entity_idx ON dbo.page_meta (entity_type, entity_id, page_key);
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'page_meta_name_not_blank')
    ALTER TABLE dbo.page_meta DROP CONSTRAINT page_meta_name_not_blank;
GO

IF COL_LENGTH('dbo.page_meta', 'priority') IS NOT NULL
BEGIN
    ALTER TABLE dbo.page_meta DROP CONSTRAINT page_meta_priority_default;
    ALTER TABLE dbo.page_meta DROP COLUMN priority;
END
GO

IF COL_LENGTH('dbo.page_meta', 'is_active') IS NOT NULL
BEGIN
    ALTER TABLE dbo.page_meta DROP CONSTRAINT page_meta_is_active_default;
    ALTER TABLE dbo.page_meta DROP COLUMN is_active;
END
GO

IF COL_LENGTH('dbo.page_meta', 'name') IS NOT NULL
BEGIN
    ALTER TABLE dbo.page_meta DROP CONSTRAINT page_meta_name_default;
    ALTER TABLE dbo.page_meta DROP COLUMN name;
END
GO
