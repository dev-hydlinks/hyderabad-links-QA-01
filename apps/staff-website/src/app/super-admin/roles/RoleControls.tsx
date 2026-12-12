"use client";

import { useActionState } from "react";
import type { Permission, Role } from "@/lib/super-admin-api";
import { createRoleAction, renameRoleAction, setRolePermissionsAction, type RoleActionState }
  from "./actions";

/**
 * The forms on the Roles screen.
 *
 * Client components only because each one shows its own pending and outcome state — the work is
 * done by server actions, and every rule is the API's.
 */

const EMPTY: RoleActionState = {};

function Outcome({ state }: { state: RoleActionState }) {
  if (state.error) {
    return (
      <div role="alert" className="alert alert-danger py-2 px-3 mt-2 mb-0 font-size-13">
        {state.error}
      </div>
    );
  }
  if (state.done) {
    return (
      <div role="status" className="alert alert-success py-2 px-3 mt-2 mb-0 font-size-13">
        {state.done}
      </div>
    );
  }
  return null;
}

/**
 * One permission as a tick box, with the two things somebody choosing needs to know: which surface
 * checks it, and whether granting it makes the holder a super admin.
 */
function PermissionBox({
  permission,
  idPrefix,
  checked,
  revoked,
}: {
  permission: Permission;
  idPrefix: string;
  checked: boolean;
  revoked: boolean;
}) {
  const id = `${idPrefix}-${permission.code}`;
  return (
    <div className="form-check mb-1">
      <input
        className="form-check-input"
        type="checkbox"
        name="permissions"
        value={permission.code}
        id={id}
        defaultChecked={checked}
      />
      <label className="form-check-label font-size-13" htmlFor={id}>
        <code>{permission.code}</code>{" "}
        <span className="text-muted">{permission.description}</span>
        {permission.grantsSuperAdmin ? (
          <span className="badge bg-danger-subtle text-danger ms-2">
            makes the holder a super admin
          </span>
        ) : null}
        {permission.surface === "super_admin" && !permission.grantsSuperAdmin ? (
          <span className="badge bg-light text-muted ms-2">super-admin screens only</span>
        ) : null}
        {permission.obsolete ? (
          <span className="badge bg-light text-muted ms-2">nothing checks this</span>
        ) : null}
        {revoked ? (
          <span className="badge bg-warning-subtle text-warning ms-2">
            revoked — a deployment will not grant it back
          </span>
        ) : null}
      </label>
    </div>
  );
}

/** Which permissions a role holds. Submitting replaces the whole set. */
export function PermissionsForm({
  role,
  permissions,
}: {
  role: Role;
  permissions: Permission[];
}) {
  const [state, formAction, pending] = useActionState(
    setRolePermissionsAction.bind(null, role.slug),
    EMPTY,
  );

  const locked = role.slug === "super_admin";

  if (locked) {
    return (
      <p className="text-muted font-size-13 mb-0">
        The super admin role holds everything, by design. It is the role that can reach this screen,
        so narrowing it is the one change that could lock everybody out of undoing it. Make a custom
        role instead and give people that.
      </p>
    );
  }

  return (
    <form action={formAction}>
      <fieldset className="border-0 p-0 m-0">
        <legend className="visually-hidden">Permissions for {role.name}</legend>
        {permissions.map((permission) => (
          <PermissionBox
            key={permission.code}
            permission={permission}
            idPrefix={`perm-${role.slug}`}
            checked={role.permissions.includes(permission.code)}
            revoked={role.revoked.includes(permission.code)}
          />
        ))}
      </fieldset>
      <button type="submit" disabled={pending} className="btn btn-sm btn-primary mt-2">
        {pending ? "Saving..." : "Save permissions"}
      </button>
      {role.adminCount > 0 ? (
        <span className="text-muted font-size-12 ms-2">
          {role.adminCount} {role.adminCount === 1 ? "person holds" : "people hold"} this role and
          will feel the change on their next request.
        </span>
      ) : null}
      <Outcome state={state} />
    </form>
  );
}

/** Rename a role, or write down what it is for. The slug never changes. */
export function RenameForm({ role }: { role: Role }) {
  const [state, formAction, pending] = useActionState(renameRoleAction.bind(null, role.slug), EMPTY);

  return (
    <form action={formAction} className="row g-2 align-items-end">
      <div className="col-sm-4">
        <label className="form-label font-size-13" htmlFor={`name-${role.slug}`}>
          Name
        </label>
        <input
          id={`name-${role.slug}`}
          name="name"
          defaultValue={role.name}
          maxLength={120}
          required
          className="form-control form-control-sm"
        />
      </div>
      <div className="col-sm-6">
        <label className="form-label font-size-13" htmlFor={`desc-${role.slug}`}>
          What it is for
        </label>
        <input
          id={`desc-${role.slug}`}
          name="description"
          defaultValue={role.description ?? ""}
          maxLength={400}
          className="form-control form-control-sm"
        />
      </div>
      <div className="col-sm-2">
        <button type="submit" disabled={pending} className="btn btn-sm btn-outline-secondary w-100">
          {pending ? "Saving..." : "Save"}
        </button>
      </div>
      <div className="col-12">
        <Outcome state={state} />
      </div>
    </form>
  );
}

/** Make a role. The slug is derived from the name, so "Listing moderator" becomes `listing_moderator`. */
export function CreateRoleForm({ permissions }: { permissions: Permission[] }) {
  const [state, formAction, pending] = useActionState(createRoleAction, EMPTY);

  return (
    <form action={formAction}>
      <div className="row g-2 mb-3">
        <div className="col-md-4">
          <label className="form-label font-size-13" htmlFor="new-role-name">
            Name
          </label>
          <input
            id="new-role-name"
            name="name"
            required
            maxLength={120}
            placeholder="Listing moderator"
            className="form-control form-control-sm"
          />
        </div>
        <div className="col-md-8">
          <label className="form-label font-size-13" htmlFor="new-role-description">
            What it is for
          </label>
          <input
            id="new-role-description"
            name="description"
            maxLength={400}
            placeholder="Works the moderation queue and nothing else"
            className="form-control form-control-sm"
          />
        </div>
      </div>

      <fieldset className="border-0 p-0 m-0">
        <legend className="font-size-13 fw-semibold text-muted text-uppercase mb-2">
          What it may do
        </legend>
        {permissions.map((permission) => (
          <PermissionBox
            key={permission.code}
            permission={permission}
            idPrefix="new-role"
            checked={false}
            revoked={false}
          />
        ))}
      </fieldset>

      <button type="submit" disabled={pending} className="btn btn-sm btn-primary mt-2">
        {pending ? "Creating..." : "Create role"}
      </button>
      <Outcome state={state} />
    </form>
  );
}
