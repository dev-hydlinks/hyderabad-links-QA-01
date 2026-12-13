-- S0047: a category may wear an uploaded image instead of one of the drawings.
--
-- Purely additive: two new nullable columns on `dbo.categories` and two CHECK constraints on those
-- columns. No existing table, column, constraint, index or row is altered or dropped, so there is
-- no `approved-destructive` marker to give, and there is no DML at all.
--
-- ------------------------------------------------------------------ what this adds
--   * `categories.icon_storage_key`  NVARCHAR(400) NULL -- the object in the media bucket.
--   * `categories.icon_byte_size`    INT NULL           -- what that object weighs.
--
-- ------------------------------------------------------------------ why the size is stored
-- Not for display. `dbo.media_storage_account` is a ledger of how many bytes this application
-- believes are in the bucket (S0045), and replacing or removing an icon has to take the old
-- object's bytes back off it. The only honest source for that number is the row that recorded it,
-- so it is kept beside the key and the two are constrained to travel together. `media-reconcile`
-- reads the same pair when it compares the ledger against the bucket's real contents.
--
-- ------------------------------------------------------------------ why NOT a listing_media row
-- `dbo.listing_media` is media *of a listing*: every row has a `listing_id`, counts against that
-- listing's plan allowance, and is published through `dbo.listing_visible_media`. A category icon
-- has no listing, no allowance and no visibility rule -- it is one image per category, exactly like
-- `icon_key` is one name per category. Two columns beside that one is the same shape as the thing
-- it extends; a row in a table about listings would need a nullable foreign key and an exemption
-- from every query that reads it.
--
-- ------------------------------------------------------------------ icon_key is not replaced
-- `categories.icon_key` (S0042) stays, and stays first in the order the websites read:
--
--     uploaded image  ->  chosen/backfilled icon_key  ->  the slug's automatic default
--
-- The seventeen rows S0042 backfilled are therefore untouched and the homepage looks the same the
-- moment this runs. Dropping that column would be destructive and is not needed for anything.
--
-- ------------------------------------------------------------------ the 100 KB limit is here too
-- `MediaFile.MaxCategoryIconBytes` is the control: it reads the file's own bytes and refuses
-- anything bigger, and the browser refuses it earlier as a courtesy. This CHECK is the third copy,
-- and it exists because it is the only one that cannot be bypassed by a future endpoint, a script
-- or a hand-written UPDATE. 102400 is 100 x 1024, written out so the number in the constraint is
-- the number in the code.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.categories', 'icon_storage_key') IS NULL
BEGIN
    ALTER TABLE dbo.categories ADD icon_storage_key nvarchar(400) NULL;
END;
GO

IF COL_LENGTH('dbo.categories', 'icon_byte_size') IS NULL
BEGIN
    ALTER TABLE dbo.categories ADD icon_byte_size int NULL;
END;
GO

/* Both columns or neither, and a size that is within the limit when there is one. A key with no
   size would leave the ledger unable to give the bytes back when the icon is replaced, which is how
   a storage account drifts upward until the cap refuses a real upload. */
IF COL_LENGTH('dbo.categories', 'icon_storage_key') IS NOT NULL
   AND COL_LENGTH('dbo.categories', 'icon_byte_size') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.check_constraints
                   WHERE name = 'categories_icon_image_check'
                     AND parent_object_id = OBJECT_ID('dbo.categories'))
BEGIN
    ALTER TABLE dbo.categories WITH CHECK
        ADD CONSTRAINT categories_icon_image_check CHECK (
            (icon_storage_key IS NULL AND icon_byte_size IS NULL)
            OR (icon_storage_key IS NOT NULL
                AND LEN(icon_storage_key) > 0
                AND icon_byte_size BETWEEN 1 AND 102400)
        );
END;
GO

/* The key's shape. `MediaFile.NewCategoryIconKey` builds `categories/<id>/icon/<random>.<ext>` and
   nothing from the uploaded filename reaches it, so this constraint is not what stops a traversal
   -- the key is generated, not accepted. What it stops is an icon pointing at an object that
   belongs to a listing: `media-reconcile` matches objects to rows by key, and a category row
   claiming `listings/41/photo/...` would make a real listing photo look referenced twice. */
IF COL_LENGTH('dbo.categories', 'icon_storage_key') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.check_constraints
                   WHERE name = 'categories_icon_storage_prefix_check'
                     AND parent_object_id = OBJECT_ID('dbo.categories'))
BEGIN
    ALTER TABLE dbo.categories WITH CHECK
        ADD CONSTRAINT categories_icon_storage_prefix_check CHECK (
            icon_storage_key IS NULL OR icon_storage_key LIKE 'categories/%'
        );
END;
GO
