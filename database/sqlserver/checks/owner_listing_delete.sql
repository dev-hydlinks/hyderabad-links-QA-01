-- Manual check for owner listing deletion: what the database guarantees when a listing goes.
--
-- **This check writes nothing.** It reads the catalogue views and asserts the rules that make the
-- delete safe. There is no transaction to roll back because there is nothing to roll back, which is
-- a stronger guarantee than a transaction gives and the reason it is written this way.
--
-- An earlier draft inserted a listing with a child row in each dependent table, deleted it, and
-- asserted the children had gone. That demonstrates the cascade on one synthetic row, and to do it
-- it has to satisfy every NOT NULL column on seven tables -- a set of assumptions about a schema it
-- is supposed to be verifying. The first draft got `listing_links.position` wrong, which does not
-- exist; the column is `sort_order`. A check that fails because the check is wrong teaches nothing.
--
-- So it asks the database the question directly instead: for every table that references
-- dbo.listings, what happens to its rows when a listing is deleted? That is what sys.foreign_keys
-- records, it is true of every row rather than one, and reading it cannot damage anything.
--
-- What this does NOT cover, said plainly:
--   * the ownership rule, which lives in the endpoint's WHERE clause and not in the schema. It is
--     pinned by scripts/check-listing-deletion.test.mjs.
--   * the archive path's behaviour, which is application logic. The schema part of it -- that
--     'archived' is a status a listing can hold -- is asserted below.
--
-- Run:
--   npm run db:check -- owner_listing_delete

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- ---------------------------------------------------------------- 1. the table exists at all
IF OBJECT_ID('dbo.listings', 'U') IS NULL
BEGIN
    PRINT 'FAIL: dbo.listings does not exist';
    THROW 51200, 'dbo.listings is missing.', 1;
END;
PRINT 'ok: dbo.listings exists';
GO

-- ---------------------------------------------------------------- 2. no child blocks a delete
/* A foreign key with NO ACTION makes DELETE FROM dbo.listings throw as soon as one child row
   exists -- the owner would press Delete and get a 500. CASCADE takes the child with the listing;
   SET NULL keeps the child and forgets which listing it belonged to. Both are deliberate answers.
   NO ACTION is the one that is not. */
DECLARE @blocking nvarchar(max);

SELECT @blocking = STRING_AGG(
           QUOTENAME(OBJECT_SCHEMA_NAME(fk.parent_object_id)) + N'.' +
           QUOTENAME(OBJECT_NAME(fk.parent_object_id)) + N' (' + fk.name + N')', N', ')
FROM sys.foreign_keys fk
WHERE fk.referenced_object_id = OBJECT_ID('dbo.listings')
  AND fk.delete_referential_action_desc = N'NO_ACTION';

IF @blocking IS NOT NULL
BEGIN
    PRINT 'FAIL: these reference dbo.listings with NO ACTION, so a delete throws: ' + @blocking;
    THROW 51201, 'A foreign key would block deleting a listing.', 1;
END;
PRINT 'ok: no foreign key blocks deleting a listing';
GO

-- ---------------------------------------------------------------- 3. what each child actually does
-- Printed rather than asserted one by one: the list grows as the schema does, and seeing it is how
-- somebody adding a table notices they have chosen an answer.
PRINT 'the tables that reference dbo.listings, and what happens to their rows:';
SELECT
    child  = OBJECT_SCHEMA_NAME(fk.parent_object_id) + '.' + OBJECT_NAME(fk.parent_object_id),
    on_delete = fk.delete_referential_action_desc
FROM sys.foreign_keys fk
WHERE fk.referenced_object_id = OBJECT_ID('dbo.listings')
ORDER BY 1;
GO

-- ---------------------------------------------------------------- 4. shared data cannot be reached
/* Deleting a listing cannot touch the tables a listing points at, and that is structural rather
   than configured: a cascade travels from the referenced row to the referencing one, never the
   other way. A category, locality, city, business or user is referenced BY a listing, so no delete
   of a listing can reach it whatever the foreign keys say.

   An earlier version of this check asserted that those outbound foreign keys were not cascading,
   and failed -- correctly, on its own terms, and for no useful reason. dbo.listings references
   homepage_groups and admin_users with ON DELETE SET NULL, which describes what happens to a
   listing when a *shelf* or an *admin account* is removed. It says nothing about deleting a
   listing. The assertion had the direction of a foreign key backwards.

   What is worth asserting in that direction is the opposite risk: removing shared data must not
   delete listings. A category or an admin account disappearing should never take businesses with
   it. */
DECLARE @cascadesIn nvarchar(max);

SELECT @cascadesIn = STRING_AGG(
           OBJECT_NAME(fk.referenced_object_id) + N' (' + fk.name + N')', N', ')
FROM sys.foreign_keys fk
WHERE fk.parent_object_id = OBJECT_ID('dbo.listings')
  AND fk.delete_referential_action_desc = N'CASCADE';

IF @cascadesIn IS NOT NULL
BEGIN
    PRINT 'FAIL: deleting one of these would delete listings with it: ' + @cascadesIn;
    THROW 51202, 'Removing shared data must not delete listings.', 1;
END;
PRINT 'ok: removing a category, locality, shelf or admin account cannot delete listings';
GO

-- ---------------------------------------------------------------- 5. the staged copy has no FK
/* staged_for_listing_id is a self-reference, which SQL Server cannot cascade. That is why both
   delete paths remove the copy explicitly. If a foreign key ever appears here, those two statements
   become redundant -- and if it appears with NO ACTION, the delete starts failing instead. */
IF EXISTS (
    SELECT 1
    FROM sys.foreign_keys fk
    JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
    JOIN sys.columns c ON c.object_id = fkc.parent_object_id AND c.column_id = fkc.parent_column_id
    WHERE fk.parent_object_id = OBJECT_ID('dbo.listings')
      AND c.name = 'staged_for_listing_id')
BEGIN
    PRINT 'NOTE: staged_for_listing_id now has a foreign key; review the explicit delete of the staged copy';
END
ELSE
BEGIN
    PRINT 'ok: staged_for_listing_id has no foreign key, so the explicit delete of the copy is still required';
END;
GO

-- ---------------------------------------------------------------- 6. archiving is possible
/* The other outcome. A listing carrying a subscription or a payment is archived rather than
   removed, and every public query requires status = 'active', so archiving is what takes it off the
   site while the financial rows stay. All this can assert from the schema is that the column is
   free to hold it -- a CHECK constraint forbidding 'archived' would make the archive path throw. */
IF COL_LENGTH('dbo.listings', 'status') IS NULL
BEGIN
    PRINT 'FAIL: dbo.listings has no status column, so there is no way to archive';
    THROW 51203, 'dbo.listings.status is missing.', 1;
END;

DECLARE @forbids nvarchar(max);
SELECT @forbids = STRING_AGG(cc.name, N', ')
FROM sys.check_constraints cc
WHERE cc.parent_object_id = OBJECT_ID('dbo.listings')
  AND cc.definition LIKE '%status%'
  AND cc.definition NOT LIKE '%archived%'
  AND cc.definition LIKE '%IN %';

IF @forbids IS NOT NULL
BEGIN
    PRINT 'FAIL: a CHECK constraint on status does not allow archived: ' + @forbids;
    THROW 51204, 'The archive path would be refused by a constraint.', 1;
END;
PRINT 'ok: a listing may hold the archived status';
GO

-- ---------------------------------------------------------------- 7. subscriptions and payments
/* The two tables the endpoint counts before choosing its path. If either is renamed the count
   silently returns zero and a paid listing is hard-deleted, taking its financial history with it --
   which is the one outcome this feature must never produce. */
IF OBJECT_ID('dbo.subscriptions', 'U') IS NULL OR OBJECT_ID('dbo.subscription_payments', 'U') IS NULL
BEGIN
    PRINT 'FAIL: subscriptions or subscription_payments is missing; the archive decision reads them';
    THROW 51205, 'The tables the delete decision depends on are not present.', 1;
END;

IF COL_LENGTH('dbo.subscriptions', 'listing_id') IS NULL
   OR COL_LENGTH('dbo.subscription_payments', 'listing_id') IS NULL
BEGIN
    PRINT 'FAIL: listing_id is missing from subscriptions or subscription_payments';
    THROW 51206, 'The delete decision cannot count records for a listing.', 1;
END;
PRINT 'ok: the subscription and payment counts the decision reads are both available';
GO

-- ---------------------------------------------------------------- 8. the SEO overrides
/* `dbo.page_meta` holds the staff-edited title, description and `noindex` for a page, and it
   addresses that page by entity_type + entity_id (S0021). That polymorphic key is deliberate -- one
   table serves listings, categories, localities and static pages, and a new page kind needs no
   migration -- and it has one consequence worth asserting: **there is nothing for a foreign key to
   point at, so the database cannot take a listing's overrides with it.**

   This block asserts that state of affairs rather than complaining about it, because the absence of
   the constraint is what makes the application-side cleanup necessary. If a foreign key to
   dbo.listings ever does appear on this table, the cleanup in OwnerListingEndpoints and
   SuperAdminListingEndpoints is then doing the database's work twice and should be reconsidered --
   so this fails loudly in that case too, rather than going quietly out of date.

   The cleanup itself is application logic and is pinned by
   scripts/check-listing-deletion.test.mjs, which also asserts it runs before the staged copies are
   deleted. Nothing is written here. */
IF OBJECT_ID('dbo.page_meta', 'U') IS NULL
BEGIN
    PRINT 'FAIL: dbo.page_meta is missing; a listing''s SEO overrides have nowhere to live';
    THROW 51207, 'dbo.page_meta is not present.', 1;
END;

IF COL_LENGTH('dbo.page_meta', 'entity_type') IS NULL
   OR COL_LENGTH('dbo.page_meta', 'entity_id') IS NULL
BEGIN
    PRINT 'FAIL: page_meta no longer addresses a page by entity_type + entity_id';
    THROW 51208, 'The cleanup''s WHERE clause would not match anything.', 1;
END;

/* S0036. `is_active` is why an orphan matters: it backfills to 1, so a leftover row is reported by
   the admin SEO screen as a live configuration for a listing nobody can open. */
IF COL_LENGTH('dbo.page_meta', 'is_active') IS NULL
BEGIN
    PRINT 'FAIL: page_meta.is_active is missing; S0036 has not been applied';
    THROW 51209, 'page_meta.is_active is not present.', 1;
END;

DECLARE @listing_fk nvarchar(max);

SELECT @listing_fk = STRING_AGG(fk.name, N', ')
FROM sys.foreign_keys fk
WHERE fk.parent_object_id = OBJECT_ID('dbo.page_meta')
  AND fk.referenced_object_id = OBJECT_ID('dbo.listings');

IF @listing_fk IS NOT NULL
BEGIN
    PRINT 'FAIL: page_meta now has a foreign key to dbo.listings (' + @listing_fk
        + '). The application-side cleanup may be redundant -- review it.';
    THROW 51210, 'page_meta references dbo.listings; the cleanup assumption has changed.', 1;
END;
PRINT 'ok: page_meta cannot cascade from a listing, so the delete paths clean it up themselves';
GO

PRINT 'owner_listing_delete: all checks passed, and nothing was written';
GO
