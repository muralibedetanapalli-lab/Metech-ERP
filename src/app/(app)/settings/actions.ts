"use server";

import { db } from "@/server/db";
import { requirePermission, requireUser } from "@/server/auth/session";
import { hashPassword, passwordPolicy, verifyPassword } from "@/server/auth/password";
import { req, run, str } from "@/server/action";
import { AppError } from "@/server/errors";
import { isValidGstin } from "@/lib/gst";
import { AREAS, EXTRAS } from "@/lib/permissions";
import { checkAssignment, deleteAccessRole, deleteUser, roleKind, saveAccessRole } from "@/server/auth/access-roles";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";

export async function saveCompany(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    await requirePermission("sys.settings.edit");
    const gstin = str(fd, "gstin")?.toUpperCase() ?? null;
    if (gstin && !isValidGstin(gstin)) throw new AppError(400, "GSTIN", "GSTIN is not valid");
    const data = {
      name: req(fd, "name", "Company name"),
      legalName: str(fd, "legalName"),
      gstin,
      pan: str(fd, "pan")?.toUpperCase() ?? null,
      stateCode: gstin ? gstin.slice(0, 2) : (str(fd, "stateCode") ?? "36"),
      address: str(fd, "address"),
      email: str(fd, "email"),
      phone: str(fd, "phone"),
      invoicePrefix: (str(fd, "invoicePrefix") ?? "MS").replace(/[^A-Za-z0-9-]/g, "").slice(0, 8) || "MS",
      billOfSupplyPrefix: (str(fd, "billOfSupplyPrefix") ?? "BOS").replace(/[^A-Za-z0-9-]/g, "").slice(0, 8) || "BOS",
    };
    await db.companySettings.upsert({ where: { id: "company" }, create: data, update: data });
    return "Company profile saved";
  }, ["/settings"]);
}

export async function createUser(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const me = await requirePermission("sys.settings.edit");
    const password = req(fd, "password", "Password");
    if (!passwordPolicy.test(password)) throw new AppError(400, "WEAK", passwordPolicy.message);
    const role = await checkAssignment(me, null, req(fd, "accessRoleId", "Access role"));
    await db.user.create({
      data: { name: req(fd, "name", "Name"), email: req(fd, "email", "Email").toLowerCase(), role: roleKind(role), accessRoleId: role.id, passwordHash: await hashPassword(password), mustChangePassword: true },
    });
    return "User created";
  }, ["/settings"]);
}

export async function updateUser(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const me = await requirePermission("sys.settings.edit");
    const id = req(fd, "id");
    const active = fd.get("active") === "on";
    const role = await checkAssignment(me, id, req(fd, "accessRoleId", "Access role"), active);
    const user = await db.user.findUniqueOrThrow({ where: { id } });
    const password = str(fd, "password");
    if (password && !passwordPolicy.test(password)) throw new AppError(400, "WEAK", passwordPolicy.message);
    const changed = user.accessRoleId !== role.id || user.active !== active || Boolean(password);
    await db.user.update({
      where: { id },
      data: { role: roleKind(role), accessRoleId: role.id, active, ...(password ? { passwordHash: await hashPassword(password), mustChangePassword: true } : {}), ...(changed ? { sessionVersion: { increment: 1 } } : {}) },
    });
    return "User updated";
  }, ["/settings"]);
}

export async function deleteUserAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const me = await requirePermission("sys.settings.edit");
    const u = await deleteUser(me, req(fd, "id"));
    return `${u.name} (${u.email}) deleted`;
  }, ["/settings", "/hr/employees"]);
}

/** Access-role editor: permissions come as "<area>" = none | view | edit, plus extra checkboxes. */
export async function saveRoleAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = str(fd, "id");
  let newId = "";
  const r = await run(async () => {
    await requirePermission("sys.settings.edit");
    const perms: string[] = [];
    for (const a of AREAS) {
      const level = str(fd, `area:${a.key}`);
      if (level === "view" || level === "edit") perms.push(`${a.key}.${level}`);
    }
    for (const e of EXTRAS) if (fd.get(`extra:${e.key}`) === "on") perms.push(e.key);
    const role = await saveAccessRole(id, {
      name: req(fd, "name", "Role name"),
      description: str(fd, "description"),
      permissions: perms,
      designations: (str(fd, "designations") ?? "").split(/[,\n]/),
    });
    newId = role.id;
    return "Access role saved";
  }, ["/settings", "/settings/roles"]);
  if (r.ok && !id && newId) redirect(`/settings/roles/${newId}`);
  return r;
}

export async function deleteRoleAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const r = await run(async () => {
    await requirePermission("sys.settings.edit");
    await deleteAccessRole(req(fd, "id"));
    return "Access role deleted";
  }, ["/settings"]);
  if (r.ok) redirect("/settings");
  return r;
}

export async function changeOwnPassword(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const me = await requireUser();
    const user = await db.user.findUniqueOrThrow({ where: { id: me.id } });
    if (!(await verifyPassword(req(fd, "current", "Current password"), user.passwordHash))) throw new AppError(400, "WRONG", "Current password is wrong");
    const next = req(fd, "next", "New password");
    if (!passwordPolicy.test(next)) throw new AppError(400, "WEAK", passwordPolicy.message);
    // Keep this session valid: the version only changes when an owner edits the user.
    if (await verifyPassword(next, user.passwordHash)) throw new AppError(400, "SAME", "Choose a password different from the current one");
    await db.user.update({ where: { id: me.id }, data: { passwordHash: await hashPassword(next), mustChangePassword: false } });
    return "Password changed";
  });
}
