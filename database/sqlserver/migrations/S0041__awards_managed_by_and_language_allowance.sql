-- S0041: what the Verified plan buys, finished -- award images with their own headings, a named
-- contact, and the languages list behind the plan. Plus the banner allowance at four.
--
-- ------------------------------------------------------------------ what this adds
--   * `award` as a fourth media kind, with `plans.award_limit` (Free 0, Verified 2) and its own
--     slot in `listing_visible_media`. Its quota is separate from the photo quota by construction:
--     the view ranks PARTITION BY (listing_id, kind) and compares each kind against its own
--     column, so four banners and two awards can never borrow from one another.
--   * `listing_media.label`, the heading an award carries. Nullable, because a logo, a photo and a
--     video do not have one and every existing row is one of those three.
--   * `listings.managed_by`, the person a visitor is told to ask for. A Verified field, gated in
--     the API where the plan is read, not here -- the column itself has no opinion, the same
--     reasoning that put the link-label rule in `OwnerLinkEndpoints` (S0029).
--   * `plans.language_limit` (Free 0, Verified 12). Offerings and amenities stay free on every
--     plan: they describe the premises, and `listing_attributes` holds all three kinds in one
--     table, so the allowance is per kind rather than per table.
--
-- The banner allowance moves from five to four. Nothing is deleted by that: `listing_visible_media`
-- applies the allowance at read time (D10), so a listing already showing five keeps all five rows
-- and hides the fifth, in the owner's own order, and it comes back if the number is ever raised.
--
-- ------------------------------------------------------------------ no rows are touched
-- There is no DML in this script apart from `dbo.plans`, and that is asserted at the end: the
-- media, attribute and listing row counts are fingerprinted before and compared after. The new
-- columns are all nullable or defaulted, so every existing row is already valid.
--
-- `plans.award_limit` and `plans.language_limit` are added with a default of 0, so Free and
-- Verified alike start with no allowance and nothing changes shape until `R004_plans.sql` sets the
-- Verified numbers -- the pattern S0020 set, and for its reason: a migration that silently granted
-- an allowance would change what a listing shows the moment it ran.
--
-- ------------------------------------------------------------------ the entitlements view
-- Re-stated in full, because `CREATE OR ALTER VIEW` replaces the whole definition. Two things have
-- to be right about that and neither is obvious from the file being replaced:
--
--   * **S0020's two columns go back in.** `faq_limit` and `content_section_limit` were added by
--     S0020, kept deliberately by S0029, and dropped by S0034, which re-stated the view from
--     S0009's text to add its staging join. Six readers still select them --
--     `OwnerListingContentEndpoints`, `SuperAdminListingContentEndpoints`,
--     `dbo.listing_visible_faqs` and `dbo.listing_visible_content`. On the live QA database they
--     are present, restored out-of-band on 2026-11-25; in this repository they are not, so a
--     database built from these migrations has never been able to serve the owner's About screen.
--     This fixes that as a side effect of having to re-state the view at all.
--   * **S0034's staging join stays.** The `OUTER APPLY` matches on
--     `COALESCE(li.staged_for_listing_id, li.id)`, so a staged copy of a published listing inherits
--     its parent's subscription. Copying S0029's version wholesale -- the "good" one in this
--     repository -- would drop that and make every staged copy of a Verified listing read as Free,
--     which is the regression this comment exists to prevent.
--
-- ------------------------------------------------------------------ how the CHECK is replaced
-- `listing_media_kind_check` allows three kinds and has to allow four, which means dropping it.
-- Found in `sys.check_constraints` by its definition and dropped through QUOTENAME rather than by
-- name: decision D57, because production carries server-generated names for objects these scripts
-- created and a literal `DROP CONSTRAINT` has already failed there once. A loop, not a single drop,
-- because there could be more than one and dropping "the first one found" would leave the rest in
-- force. The same form `check-migrations.mjs` requires from S0030 onward.
--
-- No row can violate the new constraint, because it is strictly wider than the old one. It is added
-- `WITH CHECK` anyway, so the claim is verified rather than asserted.
--
-- approved-destructive: listing_media_kind_check is dropped and replaced with a strictly wider one
-- that also allows 'award'. No row is deleted, and no existing row can fail the new constraint.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- ------------------------------------------------------------------ 0. what must survive unchanged
/* Counted before anything happens and compared at the end. The only DML in this script is against
   dbo.plans; if a future edit adds some elsewhere, these are what catch it. */
IF OBJECT_ID('tempdb..#s0041_before') IS NOT NULL DROP TABLE #s0041_before;
SELECT
    (SELECT COUNT_BIG(*) FROM dbo.listing_media) AS media_count,
    (SELECT COUNT_BIG(*) FROM dbo.listing_attributes) AS attribute_count,
    (SELECT COUNT_BIG(*) FROM dbo.listings) AS listing_count,
    /* A fingerprint of every media row's kind and position, which is the half of "nothing moved"
       that a count cannot see. */
    (SELECT CHECKSUM_AGG(CHECKSUM(id, listing_id, kind, sort_order)) FROM dbo.listing_media)
        AS media_fingerprint
INTO #s0041_before;
GO

-- ------------------------------------------------------------------ 1. the allowances
IF COL_LENGTH('dbo.plans', 'award_limit') IS NULL
BEGIN
    ALTER TABLE dbo.plans ADD award_limit int NOT NULL
        CONSTRAINT plans_award_limit_default DEFAULT 0;
END
GO

IF COL_LENGTH('dbo.plans', 'language_limit') IS NULL
BEGIN
    ALTER TABLE dbo.plans ADD language_limit int NOT NULL
        CONSTRAINT plans_language_limit_default DEFAULT 0;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
               WHERE parent_object_id = OBJECT_ID('dbo.plans')
                 AND name = 'plans_award_language_limits_not_negative')
BEGIN
    ALTER TABLE dbo.plans WITH CHECK ADD CONSTRAINT plans_award_language_limits_not_negative
        CHECK (award_limit >= 0 AND language_limit >= 0);
END
GO

/* The banner allowance, which is the `photo` kind under the name the owner screens now give it.
   Four, not five (owner's instruction). `R004_plans.sql` carries the same number and re-runs after
   every migrate, so changing it here without changing that file would be undone seconds later in
   the same command -- which is exactly what happened to S0029. */
UPDATE dbo.plans
SET photo_limit = 4,
    updated_at = SYSDATETIMEOFFSET()
WHERE slug = 'verified' AND photo_limit <> 4;
GO

/* The whole paid row, asserted rather than assumed, in the style S0016 and S0029 set: this is what
   the tier is defined by, and a wrong number here is a promise broken on a page somebody paid for.
   award_limit and language_limit are not checked -- they are still 0 at this point, by design, and
   R004 is what sets them. */
IF NOT EXISTS (
    SELECT 1 FROM dbo.plans
    WHERE slug = 'verified'
      AND price_paise = 39900
      AND photo_limit = 4
      AND video_limit = 1
      AND logo_limit = 1
      AND grants_verified_badge = 1
      AND is_active = 1
)
BEGIN
    THROW 50410, 'S0041: the verified plan row is not as expected after the update. Inspect dbo.plans before retrying.', 1;
END;
GO

-- ------------------------------------------------------------------ 2. the award heading
/* Nullable and untyped by kind. A CHECK requiring a label on an award and forbidding one elsewhere
   was considered and left out: the API decides which kinds carry a heading, the same way it decides
   who may name a link, and a constraint here would have to be dropped and rebuilt the next time a
   kind gains one. 120 characters because that is what the owner form offers. */
IF COL_LENGTH('dbo.listing_media', 'label') IS NULL
BEGIN
    ALTER TABLE dbo.listing_media ADD label nvarchar(120) NULL;
END
GO

-- ------------------------------------------------------------------ 3. the award media kind
DECLARE @kindCheck sysname;

WHILE EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.listing_media')
      AND definition LIKE '%kind%'
      AND name <> 'listing_media_kind_check_v2')
BEGIN
    SET @kindCheck = (
        SELECT TOP (1) name FROM sys.check_constraints
        WHERE parent_object_id = OBJECT_ID('dbo.listing_media')
          AND definition LIKE '%kind%'
          AND name <> 'listing_media_kind_check_v2');

    PRINT 'S0041: dropping CHECK ' + @kindCheck + ' on dbo.listing_media.';
    DECLARE @dropKindCheck nvarchar(400) =
        N'ALTER TABLE dbo.listing_media DROP CONSTRAINT ' + QUOTENAME(@kindCheck) + N';';
    EXEC sp_executesql @dropKindCheck;
END;
GO

/* A new name rather than the old one, so the loop above has something to stop on and so a reader
   can tell at a glance which version of the rule a database holds. */
IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.listing_media') AND name = 'listing_media_kind_check_v2')
BEGIN
    ALTER TABLE dbo.listing_media WITH CHECK
        ADD CONSTRAINT listing_media_kind_check_v2
            CHECK (kind IN ('logo', 'photo', 'video', 'award'));
END
GO

-- ------------------------------------------------------------------ 4. the named contact
/* Who to ask for. Free-text and nullable: it is a person's name or a role ("the manager"), not a
   reference to anything. Gated on the plan in the API, not here. */
IF COL_LENGTH('dbo.listings', 'managed_by') IS NULL
BEGIN
    ALTER TABLE dbo.listings ADD managed_by nvarchar(120) NULL;
END
GO

-- ------------------------------------------------------------------ 5. the entitlements view
/* Read the long note at the top of this file before editing this. Every column S0020 and S0029
   produced keeps its name, position and meaning; `award_limit` and `language_limit` are added at
   the end; and the `OUTER APPLY` keeps S0034's COALESCE so a staged copy inherits its parent's
   subscription.

   Every object is `dbo.`-qualified, as S0020 and S0029 do. An unqualified name in a view binds to
   the creating login's default schema, and this database is a shared host where exactly that has
   already put rows in the wrong table. */
CREATE OR ALTER VIEW dbo.listing_entitlements
AS
SELECT
    li.id                                        AS listing_id,
    COALESCE(sub.plan_slug, 'free')              AS effective_plan_slug,
    p.name                                       AS effective_plan_name,
    p.photo_limit,
    p.video_limit,
    p.logo_limit,
    p.media_limits_confirmed,
    p.grants_verified_badge                      AS is_verified,
    /* Unlimited, on every plan, since S0029. What the paid plan buys is naming the links rather
       than having them, and that rule lives in the API because it is about who may write a label.
       Kept as a column rather than removed so the view's shape is stable for its readers. */
    CAST(NULL AS int)                            AS link_limit,
    sub.expires_at                               AS paid_until,
    li.plan_slug                                 AS subscribed_plan_slug,
    -- Added in S0020, dropped by S0034, restored here. See the note at the top of this file.
    p.faq_limit,
    p.content_section_limit,
    -- New in S0041.
    p.award_limit,
    p.language_limit
FROM dbo.listings li
OUTER APPLY (
    SELECT TOP (1) s.plan_slug, s.expires_at
    FROM dbo.subscriptions s
    /* S0034: a staged copy of a published listing reads its parent's subscription, because the
       copy is an edit of that listing rather than a listing of its own. */
    WHERE s.listing_id = COALESCE(li.staged_for_listing_id, li.id)
      AND s.status = 'active'
      AND s.starts_at <= SYSDATETIMEOFFSET()
      AND s.expires_at > SYSDATETIMEOFFSET()
    ORDER BY s.expires_at DESC
) sub
JOIN dbo.plans p ON p.slug = COALESCE(sub.plan_slug, 'free');
GO

-- ------------------------------------------------------------------ 6. what is visible right now
/* The same view S0012 created, with one arm added to the CASE. The `ELSE 0` stays: a kind the plans
   say nothing about shows nothing rather than everything, which is what made adding 'award' safe to
   do in two steps rather than one. */
CREATE OR ALTER VIEW dbo.listing_visible_media
AS
WITH ranked AS (
    SELECT
        m.listing_id,
        m.kind,
        m.storage_key,
        m.label,
        m.width,
        m.height,
        m.sort_order,
        m.id,
        ROW_NUMBER() OVER (
            PARTITION BY m.listing_id, m.kind
            ORDER BY m.sort_order, m.id) AS rank_in_kind
    FROM dbo.listing_media m
    -- is_hidden stays in force. It is a moderator's or an owner's deliberate "do not show this
    -- one", which is a different question from how many the plan allows.
    WHERE m.is_hidden = 0
)
SELECT
    r.listing_id,
    r.kind,
    r.storage_key,
    r.label,
    r.width,
    r.height,
    r.sort_order,
    r.id
FROM ranked r
JOIN dbo.listing_entitlements e ON e.listing_id = r.listing_id
WHERE r.rank_in_kind <= CASE r.kind
                            WHEN 'logo' THEN e.logo_limit
                            WHEN 'photo' THEN e.photo_limit
                            WHEN 'video' THEN e.video_limit
                            WHEN 'award' THEN e.award_limit
                            ELSE 0
                        END;
GO

-- ------------------------------------------------------------------ 7. the visible languages
/* Offerings and amenities are free on every plan and are read straight from the table. Languages
   are not, from here on, so they need the same read-time allowance the media and the FAQs have:
   ranked in the owner's own order and cut at what the plan allows this instant. A lapse hides them
   and a renewal brings them back, with nothing deleted and no job to run (D10).

   Only the `language` kind passes through the ranked branch. The other two are UNION ALLed in
   unranked, so this view is the one place a caller needs to read for all three. */
CREATE OR ALTER VIEW dbo.listing_visible_attributes
AS
SELECT a.id, a.listing_id, a.kind, a.label, a.sort_order
FROM dbo.listing_attributes a
WHERE a.kind <> 'language'
UNION ALL
SELECT r.id, r.listing_id, r.kind, r.label, r.sort_order
FROM (
    SELECT a.*,
           ROW_NUMBER() OVER (PARTITION BY a.listing_id ORDER BY a.sort_order, a.id) AS rank_in_listing
    FROM dbo.listing_attributes a
    WHERE a.kind = 'language'
) r
JOIN dbo.listing_entitlements e ON e.listing_id = r.listing_id
WHERE r.rank_in_listing <= e.language_limit;
GO

-- ------------------------------------------------------------------ 8. post-conditions
/* Replacing a view the whole API reads, and dropping a constraint the media feature depends on,
   are the two risky steps in this file. Both are checked rather than assumed, in the style S0020
   and S0029 set. */

-- 8a. Every new column exists.
IF COL_LENGTH('dbo.plans', 'award_limit') IS NULL
   OR COL_LENGTH('dbo.plans', 'language_limit') IS NULL
   OR COL_LENGTH('dbo.listing_media', 'label') IS NULL
   OR COL_LENGTH('dbo.listings', 'managed_by') IS NULL
BEGIN
    THROW 50411, 'S0041 did not add every column it declares.', 1;
END
GO

-- 8b. The entitlements view still answers for every listing.
IF (SELECT COUNT_BIG(*) FROM dbo.listing_entitlements) <> (SELECT COUNT_BIG(*) FROM dbo.listings)
BEGIN
    THROW 50412, 'S0041: listing_entitlements no longer returns one row per listing.', 1;
END
GO

-- 8c. Every column its readers select still exists, by name, against the view's own metadata --
--     including the two S0034 dropped, which is the half of this script that is a repair.
IF EXISTS (
    SELECT required.name
    FROM (VALUES
        ('listing_id'), ('effective_plan_slug'), ('effective_plan_name'),
        ('photo_limit'), ('video_limit'), ('logo_limit'), ('media_limits_confirmed'),
        ('is_verified'), ('link_limit'), ('paid_until'), ('subscribed_plan_slug'),
        ('faq_limit'), ('content_section_limit'), ('award_limit'), ('language_limit')
    ) AS required(name)
    WHERE NOT EXISTS (
        SELECT 1 FROM sys.columns
        WHERE object_id = OBJECT_ID('dbo.listing_entitlements') AND sys.columns.name = required.name))
BEGIN
    THROW 50413, 'S0041: listing_entitlements is missing a column its readers select.', 1;
END
GO

-- 8d. The staging join survived. A staged copy of a Verified listing must not read as Free, and a
--     view that lost this clause would be wrong in a way nothing else here would notice.
IF NOT EXISTS (
    SELECT 1 FROM sys.sql_modules
    WHERE object_id = OBJECT_ID('dbo.listing_entitlements')
      AND definition LIKE '%staged_for_listing_id%')
BEGIN
    THROW 50414, 'S0041: listing_entitlements lost S0034''s staged_for_listing_id join.', 1;
END
GO

-- 8e. The kind CHECK really does allow four kinds now, and really is still a constraint.
IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.listing_media')
      AND name = 'listing_media_kind_check_v2'
      AND definition LIKE '%award%')
BEGIN
    THROW 50415, 'S0041: listing_media_kind_check_v2 is missing or does not allow award.', 1;
END
GO

-- 8f. And the old three-kind one is gone, so an award insert cannot be refused by a survivor.
IF EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.listing_media')
      AND definition LIKE '%kind%'
      AND name <> 'listing_media_kind_check_v2')
BEGIN
    THROW 50416, 'S0041: an older CHECK on listing_media.kind survived; award uploads would fail.', 1;
END
GO

-- 8g. Nothing was added, removed or moved outside dbo.plans.
IF (SELECT media_count FROM #s0041_before) <> (SELECT COUNT_BIG(*) FROM dbo.listing_media)
   OR (SELECT attribute_count FROM #s0041_before) <> (SELECT COUNT_BIG(*) FROM dbo.listing_attributes)
   OR (SELECT listing_count FROM #s0041_before) <> (SELECT COUNT_BIG(*) FROM dbo.listings)
BEGIN
    THROW 50417, 'S0041: a row count changed. This script must not touch rows outside dbo.plans.', 1;
END
GO

IF (SELECT media_fingerprint FROM #s0041_before)
   <> (SELECT CHECKSUM_AGG(CHECKSUM(id, listing_id, kind, sort_order)) FROM dbo.listing_media)
   OR ((SELECT media_fingerprint FROM #s0041_before) IS NULL
       AND (SELECT CHECKSUM_AGG(CHECKSUM(id, listing_id, kind, sort_order)) FROM dbo.listing_media) IS NOT NULL)
BEGIN
    THROW 50418, 'S0041: a media row changed kind or position. This script must not touch rows.', 1;
END
GO

DROP TABLE #s0041_before;
GO

PRINT 'S0041: awards, managed_by and the language allowance are in place; banners are capped at 4.';
GO
