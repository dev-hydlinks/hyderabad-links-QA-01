import type { Metadata } from "next";
import { AccessDenied } from "@/components/AccessDenied";
import { SuperAdminChrome } from "@/components/SuperAdminChrome";
import { PageTitle } from "@/components/minia/PageTitle";
import {
  PERMISSION_ADMINS_MANAGE,
  getProfile,
  listPermissions,
  listRoles,
} from "@/lib/super-admin-api";
import { CreateRoleForm, PermissionsForm, RenameForm } from "./RoleControls";

export const metadata: Metadata = { title: "Roles and permissions" };
export const dynamic = "force-dynamic";

/**
 * Roles and permissions.
 *
 * ## What this screen is for
 *
 * There were two roles, both written by a reference seed, and the only thing anyone could change
 * was which of them an account held. A platform with one person who should work the moderation
 * queue and see nothing else had no way to say so. Now a role is something you make.
 *
 * ## The one thing it is honest about
 *
 * `admins.manage` is not an ordinary permission. An account holding it is issued a super-admin
 * token at sign-in, so granting it through a custom role makes that person a super admin in
 * everything but the name of the role they hold. Every tick box that carries it says so in red.
 *
 * ## Why revoking used to not work
 *
 * `R003_roles_permissions.sql` re-runs on every deployment and grants "unless already present",
 * which cannot tell a permission nobody has considered from one somebody deliberately took away —
 * so every revocation was undone by the next deploy, quietly, with the screen still showing it as
 * removed until then. S0043 records each revocation, the seed skips what is recorded, and the
 * boxes below show it: an unticked permission that was taken away on purpose is labelled.
 *
 * Changes take effect on the holder's next request. Permissions are read from the database on every
 * request rather than from the token, so nobody has to be signed out for a revocation to bite.
 */
export default async function RolesPage() {
  const [roles, permissions, me] = await Promise.all([listRoles(), listPermissions(), getProfile()]);
  const mayManage = me.ok && me.data.permissions.includes(PERMISSION_ADMINS_MANAGE);

  if (me.ok && !mayManage) {
    return <AccessDenied surface="super" permission={PERMISSION_ADMINS_MANAGE} what="roles" />;
  }

  const failure = !roles.ok ? roles : !permissions.ok ? permissions : null;

  return (
    <SuperAdminChrome>
      <PageTitle
        title="Roles and permissions"
        breadcrumb={[{ label: "Configurations" }, { label: "Roles" }]}
      />

      {failure ? (
        <div role="alert" className="alert alert-danger">
          {failure.message}
        </div>
      ) : null}

      {roles.ok && permissions.ok ? (
        <>
          <div className="card mb-3">
            <div className="card-body">
              <h4 className="card-title mb-1">Existing roles</h4>
              <p className="card-title-desc mb-3">
                Ticking a box grants a permission to everyone holding the role; unticking takes it
                away and keeps it away, including across deployments.
              </p>

              {roles.data.map((role) => (
                <details key={role.slug} className="border rounded p-3 mb-2">
                  <summary className="fw-semibold">
                    {role.name}
                    <span className="text-muted font-size-13 ms-2">{role.slug}</span>
                    {role.isSystem ? (
                      <span className="badge bg-light text-muted ms-2">built in</span>
                    ) : null}
                    <span className="badge bg-light text-muted ms-2">
                      {role.permissions.length} permission{role.permissions.length === 1 ? "" : "s"}
                    </span>
                    <span className="badge bg-light text-muted ms-2">
                      {role.adminCount} {role.adminCount === 1 ? "person" : "people"}
                    </span>
                    {role.revoked.length > 0 ? (
                      <span className="badge bg-warning-subtle text-warning ms-2">
                        {role.revoked.length} revoked
                      </span>
                    ) : null}
                  </summary>

                  <div className="mt-3">
                    {role.description ? (
                      <p className="text-muted font-size-13">{role.description}</p>
                    ) : null}

                    <RenameForm role={role} />

                    <hr />

                    <PermissionsForm role={role} permissions={permissions.data} />
                  </div>
                </details>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-body">
              <h4 className="card-title mb-1">Make a role</h4>
              <p className="card-title-desc mb-3">
                The name becomes its identifier — &ldquo;Listing moderator&rdquo; becomes{" "}
                <code>listing_moderator</code> — and that identifier never changes afterwards, so
                renaming the role later does not detach the people holding it. A new role is
                assignable from Admin Accounts straight away.
              </p>
              <CreateRoleForm permissions={permissions.data} />
            </div>
          </div>
        </>
      ) : null}
    </SuperAdminChrome>
  );
}
