"use server";

import { db } from "@/server/db";
import { requirePermission } from "@/server/auth/session";
import { checkAssignment, roleForDesignation } from "@/server/auth/access-roles";
import { hashPassword, temporaryPassword } from "@/server/auth/password";
import { sendWelcome } from "@/server/hr/welcome";
import type { EmailResult } from "@/server/email";
import { can } from "@/lib/permissions";
import { req, run, str } from "@/server/action";
import { AppError } from "@/server/errors";
import { createEmployee, giveLogin, removeLogin, updateEmployee } from "@/server/hr/employees";
import { markAttendance } from "@/server/hr/attendance";
import { cancelLeave, decideLeave } from "@/server/hr/leave";
import { runPayroll } from "@/server/erp/payroll";
import { parseRupees } from "@/lib/money";
import { parseWeeklyOffs } from "@/lib/hr";
import { dayDate, todayIso } from "@/lib/dates";
import type { ActionState } from "@/lib/action-state";

const HR = ["/hr", "/hr/employees", "/hr/attendance", "/hr/leave", "/hr/departments", "/hr/payroll", "/me"];

const employeeForm = (fd: FormData) => ({
  code: req(fd, "code", "Employee code"),
  name: req(fd, "name", "Name"),
  email: str(fd, "email"),
  phone: str(fd, "phone"),
  designation: str(fd, "designation"),
  departmentId: str(fd, "departmentId"),
  managerId: str(fd, "managerId"),
  employmentType: (str(fd, "employmentType") ?? "FULL_TIME") as "FULL_TIME",
  joinDate: req(fd, "joinDate", "Joining date"),
  exitDate: str(fd, "exitDate"),
  dateOfBirth: str(fd, "dateOfBirth"),
  gender: str(fd, "gender"),
  address: str(fd, "address"),
  emergencyContact: str(fd, "emergencyContact"),
  pan: str(fd, "pan"),
  bankAccount: str(fd, "bankAccount"),
  bankIfsc: str(fd, "bankIfsc"),
  basic: parseRupees(fd.get("basic")),
  hra: parseRupees(fd.get("hra")),
  otherAllow: parseRupees(fd.get("otherAllow")),
  pfApplicable: fd.get("pfApplicable") === "on",
  active: fd.has("active") ? fd.get("active") === "on" : true,
});

/** What to tell HR after a welcome email: the temporary password only when the employee didn't get it. */
function welcomeNote(r: EmailResult, to: string, password: string | null) {
  if (r.sent && !r.mock) return `Welcome email with the login details sent to ${to}.`;
  const why = r.sent ? "Email isn't set up on this server yet, so the welcome email wasn't delivered." : `The welcome email couldn't be sent (${r.error}).`;
  return password ? `${why} Temporary password: ${password}. Share it with the employee privately.` : why;
}

export async function saveEmployeeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = str(fd, "id");
  return run(async () => {
    const user = await requirePermission("hr.employees.edit");
    let input = employeeForm(fd);
    // Without "see salaries" the salary and bank fields aren't on the form: keep what's stored.
    if (!can(user, "hr.salaries")) {
      const cur = id ? await db.employee.findUniqueOrThrow({ where: { id } }) : null;
      input = { ...input, basic: cur?.basic ?? 0, hra: cur?.hra ?? 0, otherAllow: cur?.otherAllow ?? 0, pfApplicable: cur?.pfApplicable ?? true, pan: cur?.pan ?? null, bankAccount: cur?.bankAccount ?? null, bankIfsc: cur?.bankIfsc ?? null };
    }
    if (!id) {
      const welcome = fd.get("sendWelcome") === "on";
      if (welcome && !input.email) throw new AppError(400, "EMAIL", "Add a work email to send the welcome email, or untick it");
      if (welcome && (await db.user.findUnique({ where: { email: input.email!.toLowerCase() } })))
        throw new AppError(409, "EMAIL_TAKEN", "That email already has a login. Add the employee without the welcome email, then link the login from their page.");
      const e = await createEmployee(input);
      if (!welcome) return `Employee ${e.code} added`;
      // A self-service login (or, for users who manage settings, the role for the designation) with a temporary
      // password, emailed with a welcome message. The employee sets their own password on first sign-in.
      const role = can(user, "sys.settings.edit") ? await roleForDesignation(e.designation) : null;
      if (role) await checkAssignment(user, null, role.id);
      const password = temporaryPassword();
      const login = await giveLogin(e.id, e.email!, password, role?.id);
      const sent = await sendWelcome(e.id, password);
      return `Employee ${e.code} added with a login (${role?.name ?? "Employee (self-service)"}). ${welcomeNote(sent, login.user.email, password)}`;
    }
    const e = await updateEmployee(id, input);
    // A self-service login stops working when the employee is made inactive.
    if (!e.active && e.userId) await db.user.updateMany({ where: { id: e.userId, role: "EMPLOYEE", active: true }, data: { active: false, sessionVersion: { increment: 1 } } });
    return "Employee saved";
  }, [...HR, ...(id ? [`/hr/employees/${id}`] : [])]);
}

export async function giveLoginAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = req(fd, "id");
  return run(async () => {
    const user = await requirePermission("hr.employees.edit");
    // Only someone who manages users may give a login more than self-service access.
    const accessRoleId = str(fd, "accessRoleId");
    if (accessRoleId) {
      if (!can(user, "sys.settings.edit")) throw new AppError(403, "FORBIDDEN", "Only users who manage settings can choose an access role");
      await checkAssignment(user, null, accessRoleId);
    }
    const welcome = fd.get("sendWelcome") === "on";
    // No password typed: make a temporary one (the employee sets their own on first sign-in).
    const typed = str(fd, "password");
    const password = typed ?? temporaryPassword();
    const r = await giveLogin(id, req(fd, "email", "Email"), password, accessRoleId);
    if (r.linked) {
      if (!welcome) return `Linked to the existing login ${r.user.email}`;
      const sent = await sendWelcome(id, null);
      return `Linked to the existing login ${r.user.email}. ${welcomeNote(sent, r.user.email, null)}`;
    }
    if (!welcome) return typed ? `Login created for ${r.user.email}. Share the password with the employee privately.` : `Login created for ${r.user.email}. Temporary password: ${password}. Share it with the employee privately.`;
    const sent = await sendWelcome(id, password);
    return `Login created for ${r.user.email}. ${welcomeNote(sent, r.user.email, password)}`;
  }, [`/hr/employees/${id}`, "/settings"]);
}

/**
 * Send the welcome email again with a new temporary password (e.g. the employee lost it). This signs them out
 * and they set their own password on next sign-in. Staff logins can only be reset by someone who manages users.
 */
export async function resendWelcomeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = req(fd, "id");
  return run(async () => {
    const user = await requirePermission("hr.employees.edit");
    const e = await db.employee.findUniqueOrThrow({ where: { id }, include: { user: true } });
    if (!e.user) throw new AppError(400, "NO_LOGIN", "Give the employee a login first");
    if (e.user.role === "OWNER") throw new AppError(403, "FORBIDDEN", "An owner's password can't be reset from here");
    if (e.user.role !== "EMPLOYEE" && !can(user, "sys.settings.edit")) throw new AppError(403, "FORBIDDEN", "Only users who manage settings can reset a staff login");
    if (e.user.id === user.id) throw new AppError(400, "SELF", "Change your own password from your workspace");
    if (!e.active || !e.user.active) throw new AppError(400, "INACTIVE", "This employee or their login is inactive");
    const password = temporaryPassword();
    await db.user.update({ where: { id: e.user.id }, data: { passwordHash: await hashPassword(password), mustChangePassword: true, sessionVersion: { increment: 1 } } });
    const sent = await sendWelcome(id, password);
    return `New temporary password set. ${welcomeNote(sent, e.user.email, password)}`;
  }, [`/hr/employees/${id}`]);
}

export async function removeLoginAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = req(fd, "id");
  return run(async () => {
    await requirePermission("hr.employees.edit");
    await removeLogin(id);
    return "Login removed";
  }, [`/hr/employees/${id}`, "/settings"]);
}

export async function saveDepartmentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    await requirePermission("hr.departments.edit");
    const id = str(fd, "id");
    const data = {
      name: req(fd, "name", "Department name"),
      code: str(fd, "code")?.toUpperCase() ?? null,
      description: str(fd, "description"),
      headId: str(fd, "headId"),
      active: fd.has("active") ? fd.get("active") === "on" : true,
    };
    if (id) await db.department.update({ where: { id }, data });
    else await db.department.create({ data });
    return id ? "Department saved" : `Department ${data.name} added`;
  }, HR);
}

export async function deleteDepartmentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    await requirePermission("hr.departments.edit");
    const id = req(fd, "id");
    const n = await db.employee.count({ where: { departmentId: id } });
    if (n) throw new AppError(409, "IN_USE", `${n} employee${n === 1 ? " is" : "s are"} in this department; move them or mark it inactive`);
    await db.department.delete({ where: { id } });
    return "Department deleted";
  }, HR);
}

export async function markAttendanceAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const user = await requirePermission("hr.attendance.edit");
    await markAttendance(
      {
        employeeId: req(fd, "employeeId"),
        date: req(fd, "date", "Date"),
        status: req(fd, "status", "Status") as "PRESENT",
        checkIn: str(fd, "checkIn"),
        checkOut: str(fd, "checkOut"),
        note: str(fd, "note"),
      },
      user.id,
    );
    return "Attendance saved";
  }, HR);
}

/** Mark everyone without a record on a day in one go (e.g. "all present"). */
export async function markAllAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const user = await requirePermission("hr.attendance.edit");
    const date = req(fd, "date", "Date");
    const status = req(fd, "status") as "PRESENT" | "ABSENT";
    if (date > todayIso()) throw new AppError(400, "FUTURE", "Can't mark a future day");
    const d = dayDate(date);
    const [employees, marked, onLeave] = await Promise.all([
      db.employee.findMany({ where: { active: true, joinDate: { lte: d } }, select: { id: true } }),
      db.attendance.findMany({ where: { date: d }, select: { employeeId: true } }),
      db.leaveRequest.findMany({ where: { status: "APPROVED", fromDate: { lte: d }, toDate: { gte: d }, halfDay: false }, select: { employeeId: true } }),
    ]);
    const skip = new Set([...marked, ...onLeave].map((x) => x.employeeId));
    const todo = employees.filter((e) => !skip.has(e.id));
    for (const e of todo) await markAttendance({ employeeId: e.id, date, status }, user.id);
    return `Marked ${todo.length} employee${todo.length === 1 ? "" : "s"} ${status === "PRESENT" ? "present" : "absent"}`;
  }, HR);
}

export async function decideLeaveAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const user = await requirePermission("hr.leave.edit");
    const approve = req(fd, "decision") === "approve";
    await decideLeave(req(fd, "id"), approve, str(fd, "note"), user.id);
    return approve ? "Leave approved" : "Leave rejected";
  }, HR);
}

export async function hrCancelLeaveAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const user = await requirePermission("hr.leave.edit");
    await cancelLeave(req(fd, "id"), { hr: true, userId: user.id }, todayIso());
    return "Leave cancelled";
  }, HR);
}

export async function saveLeaveTypeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    await requirePermission("hr.leave.edit");
    const id = str(fd, "id");
    const days = str(fd, "daysPerYear");
    const daysPerYear = days == null ? null : Number(days);
    if (daysPerYear != null && (!Number.isInteger(daysPerYear) || daysPerYear < 0 || daysPerYear > 365)) throw new AppError(400, "DAYS", "Days per year must be a whole number");
    const data = { code: req(fd, "code", "Code").toUpperCase(), name: req(fd, "name", "Name"), daysPerYear, paid: fd.get("paid") === "on", active: fd.has("active") ? fd.get("active") === "on" : true };
    if (id) await db.leaveType.update({ where: { id }, data });
    else await db.leaveType.create({ data });
    return "Leave type saved";
  }, HR);
}

export async function saveHolidayAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    await requirePermission("hr.leave.edit");
    const date = dayDate(req(fd, "date", "Date"));
    const name = req(fd, "name", "Holiday name");
    await db.holiday.upsert({ where: { date }, create: { date, name }, update: { name } });
    return "Holiday saved";
  }, HR);
}

export async function deleteHolidayAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    await requirePermission("hr.leave.edit");
    await db.holiday.delete({ where: { id: req(fd, "id") } });
    return "Holiday removed";
  }, HR);
}

export async function saveWorkRulesAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    await requirePermission("hr.attendance.edit");
    const start = req(fd, "workStartTime", "Office start time");
    if (!/^\d{2}:\d{2}$/.test(start)) throw new AppError(400, "TIME", "Start time must look like 09:30");
    const fullDayHours = Number(req(fd, "fullDayHours", "Hours for a full day"));
    const grace = Number(str(fd, "lateGraceMinutes") ?? 0);
    if (!(fullDayHours > 0 && fullDayHours <= 16)) throw new AppError(400, "HOURS", "Hours for a full day must be between 1 and 16");
    if (!(grace >= 0 && grace <= 240)) throw new AppError(400, "GRACE", "Grace must be 0 to 240 minutes");
    const offs = parseWeeklyOffs(fd.getAll("weeklyOff").map(String).join(","));
    const data = { workStartTime: start, fullDayMinutes: Math.round(fullDayHours * 60), lateGraceMinutes: Math.round(grace), weeklyOffDays: offs.join(",") };
    await db.companySettings.upsert({ where: { id: "company" }, create: data, update: data });
    return "Attendance rules saved";
  }, HR);
}

export async function payrollAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const user = await requirePermission("hr.payroll.edit");
    await requirePermission("hr.salaries");
    const r = await runPayroll(req(fd, "period", "Month"), user.id);
    return `Payroll for ${r.period}: ${r.count} payslips, net ${(r.net / 100).toLocaleString("en-IN")} posted to salaries payable`;
  }, [...HR, "/accounting/journal", "/"]);
}
