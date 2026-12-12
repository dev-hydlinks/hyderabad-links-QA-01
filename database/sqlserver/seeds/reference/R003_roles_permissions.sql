-- Reference seed: admin roles and permissions. Idempotent. Re-running grants any newly added
-- permission to super_admin. Nobody can change their own role (enforced in the application), and the
-- first super_admin is created by a CLI bootstrap.
--
-- **A revoked permission is not granted back.** Both grants below skip any pair recorded in
-- `dbo.role_permission_revocations` (S0043). Without that, this file undid every revocation on the
-- next deployment: "insert unless already present" cannot tell a permission nobody has considered
-- from one a super admin deliberately took away, and it re-granted both. The tombstone is what
-- separates them, so a new permission still reaches an existing role while a revoked one stays
-- gone. Granting one back deletes its tombstone, which the API does in the same transaction.
--
-- This file therefore requires S0043. Seeds run after migrations in the same pass
-- (`MigrationRunner`), so the table is always there by the time this executes.
--
-- Custom roles are untouched by every statement here: each one is keyed on a slug this file names.
-- A role somebody created in the panel is neither modified nor emptied by a deployment.
--
-- The SQL Server counterpart of database/seeds/reference/R003_roles_permissions.sql.

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

INSERT INTO dbo.permissions (code, description)
SELECT v.code, v.description
FROM (VALUES
('listings.view',    'View all listings'),
  ('listings.create',  'Add listings manually'),
  ('listings.edit',    'Edit any listing'),
  ('listings.review',  'Approve or reject listings'),
  ('listings.verify',  'Mark listings verified'),
  ('listings.delete',  'Delete a listing outright'),
  ('listings.alert',   'Send a correction request to a business owner'),
  ('listings.feature', 'Choose which listings appear on the homepage Featured shelf'),
  ('reports.handle',   'Handle abuse reports and reviews'),
  ('users.view',       'View business owner accounts'),
  ('taxonomy.manage',  'Manage categories, subcategories and localities'),
  ('analytics.view',   'View analytics dashboards'),
  ('data.export',      'Use the filter explorer and export CSV'),
  ('plans.manage',     'Manage plans, entitlements and pricing'),
  ('admins.manage',    'Invite admins and manage roles'),
  ('audit.view',       'View the audit log'),
  /* Added by S0021, S0023 and S0025, and repeated here because a migration cannot grant them on a
     database built from nothing: it runs before this seed, when dbo.roles is still empty, so its
     grant matches no role and inserts nothing. The permission rows survived -- those need no role
     -- but nobody held them, which left SEO, the blog and the homepage strip unreachable on every
     fresh database. Descriptions are the migrations' own, word for word. */
  ('seo.manage',       'Edit page titles, descriptions and indexing'),
  ('blog.manage',      'Write and publish blog posts'),
  ('homepage.manage',  'Choose the categories that lead the homepage and edit the scrolling strip'),
  /* S0044. Answering owners who ask us for advertising, promotion, a website or a video. Added
     here rather than in the migration for the reason above: a migration runs before dbo.roles
     exists on a fresh database, so its grant would match nothing. */
  ('services.manage',  'Handle service requests from business owners'),
  /* Correcting the details of a listing that is already on the site, from the admin surface. A
     narrower thing than listings.edit, which stays super-admin only: this one cannot rename a
     business (a staff rename moves the public URL), cannot touch what the Verified plan sells, and
     cannot create, delete, archive or feature anything. */
  ('listings.edit.moderated', 'Correct the details of a live listing, without renaming it')
) AS v(code, description)
WHERE NOT EXISTS (SELECT 1 FROM dbo.permissions p WHERE p.code = v.code);
GO

INSERT INTO dbo.roles (slug, name, description, is_system)
SELECT v.slug, v.name, v.description, v.is_system
FROM (VALUES
('admin',       'Admin',       'Day-to-day listing and moderation work', 1),
  ('super_admin', 'Super admin', 'Full access, including admins, plans and audit log', 1)
) AS v(slug, name, description, is_system)
WHERE NOT EXISTS (SELECT 1 FROM dbo.roles r WHERE r.slug = v.slug);
GO

-- The super admin holds everything there is, including any permission added later.
INSERT INTO dbo.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM dbo.roles r
CROSS JOIN dbo.permissions p
WHERE r.slug = 'super_admin'
  AND NOT EXISTS (
      SELECT 1 FROM dbo.role_permissions rp WHERE rp.role_id = r.id AND rp.permission_id = p.id
  )
  /* Even the super admin. The last-super-admin guard in the API is what keeps the platform
     reachable, and it guards the *role on an account*, not the contents of the role -- so if a
     super admin has deliberately narrowed this role, re-widening it behind their back is the same
     silent reversal this tombstone exists to stop. */
  AND NOT EXISTS (
      SELECT 1 FROM dbo.role_permission_revocations rev
      WHERE rev.role_id = r.id AND rev.permission_id = p.id
  );
GO

-- The ordinary admin holds the day-to-day ones only. This list is deliberately explicit: a new
-- permission does not reach an admin until someone adds it here.
--
-- listings.create, listings.edit and listings.delete are deliberately absent (S0014). An admin
-- reviews what owners submit; writing listings is super-admin work on its own surface. So is
-- listings.feature (S0017): choosing who the platform recommends on its homepage is not moderation.
-- listings.alert IS granted below: writing to an owner about a wrong detail is the admin's own job.
--
-- listings.edit.moderated IS granted, and it is not a way around the line above. It corrects the
-- facts of a listing that is already published -- a wrong number, a wrong category, a missing
-- address -- and reaches nothing that is identity or money: not the name, because a staff rename
-- moves the public URL and leaves a redirect behind it; not managed_by, which the Verified plan
-- sells; not creating, deleting, archiving or featuring. The alternatives for a moderator who finds
-- a wrong phone number are to reject a live listing or to write to the owner and wait, and neither
-- of those fixes the number somebody is dialling today.
--
-- seo.manage, blog.manage and homepage.manage are granted to the admin here because that is who
-- S0021, S0023 and S0025 each grant them to. They are editorial work on the site's own pages, not
-- authority over accounts, plans or who the platform recommends -- so they sit with the admin, and
-- admins.manage, plans.manage, listings.feature and the three listing write permissions stay out.
INSERT INTO dbo.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM dbo.roles r
JOIN dbo.permissions p ON p.code IN (
    'listings.view', 'listings.review', 'listings.verify', 'listings.alert',
    'reports.handle', 'users.view', 'taxonomy.manage',
    'seo.manage', 'blog.manage', 'homepage.manage', 'services.manage',
    'listings.edit.moderated'
)
WHERE r.slug = 'admin'
  AND NOT EXISTS (
      SELECT 1 FROM dbo.role_permissions rp WHERE rp.role_id = r.id AND rp.permission_id = p.id
  )
  AND NOT EXISTS (
      SELECT 1 FROM dbo.role_permission_revocations rev
      WHERE rev.role_id = r.id AND rev.permission_id = p.id
  );
GO
