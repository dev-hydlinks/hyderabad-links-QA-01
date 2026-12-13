-- S0049: the contact person a visitor should ask for -- name, number and role.
--
-- Purely additive: three nullable columns on `dbo.listings` and one CHECK. Nothing is altered or
-- dropped, so there is no `approved-destructive` marker to give, and there is no DML.
--
-- ------------------------------------------------------------------ what this is for
-- A directory entry gives a business's own number. What it did not give is a person: who picks up,
-- what they do there, and the number to reach *them* on. An owner asked for it, and asked for it to
-- be typed in rather than inferred from the account -- the person who registers a business is often
-- not the person a customer should ask for.
--
-- ------------------------------------------------------------------ why not `managed_by`
-- `listings.managed_by` (S0041) already names a person, and it is deliberately left alone. It is a
-- Verified-plan field: gated in the public SELECT, dropped on create, preserved on an unverified
-- save, and pinned on all four surfaces by `scripts/check-managed-by.test.mjs`. The contact person
-- is asked of **every** listing on **every** plan, so making it that column would have meant either
-- ungating a thing the Verified plan sells or asking a free owner for a name that is then never
-- published. Three columns of its own cost nothing and keep both rules honest.
--
-- The public page shows one or the other, not both: when a listing has a contact name, that block
-- replaces the "Managed by" line rather than sitting beside it.
--
-- ------------------------------------------------------------------ the shapes
--   contact_name   nvarchar(120)  same width as `managed_by`, for the same kind of value.
--   contact_phone  nvarchar(20)   same width as `phone_primary`, so a number that is acceptable
--                                 as the business's is acceptable as the person's.
--   contact_role   nvarchar(60)   "Owner", "Manager", "Front desk". A label, not a sentence.
--
-- The CHECK refuses a blank string in any of the three. NULL means "not given"; '' is the same
-- thing said twice, and two spellings of absent is what makes a renderer need two tests.
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.listings', 'contact_name') IS NULL
BEGIN
    ALTER TABLE dbo.listings ADD contact_name nvarchar(120) NULL;
END;
GO

IF COL_LENGTH('dbo.listings', 'contact_phone') IS NULL
BEGIN
    ALTER TABLE dbo.listings ADD contact_phone nvarchar(20) NULL;
END;
GO

IF COL_LENGTH('dbo.listings', 'contact_role') IS NULL
BEGIN
    ALTER TABLE dbo.listings ADD contact_role nvarchar(60) NULL;
END;
GO

IF COL_LENGTH('dbo.listings', 'contact_name') IS NOT NULL
   AND COL_LENGTH('dbo.listings', 'contact_phone') IS NOT NULL
   AND COL_LENGTH('dbo.listings', 'contact_role') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.check_constraints
                   WHERE name = 'listings_contact_person_not_blank'
                     AND parent_object_id = OBJECT_ID('dbo.listings'))
BEGIN
    ALTER TABLE dbo.listings WITH CHECK
        ADD CONSTRAINT listings_contact_person_not_blank CHECK (
            (contact_name  IS NULL OR LEN(LTRIM(RTRIM(contact_name)))  > 0)
        AND (contact_phone IS NULL OR LEN(LTRIM(RTRIM(contact_phone))) > 0)
        AND (contact_role  IS NULL OR LEN(LTRIM(RTRIM(contact_role)))  > 0)
        );
END;
GO

IF COL_LENGTH('dbo.listings', 'contact_name') IS NULL
   OR COL_LENGTH('dbo.listings', 'contact_phone') IS NULL
   OR COL_LENGTH('dbo.listings', 'contact_role') IS NULL
BEGIN
    THROW 50049, 'S0049 did not leave listings.contact_name, contact_phone and contact_role in place.', 1;
END;
GO

PRINT 'S0049: listings carry a contact person -- name, number and role.';
GO
