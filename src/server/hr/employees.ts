import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { hashPassword, passwordPolicy } from "@/server/auth/password";
import { EMPLOYMENT_TYPES } from "@/lib/hr";

const isoRe = /^\d{4}-\d{2}-\d{2}$/;
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const opt = z.string().trim().max(200).optional().nullable().transform((v) => v || null);
const optDate = z.string().regex(isoRe).optional().nullable().or(z.literal("")).transform((v) => (v ? day(v) : null));

export const zEmployee = z.object({
  code: z.string().trim().min(1, "Employee code is required").max(20).transform((v) => v.toUpperCase()),
  name: z.string().trim().min(1, "Name is required").max(120),
  email: z.string().trim().toLowerCase().email("Email is not valid").optional().nullable().or(z.literal("")).transform((v) => v || null),
  phone: opt,
  designation: opt,
  departmentId: opt,
  managerId: opt,
  employmentType: z.enum(Object.keys(EMPLOYMENT_TYPES) as [keyof typeof EMPLOYMENT_TYPES, ...(keyof typeof EMPLOYMENT_TYPES)[]]).default("FULL_TIME"),
  joinDate: z.string().regex(isoRe, "Joining date is required").transform(day),
  exitDate: optDate,
  dateOfBirth: optDate,
  gender: opt,
  address: z.string().trim().max(500).optional().nullable().transform((v) => v || null),
  emergencyContact: opt,
  pan: opt.transform((v) => v?.toUpperCase() ?? null),
  bankAccount: opt,
  bankIfsc: opt.transform((v) => v?.toUpperCase() ?? null),
  basic: z.number().int().min(0),
  hra: z.number().int().min(0).default(0),
  otherAllow: z.number().int().min(0).default(0),
  pfApplicable: z.boolean().default(true),
  active: z.boolean().default(true),
});
export type EmployeeInput = z.input<typeof zEmployee>;

function data(input: z.output<typeof zEmployee>) {
  if (input.exitDate && input.exitDate < input.joinDate) throw new AppError(400, "EXIT", "Exit date is before the joining date");
  return { ...input, monthlyCtc: input.basic + input.hra + input.otherAllow };
}

export async function createEmployee(raw: EmployeeInput) {
  return db.employee.create({ data: data(zEmployee.parse(raw)) });
}

export async function updateEmployee(id: string, raw: EmployeeInput) {
  const input = zEmployee.parse(raw);
  if (input.managerId === id) throw new AppError(400, "MANAGER", "An employee can't report to themselves");
  // No loops in the reporting line.
  for (let m = input.managerId, i = 0; m && i < 50; i++) {
    const next = await db.employee.findUnique({ where: { id: m }, select: { managerId: true } });
    if (next?.managerId === id) throw new AppError(400, "MANAGER", "That manager reports (directly or not) to this employee");
    m = next?.managerId ?? null;
  }
  return db.employee.update({ where: { id }, data: data(input) });
}

/**
 * Give an employee a self-service login. If a user with that email already exists (a staff member who is
 * also an employee) it is linked instead; their role stays as it is.
 */
/**
 * Give an employee a login: link an existing staff login (it keeps its access role), or create one with
 * `accessRoleId` (default: the self-service Employee role). Callers check who may hand out which role.
 */
export async function giveLogin(employeeId: string, email: string, password: string | null, accessRoleId?: string | null) {
  // The password is chosen by HR, so the employee sets their own on first sign-in.
  const e = await db.employee.findUnique({ where: { id: employeeId } });
  if (!e) throw new AppError(404, "NOT_FOUND", "Employee not found");
  if (e.userId) throw new AppError(409, "HAS_LOGIN", "This employee already has a login");
  const mail = email.trim().toLowerCase();
  if (!z.string().email().safeParse(mail).success) throw new AppError(400, "EMAIL", "Email is not valid");
  const existing = await db.user.findUnique({ where: { email: mail }, include: { employee: { select: { id: true } } } });
  if (existing) {
    if (existing.employee) throw new AppError(409, "LINKED", "That login is already linked to another employee");
    await db.employee.update({ where: { id: employeeId }, data: { userId: existing.id, email: e.email ?? mail } });
    return { linked: true as const, user: existing };
  }
  if (!password || !passwordPolicy.test(password)) throw new AppError(400, "WEAK", passwordPolicy.message);
  const role = accessRoleId ? await db.accessRole.findUniqueOrThrow({ where: { id: accessRoleId } }) : await db.accessRole.findUniqueOrThrow({ where: { key: "EMPLOYEE" } });
  return db.$transaction(async (tx) => {
    const user = await tx.user.create({ data: { name: e.name, email: mail, role: role.key ?? "CUSTOM", accessRoleId: role.id, passwordHash: await hashPassword(password), mustChangePassword: true } });
    await tx.employee.update({ where: { id: employeeId }, data: { userId: user.id, email: e.email ?? mail } });
    return { linked: false as const, user };
  });
}

/** Remove the link; a self-service-only login is also switched off and signed out. */
export async function removeLogin(employeeId: string) {
  const e = await db.employee.findUnique({ where: { id: employeeId }, include: { user: true } });
  if (!e?.user) throw new AppError(404, "NO_LOGIN", "This employee has no login");
  return db.$transaction(async (tx) => {
    await tx.employee.update({ where: { id: employeeId }, data: { userId: null } });
    if (e.user!.role === "EMPLOYEE") await tx.user.update({ where: { id: e.user!.id }, data: { active: false, sessionVersion: { increment: 1 } } });
  });
}
