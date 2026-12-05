-- The slug registry and the slug history: the two tables the city-first URL scheme rests on.
-- The transactional part inserts, asserts, and rolls back, so it leaves no data and is safe to
-- re-run.
--
-- Everything here is asserted against *constraints*, not against application code, which is the
-- whole argument for S0038 existing as a table. A collision has to be a failed INSERT at write
-- time: a check in C# can be forgotten by a new code path, and two concurrent requests can both
-- pass one and then both write.
--
-- Every row this creates is prefixed `urlchk-`, so the check does not depend on the dev database
-- being pristine and cannot collide with another check's rows.
--
-- Run:
--   npm run db:check -- url_slugs

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- S0038 may not be applied yet; this check is then not a failure but a skip. Stated out loud,
-- because a check that silently passes against a missing table is worse than no check.
IF OBJECT_ID('dbo.url_slugs', 'U') IS NULL
BEGIN
    PRINT 'SKIP: dbo.url_slugs does not exist. Apply S0038 first (npm run db:migrate).';
END
ELSE
BEGIN

DECLARE @failed int = 0;
DECLARE @scope nvarchar(140) = 'urlchk-scope';
DECLARE @other nvarchar(140) = 'urlchk-other';

BEGIN TRANSACTION;

/* 1. A slug can be claimed in a scope -- and note that the slug is hyphenated, which is the
      point of this first case rather than incidental. `url_slugs_slug_format` compares against a
      character class, and writing that class with the hyphen last makes it reject every hyphenated
      slug: 12 of 103 localities and 120 of 158 categories on the QA database, every one of them
      correct. This is the assertion that catches it, and it was written before the migration was
      run and not executed, which is why the migration found out instead. */
BEGIN TRY
    INSERT INTO dbo.url_slugs (scope, slug, kind, entity_id)
    VALUES (@scope, 'urlchk-alwal', 'locality', 1);
    PRINT 'ok: a slug can be claimed in a scope';
END TRY
BEGIN CATCH
    SET @failed = @failed + 1;
    PRINT 'FAIL: claiming a slug was refused: ' + ERROR_MESSAGE();
END CATCH

-- 2. The same slug cannot be claimed twice in one scope, whatever kind asks for it.
--    This is the guarantee. A locality and a subcategory are both one segment under the city and
--    nothing in the path says which is which, so the second claim has to fail here rather than
--    produce two things answering to one address.
BEGIN TRY
    INSERT INTO dbo.url_slugs (scope, slug, kind, entity_id)
    VALUES (@scope, 'urlchk-alwal', 'subcategory', 2);
    SET @failed = @failed + 1;
    PRINT 'FAIL: a second claim on the same slug in the same scope was accepted';
END TRY
BEGIN CATCH
    PRINT 'ok: a locality and a subcategory cannot share a slug in one city';
END CATCH

-- 3. The same word in a different scope is fine, and must be: two cities may each have an Alwal,
--    and `/hyderabad/alwal` and `/secunderabad/alwal` are different pages.
BEGIN TRY
    INSERT INTO dbo.url_slugs (scope, slug, kind, entity_id)
    VALUES (@other, 'urlchk-alwal', 'locality', 3);
    PRINT 'ok: the same slug in another scope is allowed';
END TRY
BEGIN CATCH
    SET @failed = @failed + 1;
    PRINT 'FAIL: the same slug in another scope was refused: ' + ERROR_MESSAGE();
END CATCH

-- 4. A reserved word carries no entity, and everything else must carry one. The pair is what stops
--    a `reserved` row pointing at a row that does not exist, and a `locality` row pointing at
--    nothing.
BEGIN TRY
    INSERT INTO dbo.url_slugs (scope, slug, kind, entity_id)
    VALUES (@scope, 'urlchk-reserved', 'reserved', NULL);
    PRINT 'ok: a reserved word is registered without an entity';
END TRY
BEGIN CATCH
    SET @failed = @failed + 1;
    PRINT 'FAIL: a reserved word with no entity was refused: ' + ERROR_MESSAGE();
END CATCH

BEGIN TRY
    INSERT INTO dbo.url_slugs (scope, slug, kind, entity_id)
    VALUES (@scope, 'urlchk-orphan', 'locality', NULL);
    SET @failed = @failed + 1;
    PRINT 'FAIL: a locality claim with no entity_id was accepted';
END TRY
BEGIN CATCH
    PRINT 'ok: only a reserved word may have no entity';
END CATCH

-- 5. A kind the resolver has never heard of is refused. The resolver has one branch per kind, so an
--    unknown one falls through to a 404 on a page that exists.
BEGIN TRY
    INSERT INTO dbo.url_slugs (scope, slug, kind, entity_id)
    VALUES (@scope, 'urlchk-unknown-kind', 'neighbourhood', 4);
    SET @failed = @failed + 1;
    PRINT 'FAIL: an unknown kind was accepted';
END TRY
BEGIN CATCH
    PRINT 'ok: only the six known kinds are accepted';
END CATCH

-- 6. The slug format. Upper case and spaces are what a person types into the admin panel's name
--    field, and a slug derived without lowercasing or hyphenating would be a URL that only works
--    when it is typed exactly right.
BEGIN TRY
    INSERT INTO dbo.url_slugs (scope, slug, kind, entity_id)
    VALUES (@scope, 'Urlchk-Mixed-Case', 'locality', 5);
    SET @failed = @failed + 1;
    PRINT 'FAIL: an upper-case slug was accepted';
END TRY
BEGIN CATCH
    PRINT 'ok: a slug must be lower case';
END CATCH

BEGIN TRY
    INSERT INTO dbo.url_slugs (scope, slug, kind, entity_id)
    VALUES (@scope, 'urlchk has a space', 'locality', 6);
    SET @failed = @failed + 1;
    PRINT 'FAIL: a slug containing a space was accepted';
END TRY
BEGIN CATCH
    PRINT 'ok: a slug may not contain a space';
END CATCH

-- 7. Releasing a slug frees it, so a deleted area's name can be reused.
DELETE FROM dbo.url_slugs WHERE scope = @scope AND slug = 'urlchk-alwal';
BEGIN TRY
    INSERT INTO dbo.url_slugs (scope, slug, kind, entity_id)
    VALUES (@scope, 'urlchk-alwal', 'subcategory', 7);
    PRINT 'ok: a released slug can be claimed by something else';
END TRY
BEGIN CATCH
    SET @failed = @failed + 1;
    PRINT 'FAIL: a released slug stayed claimed: ' + ERROR_MESSAGE();
END CATCH

-- ------------------------------------------------------------------ the history table
-- dbo.slug_history has existed since S0001 and was dead until the city-first work. What is new is
-- that something reads and writes it, so its one constraint is worth asserting.

-- 8. A retired slug is recorded once per (entity_type, scope_key, old_slug).
BEGIN TRY
    INSERT INTO dbo.slug_history (entity_type, entity_id, scope_key, old_slug)
    VALUES ('locality', 901, 'urlchk-city', 'urlchk-beeramguda-old');
    PRINT 'ok: a retired slug is recorded';
END TRY
BEGIN CATCH
    SET @failed = @failed + 1;
    PRINT 'FAIL: recording a retired slug was refused: ' + ERROR_MESSAGE();
END CATCH

-- 9. And only once. Two rows for one old slug in one scope would be two claimants, which the
--    resolver reads as "no verified identity" and answers 404 for -- so a redirect that used to
--    work would stop working, silently, because of a duplicate write.
BEGIN TRY
    INSERT INTO dbo.slug_history (entity_type, entity_id, scope_key, old_slug)
    VALUES ('locality', 902, 'urlchk-city', 'urlchk-beeramguda-old');
    SET @failed = @failed + 1;
    PRINT 'FAIL: two owners were recorded for one retired slug';
END TRY
BEGIN CATCH
    PRINT 'ok: a retired slug has exactly one owner in its scope';
END CATCH

-- 10. The same word retired in another scope is a different row, as it must be: two cities may each
--     have renamed an area of the same name.
BEGIN TRY
    INSERT INTO dbo.slug_history (entity_type, entity_id, scope_key, old_slug)
    VALUES ('locality', 903, 'urlchk-other-city', 'urlchk-beeramguda-old');
    PRINT 'ok: the same retired slug in another scope is a separate row';
END TRY
BEGIN CATCH
    SET @failed = @failed + 1;
    PRINT 'FAIL: the same retired slug in another scope was refused: ' + ERROR_MESSAGE();
END CATCH

-- 11. A listing's history is scoped globally, because a listing slug is unique directory-wide
--     (S0015). The empty scope_key default is what expresses that.
BEGIN TRY
    INSERT INTO dbo.slug_history (entity_type, entity_id, old_slug)
    VALUES ('listing', 904, 'urlchk-old-business-name');
    IF (SELECT scope_key FROM dbo.slug_history
        WHERE entity_type = 'listing' AND old_slug = 'urlchk-old-business-name') = ''
        PRINT 'ok: a listing''s retired slug is scoped globally';
    ELSE
    BEGIN
        SET @failed = @failed + 1;
        PRINT 'FAIL: a listing''s retired slug was given a scope';
    END
END TRY
BEGIN CATCH
    SET @failed = @failed + 1;
    PRINT 'FAIL: recording a listing''s retired slug was refused: ' + ERROR_MESSAGE();
END CATCH

-- 12. An entity type the resolver cannot look up is refused. There is one lookup per type, and a
--     history row of an unknown type would be a redirect nothing could ever follow.
BEGIN TRY
    INSERT INTO dbo.slug_history (entity_type, entity_id, old_slug)
    VALUES ('segment', 905, 'urlchk-unknown-type');
    SET @failed = @failed + 1;
    PRINT 'FAIL: an unknown entity_type was accepted into slug_history';
END TRY
BEGIN CATCH
    PRINT 'ok: slug_history accepts only the four types the resolver can look up';
END CATCH

-- 13. Looking a retired slug up is a three-column seek on slug_history_unique, which is why S0038
--     adds no index of its own for it. Asserted by reading the catalogue rather than a plan: the
--     claim is about the index existing and covering those columns in that order.
IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes i
    JOIN sys.index_columns ic1 ON ic1.object_id = i.object_id AND ic1.index_id = i.index_id AND ic1.key_ordinal = 1
    JOIN sys.index_columns ic2 ON ic2.object_id = i.object_id AND ic2.index_id = i.index_id AND ic2.key_ordinal = 2
    JOIN sys.index_columns ic3 ON ic3.object_id = i.object_id AND ic3.index_id = i.index_id AND ic3.key_ordinal = 3
    JOIN sys.columns c1 ON c1.object_id = ic1.object_id AND c1.column_id = ic1.column_id
    JOIN sys.columns c2 ON c2.object_id = ic2.object_id AND c2.column_id = ic2.column_id
    JOIN sys.columns c3 ON c3.object_id = ic3.object_id AND c3.column_id = ic3.column_id
    WHERE i.object_id = OBJECT_ID('dbo.slug_history')
      AND i.is_unique = 1
      AND c1.name = 'entity_type' AND c2.name = 'scope_key' AND c3.name = 'old_slug')
BEGIN
    SET @failed = @failed + 1;
    PRINT 'FAIL: slug_history has no unique index on (entity_type, scope_key, old_slug)';
END
ELSE PRINT 'ok: a retired slug is found by an exact three-column seek';

ROLLBACK TRANSACTION;

IF @failed > 0
BEGIN
    DECLARE @message nvarchar(200) = CAST(@failed AS nvarchar(10)) + ' url_slugs check(s) failed.';
    THROW 51038, @message, 1;
END
PRINT 'url_slugs: all checks passed.';

END;
GO
