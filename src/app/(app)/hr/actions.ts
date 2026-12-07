"use server";

import { db } from "@/server/db";
import { requirePermission } from "@/server/auth/session";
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

export async function saveEmployeeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = str(fd, "id");
  return run(async () => {
    await requirePermission("hr.write");
    const input = employeeForm(fd);
    if (!id) {
      const e = await createEmployee(input);
      return `Employee ${e.code} added`;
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
    await requirePermission("hr.write");
    const r = await giveLogin(id, req(fd, "email", "Email"), str(fd, "password"));
    return r.linked ? `Linked to the existing login ${r.user.email}` : `Login created for ${r.user.email}. Share the password with the employee privately.`;
  }, [`/hr/employees/${id}`, "/settings"]);
}

export async function removeLoginAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = req(fd, "id");
  return run(async () => {
    await requirePermission("hr.write");
    await removeLogin(id);
    return "Login removed";
  }, [`/hr/employees/${id}`, "/settings"]);
}

export async function saveDepartmentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    await requirePermission("hr.write");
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
    await requirePermission("hr.write");
    const id = req(fd, "id");
    const n = await db.employee.count({ where: { departmentId: id } });
    if (n) throw new AppError(409, "IN_USE", `${n} employee${n === 1 ? " is" : "s are"} in this department; move them or mark it inactive`);
    await db.department.delete({ where: { id } });
    return "Department deleted";
  }, HR);
}

export async function markAttendanceAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const user = await requirePermission("hr.write");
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
    const user = await requirePermission("hr.write");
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
    const user = await requirePermission("hr.write");
    const approve = req(fd, "decision") === "approve";
    await decideLeave(req(fd, "id"), approve, str(fd, "note"), user.id);
    return approve ? "Leave approved" : "Leave rejected";
  }, HR);
}

export async function hrCancelLeaveAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const user = await requirePermission("hr.write");
    await cancelLeave(req(fd, "id"), { hr: true, userId: user.id }, todayIso());
    return "Leave cancelled";
  }, HR);
}

export async function saveLeaveTypeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    await requirePermission("hr.write");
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
    await requirePermission("hr.write");
    const date = dayDate(req(fd, "date", "Date"));
    const name = req(fd, "name", "Holiday name");
    await db.holiday.upsert({ where: { date }, create: { date, name }, update: { name } });
    return "Holiday saved";
  }, HR);
}

export async function deleteHolidayAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    await requirePermission("hr.write");
    await db.holiday.delete({ where: { id: req(fd, "id") } });
    return "Holiday removed";
  }, HR);
}

export async function saveWorkRulesAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    await requirePermission("hr.write");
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
    const user = await requirePermission("accounting.write");
    const r = await runPayroll(req(fd, "period", "Month"), user.id);
    return `Payroll for ${r.period}: ${r.count} payslips, net ${(r.net / 100).toLocaleString("en-IN")} posted to salaries payable`;
  }, [...HR, "/accounting/journal", "/"]);
}
