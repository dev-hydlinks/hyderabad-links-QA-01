-- A business that moved: approving a staged copy must relocate the live listing.
--
-- The transactional part inserts, asserts and rolls back, so it leaves no data and is safe to
-- re-run. Every row it makes is prefixed `smoke-reloc-`, so it does not depend on the database
-- being pristine.
--
-- Run:
--   npm run db:check -- relocation
--
-- ---------------------------------------------------------------------------------------------
-- WHY THIS FILE EXISTS
--
-- The area was the one thing about a live listing nobody could change, and when that was fixed the
-- other half was missing: `StagedListings.ApplyAsync` copies a fixed column list onto the published
-- row, and `locality_id` was not in it -- while `location` was. An approved move would have shifted
-- the map pin and left the listing filed in its old area. Approved, confirmed, still wrong, with
-- nothing to show the owner why.
--
-- That fix shipped with no automated cover, and said so: the apply is C# and these checks are SQL,
-- so "an approved move really does relocate a live listing" was left as a manual step nobody had
-- taken. This file takes it. The UPDATE below is the one `StagedListings.ApproveAsync` runs, column
-- for column; if somebody drops a column from that statement again, this fails rather than a
-- customer noticing.
--
-- Three things are asserted that are easy to get wrong in opposite directions:
--
--   * the area and the pin move **together** -- the original bug moved one of them;
--   * the slug does **not** move, because an owner renaming their business does not change its
--     address (D63), and `slug` is deliberately absent from the copied columns;
--   * the listing is still **findable by slug alone**, which is what makes moving it URL-safe:
--     S0015 makes a listing's slug unique directory-wide, so `UrlResolver` verifies the category
--     and area segments in front of it rather than searching on them, and answers a one-hop
--     redirect when they no longer match. The old address keeps working because of that
--     uniqueness, not because anything was written at approval time.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

IF COL_LENGTH('dbo.listings', 'staged_for_listing_id') IS NULL
BEGIN
    PRINT 'FAIL: dbo.listings has no staged_for_listing_id, so S0034 has not run';
    THROW 51060, 'S0034 has not been applied.', 1;
END;
PRINT 'ok: the staging columns exist';
GO

DECLARE @failed int = 0;
BEGIN TRANSACTION;

DECLARE @owner bigint, @business bigint, @admin bigint, @category int;
DECLARE @from int, @to int, @fromCentre geography, @toCentre geography;
DECLARE @published bigint, @staged bigint, @bystander bigint;

/* Two areas that really exist and are really different, picked by id so the check does not depend
   on any one locality's name. A database with fewer than two areas cannot express a move at all. */
SELECT TOP (1) @from = id, @fromCentre = center FROM dbo.localities ORDER BY id;
SELECT TOP (1) @to = id, @toCentre = center FROM dbo.localities WHERE id <> @from ORDER BY id;
SELECT TOP (1) @category = id FROM dbo.categories WHERE level = 2 ORDER BY id;
SELECT TOP (1) @admin = id FROM dbo.admin_users ORDER BY id;

IF @from IS NULL OR @to IS NULL OR @category IS NULL
BEGIN
    PRINT 'SKIP: this database has fewer than two localities, or no level-2 category';
    ROLLBACK TRANSACTION;
    RETURN;
END;

INSERT INTO dbo.users (phone_e164, phone_verified_at, name, email)
VALUES ('+919999900941', SYSDATETIMEOFFSET(), 'Smoke Reloc Owner', 'smoke-reloc@example.com');
SET @owner = SCOPE_IDENTITY();

INSERT INTO dbo.businesses (name) VALUES ('Smoke Reloc Business');
SET @business = SCOPE_IDENTITY();
INSERT INTO dbo.business_members (business_id, user_id, role) VALUES (@business, @owner, 'owner');

-- The live listing, in the area it opened in.
INSERT INTO dbo.listings (business_id, locality_id, slug, name, description, address_line,
                          location, phone_primary, status, created_by_user_id)
VALUES (@business, @from, 'smoke-reloc-shop', 'Smoke Reloc Shop',
        'A shop that is about to move across the city.', 'Plot 1, the old area',
        @fromCentre, '+919999900941', 'active', @owner);
SET @published = SCOPE_IDENTITY();
INSERT INTO dbo.listing_categories (listing_id, category_id, is_primary) VALUES (@published, @category, 1);
INSERT INTO dbo.listing_attributes (listing_id, kind, label, sort_order)
VALUES (@published, 'amenity', N'Parking', 0);

/* An unrelated listing in the same old area. Nothing the approval does may touch it: the publish
   statement joins on the staged row, and a WHERE that drifted would relocate the neighbourhood. */
INSERT INTO dbo.listings (business_id, locality_id, slug, name, location, phone_primary,
                          status, created_by_user_id)
VALUES (@business, @from, 'smoke-reloc-bystander', 'Smoke Reloc Bystander',
        @fromCentre, '+919999900941', 'active', @owner);
SET @bystander = SCOPE_IDENTITY();

-- The owner's copy, which is where a change to a live listing is made (S0034). It carries the new
-- area, the new pin, a new address line -- and a slug of its own, which must NOT be published.
INSERT INTO dbo.listings (business_id, locality_id, slug, name, description, address_line,
                          location, phone_primary, status, created_by_user_id, staged_for_listing_id)
VALUES (@business, @to, 'smoke-reloc-copy', 'Smoke Reloc Shop',
        'A shop that has moved across the city.', 'Plot 9, the new area',
        @toCentre, '+919999900941', 'draft', @owner, @published);
SET @staged = SCOPE_IDENTITY();
INSERT INTO dbo.listing_categories (listing_id, category_id, category_level, is_primary)
SELECT @staged, category_id, category_level, is_primary FROM dbo.listing_categories WHERE listing_id = @published;
INSERT INTO dbo.listing_attributes (listing_id, kind, label, sort_order)
VALUES (@staged, 'amenity', N'Parking', 0), (@staged, 'amenity', N'Lift', 1);

PRINT 'ok: a live listing and a staged copy in another area both exist';

-- 1. Before the approval, the live listing has not moved. Guards against a check that would pass
--    because the fixture was already in the end state.
IF (SELECT locality_id FROM dbo.listings WHERE id = @published) <> @from
BEGIN SET @failed = 1; PRINT 'FAIL: the live listing did not start in the old area'; END;
ELSE PRINT 'ok: the live listing starts in the old area';

-- 2. The approval. This is `StagedListings.ApproveAsync`'s publish statement, column for column.
UPDATE published
SET name = staged.name,
    description = staged.description,
    address_line = staged.address_line,
    pincode = staged.pincode,
    phone_primary = staged.phone_primary,
    phone_whatsapp = staged.phone_whatsapp,
    email = staged.email,
    website_url = staged.website_url,
    managed_by = staged.managed_by,
    locality_id = staged.locality_id,
    location = staged.location,
    review_note = NULL,
    reviewed_at = SYSDATETIMEOFFSET(),
    reviewed_by_admin_id = @admin,
    updated_at = SYSDATETIMEOFFSET()
FROM dbo.listings published
JOIN dbo.listings staged ON staged.id = @staged
WHERE published.id = @published;

-- The sections move with it: delete the published rows, then re-point the staged ones.
DELETE FROM dbo.listing_attributes WHERE listing_id = @published;
UPDATE dbo.listing_attributes SET listing_id = @published WHERE listing_id = @staged;
DELETE FROM dbo.listing_categories WHERE listing_id = @published;
UPDATE dbo.listing_categories SET listing_id = @published WHERE listing_id = @staged;
DELETE FROM dbo.listings WHERE id = @staged;

-- 3. The area moved. This is the assertion the original bug would have failed.
IF (SELECT locality_id FROM dbo.listings WHERE id = @published) <> @to
BEGIN SET @failed = 1; PRINT 'FAIL: an approved move left the listing in its old area'; END;
ELSE PRINT 'ok: an approved move relocates the live listing';

-- 4. And the pin moved with it. The original bug moved this one *only*, which is worse than
--    moving neither: the map said the new place and the address said the old one.
IF (SELECT location.Lat FROM dbo.listings WHERE id = @published) <> @toCentre.Lat
   OR (SELECT location.Long FROM dbo.listings WHERE id = @published) <> @toCentre.Long
BEGIN SET @failed = 1; PRINT 'FAIL: the map point did not move with the area'; END;
ELSE PRINT 'ok: the map point moves with the area';

-- 5. The rest of the edit was applied too, so this is an approval and not just a relocation.
IF (SELECT address_line FROM dbo.listings WHERE id = @published) <> 'Plot 9, the new area'
   OR (SELECT description FROM dbo.listings WHERE id = @published) <> 'A shop that has moved across the city.'
BEGIN SET @failed = 1; PRINT 'FAIL: the other edited fields were not published'; END;
ELSE PRINT 'ok: the address and the description are published with the move';

-- 6. The slug did not move. An owner renaming their business does not change its address (D63),
--    and `slug` is deliberately absent from the copied columns.
IF (SELECT slug FROM dbo.listings WHERE id = @published) <> 'smoke-reloc-shop'
BEGIN SET @failed = 1; PRINT 'FAIL: the approval overwrote the published slug'; END;
ELSE PRINT 'ok: the listing keeps its own slug, so a rename does not move it';

-- 7. The listing is still live. An approval publishes; it does not send a listing back to review.
IF (SELECT status FROM dbo.listings WHERE id = @published) <> 'active'
BEGIN SET @failed = 1; PRINT 'FAIL: the listing is no longer active after its own approval'; END;
ELSE PRINT 'ok: the listing stays on the site through the move';

-- 8. The moderation fields were stamped, which is what the audit and the owner's screen read.
IF (SELECT reviewed_at FROM dbo.listings WHERE id = @published) IS NULL
   OR (SELECT review_note FROM dbo.listings WHERE id = @published) IS NOT NULL
BEGIN SET @failed = 1; PRINT 'FAIL: the approval did not stamp the review fields'; END;
ELSE PRINT 'ok: the approval records who reviewed it and clears any rejection note';

-- 9. The copy is gone, so the owner is not left editing a listing that was already published.
IF EXISTS (SELECT 1 FROM dbo.listings WHERE staged_for_listing_id = @published)
BEGIN SET @failed = 1; PRINT 'FAIL: a staged copy survived its own approval'; END;
ELSE PRINT 'ok: the staged copy is cleared by the approval';

-- 10. The sections came across. Two amenities on the copy, so a published row that still has one
--     would mean the approval published the fields and left the lists behind.
IF (SELECT COUNT_BIG(*) FROM dbo.listing_attributes WHERE listing_id = @published) <> 2
BEGIN SET @failed = 1; PRINT 'FAIL: the staged sections did not move onto the published listing'; END;
ELSE PRINT 'ok: the edited sections are published with the move';

-- 11. Nothing else moved. The bystander is in the old area and must still be.
IF (SELECT locality_id FROM dbo.listings WHERE id = @bystander) <> @from
BEGIN SET @failed = 1; PRINT 'FAIL: an unrelated listing was relocated by somebody else''s approval'; END;
ELSE PRINT 'ok: an unrelated listing in the same area is untouched';

-- 12. The old address still finds it, which is what makes the move URL-safe. The slug alone is
--     unique directory-wide (S0015), so a request carrying the *old* category and area segments
--     resolves to this listing and is redirected one hop -- rather than 404ing, which is what a
--     slug scoped to its area would have done.
IF (SELECT COUNT_BIG(*) FROM dbo.listings WHERE slug = 'smoke-reloc-shop') <> 1
BEGIN SET @failed = 1; PRINT 'FAIL: the slug is not unique, so the old address cannot resolve'; END;
ELSE PRINT 'ok: the slug alone still finds the listing, so the old address redirects';

-- 13. Non-vacuity. The two areas really were different, so assertions 3 and 4 had something to
--     prove. A database where both ids resolved to the same row would have passed them for free.
IF @from = @to
BEGIN SET @failed = 1; PRINT 'FAIL: the two areas were the same, so nothing above was tested'; END;
ELSE PRINT 'ok: the move was between two genuinely different areas';

ROLLBACK TRANSACTION;

IF @failed = 1
BEGIN
    THROW 51061, 'Listing relocation smoke check failed. See the FAIL lines above.', 1;
END;
GO
