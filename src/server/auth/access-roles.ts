import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { LOCKED_KEYS, can, normalisePerms } from "@/lib/permissions";
import type { Role } from "./jwt";

export const zAccessRole = z.object({
  name: z.string().trim().min(2, "Name is required").max(60),
  description: z.string().trim().max(300).optional().nullable().transform((v) => v || null),
  permissions: z.array(z.string()).transform(normalisePerms),
  designations: z
    .array(z.string())
    .transform((a) => [...new Set(a.map((d) => d.trim()).filter(Boolean))].slice(0, 30)),
});
export type AccessRoleInput = z.input<typeof zAccessRole>;

export const listAccessRoles = () =>
  db.accessRole.findMany({ include: { _count: { select: { users: { where: { active: true } } } } }, orderBy: [{ key: { sort: "asc", nulls: "last" } }, { name: "asc" }] });

/** Built-in key → order shown first: Owner, Accountant, HR, Sales, Viewer, Employee. */
const ORDER: Role[] = ["OWNER", "ACCOUNTANT", "HR", "SALES", "VIEWER", "EMPLOYEE"];
export const sortRoles = <T extends { key: Role | null; name: string }>(roles: T[]) =>
  [...roles].sort((a, b) => (a.key ? ORDER.indexOf(a.key) : 99) - (b.key ? ORDER.indexOf(b.key) : 99) || a.name.localeCompare(b.name));

export async function saveAccessRole(id: string | null, raw: AccessRoleInput) {
  const input = zAccessRole.parse(raw);
  const clash = await db.accessRole.findFirst({ where: { name: { equals: input.name, mode: "insensitive" }, ...(id ? { id: { not: id } } : {}) } });
  if (clash) throw new AppError(409, "NAME", `There is already a role called ${clash.name}`);
  if (!id) return db.accessRole.create({ data: input });
  const role = await db.accessRole.findUnique({ where: { id } });
  if (!role) throw new AppError(404, "NOT_FOUND", "Access role not found");
  if (role.key && LOCKED_KEYS.includes(role.key)) {
    // Owner and Employee rights are fixed; only the wording and designations can change.
    return db.accessRole.update({ where: { id }, data: { description: input.description, designations: input.designations } });
  }
  return db.accessRole.update({ where: { id }, data: input });
}

export async function deleteAccessRole(id: string) {
  const role = await db.accessRole.findUnique({ where: { id }, include: { _count: { select: { users: true } } } });
  if (!role) throw new AppError(404, "NOT_FOUND", "Access role not found");
  if (role.key) throw new AppError(400, "BUILT_IN", "Built-in roles can't be deleted");
  if (role._count.users) throw new AppError(400, "IN_USE", `${role._count.users} user(s) still have this role. Move them to another role first.`);
  await db.accessRole.delete({ where: { id } });
}

/**
 * Delete a user. Their history stays: journal entries, audit entries, deals and tasks keep their records but no
 * longer show who did them; a linked employee record stays, without a login. Owners can only be deleted by an
 * owner, never the last active owner, and nobody can delete themselves.
 */
export async function deleteUser(actor: { id: string; role: Role }, userId: string) {
  if (userId === actor.id) throw new AppError(400, "SELF", "You can't delete your own login");
  const target = await db.user.findUnique({ where: { id: userId }, include: { accessRole: { select: { name: true } }, employee: { select: { id: true, code: true } } } });
  if (!target) throw new AppError(404, "NOT_FOUND", "User not found");
  if (target.role === "OWNER") {
    if (actor.role !== "OWNER") throw new AppError(403, "OWNER_ONLY", "Only an owner can delete an owner");
    const others = await db.user.count({ where: { role: "OWNER", active: true, id: { not: userId } } });
    if (!others) throw new AppError(400, "LAST_OWNER", "Keep at least one active owner");
  }
  await db.$transaction([
    db.auditLog.create({
      data: { actorId: actor.id, action: "user.delete", entityType: "User", entityId: target.id, data: { name: target.name, email: target.email, role: target.accessRole?.name ?? target.role, employee: target.employee?.code ?? null } },
    }),
    db.user.delete({ where: { id: userId } }),
  ]);
  return target;
}

/** UserRole value stored on the user for an access role (built-ins keep their key; custom roles are CUSTOM). */
export const roleKind = (r: { key: Role | null }): Role => r.key ?? "CUSTOM";

/** The access role for an employee's designation, else the self-service Employee role. */
export async function roleForDesignation(designation: string | null | undefined) {
  const d = designation?.trim().toLowerCase();
  if (d) {
    const roles = await db.accessRole.findMany({ where: { designations: { isEmpty: false } } });
    const hit = roles.find((r) => r.designations.some((x) => x.toLowerCase() === d));
    if (hit) return hit;
  }
  return db.accessRole.findUniqueOrThrow({ where: { key: "EMPLOYEE" } });
}

/**
 * Check that `actor` may give `target` the access role `accessRoleId`. Only an Owner can make someone an Owner,
 * and you can't take away your own access to settings.
 */
export async function checkAssignment(actor: { id: string; role: Role; perms: string[] }, targetUserId: string | null, accessRoleId: string, active = true) {
  const role = await db.accessRole.findUnique({ where: { id: accessRoleId } });
  if (!role) throw new AppError(400, "ROLE", "Choose an access role");
  if (role.key === "OWNER" && actor.role !== "OWNER") throw new AppError(403, "OWNER_ONLY", "Only an owner can make someone an owner");
  if (targetUserId) {
    const target = await db.user.findUnique({ where: { id: targetUserId } });
    if (!target) throw new AppError(404, "NOT_FOUND", "User not found");
    if (target.role === "OWNER" && actor.role !== "OWNER") throw new AppError(403, "OWNER_ONLY", "Only an owner can change an owner's access");
    if (targetUserId === actor.id) {
      const keeps = role.key === "OWNER" || can({ role: roleKind(role), perms: role.permissions }, "sys.settings.edit");
      if (!keeps || !active) throw new AppError(400, "SELF", "You can't remove your own access to settings");
    }
    if (target.role === "OWNER" && (role.key !== "OWNER" || !active)) {
      const owners = await db.user.count({ where: { role: "OWNER", active: true, id: { not: targetUserId } } });
      if (!owners) throw new AppError(400, "LAST_OWNER", "Keep at least one active owner");
    }
  }
  return role;
}
