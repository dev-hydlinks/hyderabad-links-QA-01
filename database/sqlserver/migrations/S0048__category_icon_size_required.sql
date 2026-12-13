-- S0048: an uploaded category icon may not be recorded without its size.
--
-- Purely additive: one new CHECK constraint on two columns S0047 added. Nothing is altered or
-- dropped, so there is no `approved-destructive` marker to give, and there is no DML.
--
-- ------------------------------------------------------------------ what S0047 got wrong
-- S0047 meant to say "both columns or neither", and wrote:
--
--     (icon_storage_key IS NULL AND icon_byte_size IS NULL)
--     OR (icon_storage_key IS NOT NULL AND LEN(icon_storage_key) > 0
--         AND icon_byte_size BETWEEN 1 AND 102400)
--
-- That refuses a size with no key, and it refuses a size outside the limit. It does **not** refuse
-- a key with no size, and the reason is three-valued logic: with `icon_byte_size` NULL, `BETWEEN 1
-- AND 102400` is UNKNOWN rather than false, so the second branch is UNKNOWN, the whole predicate is
-- `FALSE OR UNKNOWN` = UNKNOWN -- and a CHECK constraint **accepts** UNKNOWN. It only rejects FALSE.
--
-- `database/sqlserver/checks/category_icon_image.sql` found this, which is the entire argument for
-- asserting a constraint against a real database rather than reading it and agreeing with oneself.
--
-- ------------------------------------------------------------------ why it matters
-- `categories.icon_byte_size` is not for display. Replacing or removing an icon has to take the old
-- object's bytes back off `dbo.media_storage_account` (S0045), and the row is the only honest source
-- for that number. A key with no size is an object whose bytes can never be given back: the ledger
-- drifts upward with every replacement until the cap starts refusing real uploads, and nothing on
-- any screen says why.
--
-- ------------------------------------------------------------------ why a second constraint
-- Forward-only. Correcting S0047 in place would leave this database with the predicate it was
-- actually given and a fresh one with a different predicate under the same migration name, which is
-- the drift that forward-only migrations exist to prevent. So S0047 stands as applied and this adds
-- what it missed. The two together say what one should have.
--
-- `IS NOT NULL` rather than another comparison, deliberately: it is one of the few predicates that
-- cannot itself be UNKNOWN, which is the trap being closed.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.categories', 'icon_storage_key') IS NOT NULL
   AND COL_LENGTH('dbo.categories', 'icon_byte_size') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.check_constraints
                   WHERE name = 'categories_icon_size_required_check'
                     AND parent_object_id = OBJECT_ID('dbo.categories'))
BEGIN
    ALTER TABLE dbo.categories WITH CHECK
        ADD CONSTRAINT categories_icon_size_required_check CHECK (
            icon_storage_key IS NULL OR icon_byte_size IS NOT NULL
        );
END;
GO
