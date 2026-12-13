-- The placeholder slug lifecycle: the database facts that let a placeholder's slug be replaced
-- without a redirect, and that force it to be replaced with a unique one.
-- The transactional part inserts, asserts and rolls back, so it leaves no data and is safe to re-run.
--
-- What this is for. "Add your business" creates a real row before the owner has typed anything, so
-- the row is given `new-<user>-<seconds>` as a slug -- `slug` is NOT NULL and unique directory-wide
-- (S0015), and there is no name yet to derive one from. Nothing replaced it at the first save, so a
-- listing named "Anuraagam" went live at /event-organisers/beeramguda/new-97-219347101 instead of
-- /event-organisers/beeramguda/anuraagam. `StagedListings.ClearPlaceholderAsync` now mints the real
-- slug from the business name before it clears the flag.
--
-- Three database facts carry that fix, and only one of them was asserted anywhere:
--
--   * a placeholder row can never be active, so its slug is never a public address -- which is the
--     whole reason the mint is a first slug rather than a rename, and the whole reason it writes no
--     `dbo.slug_history` row. If this constraint were ever relaxed, the mint would start silently
--     breaking live URLs and `MintPlaceholderSlugAsync` would have to be reconsidered;
--   * the slug can be rewritten while the row is still a placeholder, which is the order the mint
--     relies on -- it finds its row by `is_placeholder = 1`;
--   * a slug another listing already holds is refused, which is what makes
--     `SlugGenerator.NextFree` load-bearing rather than decorative.
--
-- What is deliberately NOT here: deriving a slug from a name. That is
-- `SlugGenerator.FromName` -- transliteration out of Telugu and Devanagari, and a cut at a word
-- boundary -- and re-implementing it in T-SQL would be a second definition of the one string the
-- whole URL scheme is built on. The two would drift. It is unit-tested in
-- `BusinessDirectory.UnitTests/SlugGeneratorTests.cs` and the ordering it depends on is pinned by
-- `scripts/check-placeholder-slug.test.mjs`.
--
-- Run:
--   npm run db:check -- placeholder_slug

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

IF COL_LENGTH('dbo.listings', 'is_placeholder') IS NULL
BEGIN
    PRINT 'FAIL: dbo.listings has no is_placeholder, so S0034 has not run';
    THROW 51470, 'S0034 has not been applied.', 1;
END;
PRINT 'ok: the placeholder column exists';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes
               WHERE name = 'listings_slug_key' AND object_id = OBJECT_ID('dbo.listings') AND is_unique = 1)
BEGIN
    PRINT 'FAIL: dbo.listings (slug) has no unique index, so two businesses can hold one address';
    THROW 51470, 'S0015 has not been applied.', 1;
END;
PRINT 'ok: a listing slug is unique across the whole directory';
GO

DECLARE @failed int = 0;
BEGIN TRANSACTION;

DECLARE @owner bigint, @business bigint, @locality int, @centre geography;
DECLARE @placeholder bigint, @neighbour bigint, @mintedSlug nvarchar(200), @generatedSlug nvarchar(200);

SELECT @locality = id, @centre = center FROM dbo.localities WHERE slug = 'madhapur';

INSERT INTO dbo.users (phone_e164, phone_verified_at, name, email)
VALUES ('+919999904701', SYSDATETIMEOFFSET(), 'Pslug Owner', 'pslug@example.com');
SET @owner = SCOPE_IDENTITY();

INSERT INTO dbo.businesses (name) VALUES ('Pslug Business');
SET @business = SCOPE_IDENTITY();
INSERT INTO dbo.business_members (business_id, user_id, role) VALUES (@business, @owner, 'owner');

-- Another business already holding the slug the placeholder is about to derive. This is what makes
-- the tie real rather than hypothetical.
INSERT INTO dbo.listings (business_id, locality_id, slug, name, location, phone_primary,
                          status, created_by_user_id)
VALUES (@business, @locality, 'pslug-anuraagam', N'Pslug Anuraagam', @centre, '+919999904701',
        'active', @owner);
SET @neighbour = SCOPE_IDENTITY();

-- ------------------------------------------------------------------ the placeholder as created
-- Exactly the shape `StagedListings.GetOrCreatePlaceholderAsync` writes: the prefix, the owner's
-- id, and a count of seconds. Built from @owner, which is a fresh identity, so it cannot collide
-- with a row this check did not create.
SET @generatedSlug = CONCAT('new-', CAST(@owner AS varchar(20)), '-219347101');

INSERT INTO dbo.listings (business_id, locality_id, slug, name, location, phone_primary,
                          status, source, created_by_user_id, is_placeholder)
VALUES (@business, @locality, @generatedSlug, N'New business', @centre, '+919999904701',
        'draft', 'owner', @owner, 1);
SET @placeholder = SCOPE_IDENTITY();
PRINT 'ok: a placeholder listing is created with a generated slug and a placeholder name';

-- 1. The fact the whole fix rests on: this row cannot be public, so its slug is not an address.
BEGIN TRY
    UPDATE dbo.listings SET status = 'active' WHERE id = @placeholder;
    SET @failed = @failed + 1;
    PRINT 'FAIL: a placeholder listing was made active, so its generated slug IS a public address';
END TRY
BEGIN CATCH
    PRINT 'ok: a placeholder listing can never be active, so its generated slug was never public';
END CATCH

-- 2. A slug another listing holds is refused. Without NextFree the mint would fail here, loudly,
--    rather than hand two businesses one address.
BEGIN TRY
    UPDATE dbo.listings SET slug = 'pslug-anuraagam' WHERE id = @placeholder;
    SET @failed = @failed + 1;
    PRINT 'FAIL: two listings were allowed to hold the slug pslug-anuraagam';
END TRY
BEGIN CATCH
    PRINT 'ok: a slug another listing already holds is refused, which is why NextFree exists';
END CATCH

-- 3. The mint itself: the disambiguated slug is written while the row is still a placeholder,
--    which is the order MintPlaceholderSlugAsync depends on to find its row at all.
SET @mintedSlug = 'pslug-anuraagam-2';
UPDATE dbo.listings
SET slug = @mintedSlug, updated_at = SYSDATETIMEOFFSET()
WHERE id = @placeholder AND is_placeholder = 1;

IF @@ROWCOUNT <> 1
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the slug of a row filtered on is_placeholder = 1 could not be rewritten';
END
ELSE
BEGIN
    PRINT 'ok: the slug is rewritten while the row is still a placeholder';
END

-- 4. Then the flag clears, and only then may the listing go live -- carrying the minted slug and
--    not the generated one. This is the sequence an owner's first save performs.
UPDATE dbo.listings SET is_placeholder = 0 WHERE id = @placeholder;
UPDATE dbo.listings SET status = 'active' WHERE id = @placeholder;

IF NOT EXISTS (SELECT 1 FROM dbo.listings
               WHERE id = @placeholder AND status = 'active'
                 AND is_placeholder = 0 AND slug = @mintedSlug)
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the saved listing is not active under its minted slug';
END
ELSE
BEGIN
    PRINT 'ok: the saved listing is public under its minted slug';
END

IF EXISTS (SELECT 1 FROM dbo.listings WHERE id = @placeholder AND slug = @generatedSlug)
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: the listing is still public under the generated placeholder slug -- the Anuraagam defect';
END
ELSE
BEGIN
    PRINT 'ok: the generated placeholder slug is gone';
END

-- 5. No redirect is owed from the generated slug, because it never addressed anything. Asserted so
--    that a future change which starts recording one has to argue with this line.
IF EXISTS (SELECT 1 FROM dbo.slug_history
           WHERE entity_type = 'listing' AND old_slug = @generatedSlug)
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: a slug_history row was recorded for a slug that was never public';
END
ELSE
BEGIN
    PRINT 'ok: no redirect is owed from a slug that was never public';
END

-- 6. The format constraint still refuses anything that is not a slug, which is what stops a name
--    being written into the column raw.
BEGIN TRY
    UPDATE dbo.listings SET slug = N'Anuraagam Events' WHERE id = @placeholder;
    SET @failed = @failed + 1;
    PRINT 'FAIL: a slug with capitals and a space was accepted';
END TRY
BEGIN CATCH
    PRINT 'ok: the slug format constraint refuses anything that is not a slug';
END CATCH

ROLLBACK TRANSACTION;

IF @failed > 0
BEGIN
    DECLARE @message nvarchar(200) = CAST(@failed AS nvarchar(10)) + ' placeholder-slug check(s) failed.';
    THROW 51471, @message, 1;
END
PRINT 'placeholder_slug: all checks passed.';
GO
