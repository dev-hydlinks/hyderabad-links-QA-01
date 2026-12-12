-- S0043: a revoked permission stays revoked.
--
-- ------------------------------------------------------------------ the defect this fixes
-- `R003_roles_permissions.sql` is a reference seed, so it re-runs on **every** `npm run db:migrate`
-- and on every deployment that applies migrations. Both of its grant statements are written as
-- "insert the pair unless it is already there":
--
--     INSERT INTO dbo.role_permissions (role_id, permission_id)
--     SELECT r.id, p.id ... WHERE NOT EXISTS (SELECT 1 FROM dbo.role_permissions rp ...)
--
-- That is idempotent, which is what a seed has to be, and it is also indistinguishable from
-- "grant it back". A super admin who takes `blog.manage` away from the `admin` role has it
-- returned to every admin by the next deployment, silently, with nothing in the audit log to say
-- so -- the revocation looks like it worked, the screen disappears, and some weeks later it is
-- back. A permission system that quietly re-grants is worse than one with no revoke button,
-- because the first one is believed.
--
-- ------------------------------------------------------------------ why a tombstone
-- The obvious fix is to seed a role only when it is new: `WHERE NOT EXISTS (any row for this
-- role)`. That keeps revocations, and it breaks the other half of what the seed is for. R003's own
-- comment records the failure: S0021, S0023 and S0025 each added a permission and granted it in a
-- migration, the migration ran before `dbo.roles` existed on a fresh database, the grant matched
-- nothing, and SEO, the blog and the homepage strip were unreachable until the seed was taught to
-- grant them. A seed that only ever touches new roles can never deliver a new permission to an
-- existing one.
--
-- So the two states are recorded separately. `role_permissions` says what a role holds.
-- `role_permission_revocations` says what a human decided it must not hold, and the seed skips
-- exactly those pairs. A new permission still reaches an existing role, because nobody has said
-- anything about that pair; a revoked one does not, because somebody has.
--
-- Granting a permission back deletes its tombstone -- that is the API's job, in the same
-- transaction as the grant, so the two can never disagree.
--
-- ------------------------------------------------------------------ what this does not do
-- It grants nothing, revokes nothing and changes no existing row: a database upgraded by this
-- script has the same permissions after it as before, and the table it adds is empty. The first
-- row appears only when a super admin revokes something.
--
-- Deleting a role takes its tombstones with it (ON DELETE CASCADE), as does deleting a permission.
-- `revoked_by_admin_id` does not cascade: an admin account is disabled rather than deleted, and the
-- record of who decided this should outlive the account either way.

SET XACT_ABORT, NOCOUNT ON;
GO

-- 1. Before: what must not change. Permission counts, fingerprinted.
IF OBJECT_ID('tempdb..#s0043_before') IS NULL
BEGIN
    SELECT
        (SELECT COUNT_BIG(*) FROM dbo.role_permissions) AS grant_count,
        (SELECT COUNT_BIG(*) FROM dbo.roles) AS role_count,
        (SELECT COUNT_BIG(*) FROM dbo.permissions) AS permission_count,
        (SELECT CHECKSUM_AGG(CHECKSUM(role_id, permission_id)) FROM dbo.role_permissions) AS fingerprint
    INTO #s0043_before;
END
GO

-- 2. The tombstone.
IF OBJECT_ID('dbo.role_permission_revocations', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.role_permission_revocations (
        role_id              int NOT NULL
            CONSTRAINT role_permission_revocations_role_fk REFERENCES dbo.roles (id) ON DELETE CASCADE,
        permission_id        int NOT NULL
            CONSTRAINT role_permission_revocations_permission_fk REFERENCES dbo.permissions (id) ON DELETE CASCADE,
        revoked_at           datetimeoffset(3) NOT NULL
            CONSTRAINT role_permission_revocations_revoked_at_default DEFAULT SYSDATETIMEOFFSET(),
        /* Who decided. Nullable because a revocation could be made by a script or a repair, and a
           row that cannot name a person is still a row worth having. No cascade: see the header. */
        revoked_by_admin_id  bigint NULL
            CONSTRAINT role_permission_revocations_admin_fk REFERENCES dbo.admin_users (id),
        CONSTRAINT role_permission_revocations_pkey PRIMARY KEY (role_id, permission_id)
    );

    -- The seed reads this by permission as well as by role, once per permission in its grant list.
    CREATE INDEX role_permission_revocations_permission_idx
        ON dbo.role_permission_revocations (permission_id);
END
GO

-- 3a. Postcondition: the table is there, with its key.
IF OBJECT_ID('dbo.role_permission_revocations', 'U') IS NULL
BEGIN
    THROW 50430, 'S0043: dbo.role_permission_revocations is missing.', 1;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.key_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.role_permission_revocations') AND type = 'PK')
BEGIN
    THROW 50431, 'S0043: role_permission_revocations has no primary key; a pair could be tombstoned twice.', 1;
END
GO

-- 3b. It starts empty. A migration that invented a revocation would take a screen away from
--     somebody on the day it ran.
IF EXISTS (SELECT 1 FROM dbo.role_permission_revocations)
BEGIN
    THROW 50432, 'S0043: the revocation table is not empty; this script must not revoke anything.', 1;
END
GO

-- 3c. Both cascades are in place, so deleting a role or a permission cannot leave a tombstone
--     pointing at nothing -- which would make the seed skip a grant for a reason nobody could see.
IF (SELECT COUNT(*) FROM sys.foreign_keys
    WHERE parent_object_id = OBJECT_ID('dbo.role_permission_revocations')
      AND delete_referential_action = 1) <> 2
BEGIN
    THROW 50433, 'S0043: the role and permission foreign keys must both cascade on delete.', 1;
END
GO

-- 3d. Nobody gained or lost a permission.
IF (SELECT grant_count FROM #s0043_before) <> (SELECT COUNT_BIG(*) FROM dbo.role_permissions)
   OR (SELECT role_count FROM #s0043_before) <> (SELECT COUNT_BIG(*) FROM dbo.roles)
   OR (SELECT permission_count FROM #s0043_before) <> (SELECT COUNT_BIG(*) FROM dbo.permissions)
BEGIN
    THROW 50434, 'S0043: a role, permission or grant count changed. This script only adds a table.', 1;
END
GO

IF (SELECT fingerprint FROM #s0043_before)
   <> (SELECT CHECKSUM_AGG(CHECKSUM(role_id, permission_id)) FROM dbo.role_permissions)
BEGIN
    THROW 50435, 'S0043: a grant changed. This script only adds a table.', 1;
END
GO

PRINT 'S0043: a revoked permission can now outlive the reference seed.';
GO
