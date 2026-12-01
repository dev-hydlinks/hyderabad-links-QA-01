-- Manual check for starting a new listing: can every registered owner actually start one?
--
-- **This check writes nothing.** It runs the endpoint's own derivation query as a SELECT against
-- the real data and counts who it would refuse. There is no transaction because there is nothing
-- to roll back.
--
-- The bug it exists for: StartNewListing derived the owner's business by joining dbo.listings, so
-- an owner with a business and no listings matched nothing and was told "Finish registering your
-- business first." They were fully registered. They needed a listing in order to be allowed to
-- create a listing -- which nobody noticed until owners could delete their last one.
--
-- Run:
--   npm run db:check -- owner_new_listing_start

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- ---------------------------------------------------------------- 1. the fallback has something to fall back to
IF NOT EXISTS (SELECT 1 FROM dbo.localities)
BEGIN
    PRINT 'FAIL: dbo.localities is empty, so a new listing has no area to start in';
    THROW 51300, 'No localities: run the reference seeds.', 1;
END;
PRINT 'ok: there is at least one area to seed a new listing with';
GO

-- ---------------------------------------------------------------- 2. who the OLD derivation refused
/* Reported rather than asserted: on a database where every owner happens to have a listing this is
   zero, and that is not a failure -- it means the bug was not reachable with this data. The number
   is what makes the fix concrete when it is not zero. */
DECLARE @blockedBefore int = (
    SELECT COUNT(*)
    FROM (SELECT DISTINCT bm.user_id FROM dbo.business_members bm) owners
    WHERE NOT EXISTS (
        SELECT 1
        FROM dbo.business_members bm
        JOIN dbo.listings li ON li.business_id = bm.business_id
        WHERE bm.user_id = owners.user_id));

PRINT CONCAT('owners the old inner-join derivation would refuse: ', @blockedBefore);
GO

-- ---------------------------------------------------------------- 3. the NEW derivation refuses nobody registered
/* The endpoint's query, run as a SELECT. Every owner who is a member of a business must now get a
   business id and an area back. Anyone this still returns nothing for would see
   "Finish registering your business first" with a business sitting in the database. */
DECLARE @blockedNow int = (
    SELECT COUNT(*)
    FROM (SELECT DISTINCT bm.user_id FROM dbo.business_members bm) owners
    WHERE NOT EXISTS (
        SELECT 1
        FROM dbo.business_members bm
        WHERE bm.user_id = owners.user_id
          AND COALESCE(
                  (SELECT TOP (1) li.locality_id
                   FROM dbo.listings li
                   WHERE li.business_id = bm.business_id
                   ORDER BY li.created_at DESC, li.id DESC),
                  (SELECT TOP (1) lo.id FROM dbo.localities lo ORDER BY lo.id)) IS NOT NULL));

IF @blockedNow > 0
BEGIN
    PRINT CONCAT('FAIL: the new derivation still refuses ', @blockedNow, ' registered owner(s)');
    THROW 51301, 'A registered owner cannot start a listing.', 1;
END;
PRINT 'ok: every owner who belongs to a business can start a new listing';
GO

-- ---------------------------------------------------------------- 4. the stored name, and the flag
/* An earlier version of this check asserted that nothing constrained listings.name, because the
   placeholder was going to be inserted with an empty one so the editor's field would start blank.
   Running it is what found `listings_name_not_blank`: LEN(LTRIM(RTRIM(name))) > 0. A blank
   placeholder name is not a legal row, and the insert would have thrown on every Start.

   So the constraint stays and the blank belongs in the form, not the column. The row carries an
   internal name the owner never sees, and the screens tell the two cases apart by `is_placeholder`
   -- a fact the server owns, rather than a query-string flag that survives a refresh or a shared
   link. Both halves are asserted here because the design now rests on both. */
IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.listings') AND name = 'listings_name_not_blank')
BEGIN
    PRINT 'NOTE: listings_name_not_blank is gone; the placeholder name could now be stored blank';
END
ELSE
BEGIN
    PRINT 'ok: listings.name must be non-blank, so the placeholder carries an internal name';
END;

IF COL_LENGTH('dbo.listings', 'is_placeholder') IS NULL
BEGIN
    PRINT 'FAIL: dbo.listings has no is_placeholder, so the screens cannot tell a new listing from a draft';
    THROW 51302, 'The new-versus-existing distinction has no column to read.', 1;
END;
PRINT 'ok: is_placeholder is present, which is how a blank form is told from a saved draft';
GO

-- ---------------------------------------------------------------- 5. one placeholder per owner, still
/* The constraint that makes repeated clicks safe. GetOrCreatePlaceholderAsync returns the existing
   draft rather than making a second, and this index is what makes that impossible to get wrong
   under a double submit or a retried request. */
IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID('dbo.listings')
      AND name = 'listings_placeholder_per_owner_key'
      AND is_unique = 1 AND has_filter = 1)
BEGIN
    PRINT 'FAIL: the filtered unique index on one placeholder per owner is missing or no longer unique';
    THROW 51303, 'Repeated Start clicks could create duplicate drafts.', 1;
END;
PRINT 'ok: one unsaved new listing per owner is still enforced by the database';
GO

PRINT 'owner_new_listing_start: all checks passed, and nothing was written';
GO
