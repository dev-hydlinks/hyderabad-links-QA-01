"use server";

import { revalidatePath } from "next/cache";
import { createRole, setRolePermissions, updateRole } from "@/lib/super-admin-api";

/**
 * The three things a super admin can do to a role.
 *
 * None of these decides anything. The API owns every rule — which permissions exist, that the
 * super admin role is not editable here, and that the last role granting `admins.manage` cannot
 * lose it — because a server action is just another caller and a check made here would be a check
 * a direct API call skips.
 */

export type RoleActionState = { error?: string; done?: string };

export async function createRoleAction(
  _previous: RoleActionState,
  formData: FormData,
): Promise<RoleActionState> {
  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const permissions = formData.getAll("permissions").map(String);

  const result = await createRole({ name, description, permissions });
  if (!result.ok) {
    return { error: result.message };
  }

  revalidatePath("/super-admin/roles");
  revalidatePath("/super-admin/admins"); // the new role is assignable there straight away
  return { done: `Role created: ${name}.` };
}

export async function renameRoleAction(
  slug: string,
  _previous: RoleActionState,
  formData: FormData,
): Promise<RoleActionState> {
  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();

  const result = await updateRole(slug, { name, description });
  if (!result.ok) {
    return { error: result.message };
  }

  revalidatePath("/super-admin/roles");
  revalidatePath("/super-admin/admins");
  return { done: "Saved." };
}

/**
 * Saves whichever boxes were ticked.
 *
 * Unticking is the half worth naming: it revokes, and the revocation is recorded so that the
 * reference seed — which re-runs on every deployment — does not hand the permission back. Everyone
 * holding this role feels it on their next request, because permissions are read from the database
 * rather than from the token they are carrying.
 */
export async function setRolePermissionsAction(
  slug: string,
  _previous: RoleActionState,
  formData: FormData,
): Promise<RoleActionState> {
  const permissions = formData.getAll("permissions").map(String);

  const result = await setRolePermissions(slug, permissions);
  if (!result.ok) {
    return { error: result.message };
  }

  revalidatePath("/super-admin/roles");
  return {
    done:
      permissions.length === 0
        ? "Every permission removed from this role."
        : `Saved: ${permissions.length} permission${permissions.length === 1 ? "" : "s"}.`,
  };
}
