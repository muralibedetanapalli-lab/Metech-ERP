import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { can, canView, type Area, type Permission } from "@/lib/permissions";
import { AppError } from "@/server/errors";
import { SESSION_COOKIE, signSession, verifySession, type Role } from "./jwt";

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  /** Permissions of the user's access role ("*" = everything). */
  perms: string[];
  /** Name of the access role, for display. */
  roleName: string;
  /** The password was issued by someone else: the app asks for a new one before anything else. */
  mustChangePassword: boolean;
}

/** Current user from the session cookie, re-validated against the database (active flag, session version). */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const jar = await cookies();
  const claims = await verifySession(jar.get(SESSION_COOKIE)?.value);
  if (!claims) return null;
  const user = await db.user.findUnique({ where: { id: claims.sub }, include: { accessRole: { select: { name: true, permissions: true } } } });
  if (!user || !user.active || user.sessionVersion !== claims.sv || user.role !== claims.role) return null;
  // Owner always has everything, even if its access role row were changed; others get exactly their role's list.
  const perms = user.role === "OWNER" ? ["*"] : user.role === "EMPLOYEE" ? [] : (user.accessRole?.permissions ?? []);
  return { id: user.id, name: user.name, email: user.email, role: user.role, perms, roleName: user.accessRole?.name ?? user.role, mustChangePassword: user.mustChangePassword };
});

/**
 * For server components and server actions: redirect to /login when signed out. Self-service (EMPLOYEE) users
 * are sent to their workspace unless the caller allows them (`{ employee: true }`, only for /me).
 */
export async function requireUser(opts: { employee?: boolean } = {}): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role === "EMPLOYEE" && !opts.employee) redirect("/me");
  return user;
}

/** Staff user for API routes: null when signed out or a self-service (EMPLOYEE) user. */
export async function getStaffUser(): Promise<SessionUser | null> {
  const user = await getSessionUser();
  return user && user.role !== "EMPLOYEE" ? user : null;
}

/** For pages: the user must be able to see this area, otherwise back to the dashboard with a note. */
export async function requireArea(area: Area): Promise<SessionUser> {
  const user = await requireUser();
  if (!canView(user, area)) redirect(`/?denied=${area}`);
  return user;
}

/** For pages that change data (e.g. "new invoice"): redirect when the user can't. */
export async function requirePage(perm: Permission): Promise<SessionUser> {
  const user = await requireUser();
  if (!can(user, perm)) redirect(`/?denied=${perm.replace(/\.(view|edit)$/, "")}`);
  return user;
}

/** The signed-in user's own employee record (any role), for the self-service workspace. */
export async function requireSelf() {
  const user = await requireUser({ employee: true });
  const employee = await db.employee.findUnique({ where: { userId: user.id }, include: { department: { select: { name: true } } } });
  return { user, employee };
}

/** For server actions that change data. */
export async function requirePermission(perm: Permission): Promise<SessionUser> {
  const user = await requireUser();
  if (!can(user, perm)) throw new AppError(403, "FORBIDDEN", "Your access role does not allow this change.");
  return user;
}

/** For server actions allowed by any one of several permissions. */
export async function requireAnyPermission(...perms: Permission[]): Promise<SessionUser> {
  const user = await requireUser();
  if (!perms.some((p) => can(user, p))) throw new AppError(403, "FORBIDDEN", "Your access role does not allow this change.");
  return user;
}

export async function createSessionCookie(user: { id: string; role: Role; sessionVersion: number }) {
  const ttl = env().SESSION_TTL_HOURS;
  const token = await signSession({ sub: user.id, role: user.role, sv: user.sessionVersion }, ttl);
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: ttl * 3600,
  });
}

export async function clearSessionCookie() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}
