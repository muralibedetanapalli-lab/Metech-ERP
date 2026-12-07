import "server-only";
import { z } from "zod";
import { db, type Tx } from "@/server/db";
import { AppError } from "@/server/errors";
import { todayIso } from "@/lib/dates";
import { type DayAttendance, type DayLeave, type MonthSummary, daysBetween, isLate, istDay, monthDays, monthSummary, rulesFrom, statusForMinutes, workedMinutes } from "@/lib/hr";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

export async function workRules(tx: Tx | typeof db = db) {
  const c = await tx.companySettings.upsert({ where: { id: "company" }, create: {}, update: {} });
  return rulesFrom(c);
}

export async function holidaySet(from: string, to: string, tx: Tx | typeof db = db) {
  const rows = await tx.holiday.findMany({ where: { date: { gte: day(from), lte: day(to) } }, select: { date: true } });
  return new Set(rows.map((h) => iso(h.date)));
}

async function activeEmployee(employeeId: string) {
  const e = await db.employee.findUnique({ where: { id: employeeId } });
  if (!e || !e.active) throw new AppError(400, "INACTIVE", "This employee record is not active; ask HR");
  return e;
}

/** Self-service check-in for today (IST). */
export async function checkIn(employeeId: string, now = new Date()) {
  await activeEmployee(employeeId);
  const date = day(istDay(now));
  const existing = await db.attendance.findUnique({ where: { employeeId_date: { employeeId, date } } });
  if (existing?.checkIn) throw new AppError(409, "CHECKED_IN", "You have already checked in today");
  if (existing) return db.attendance.update({ where: { id: existing.id }, data: { checkIn: now, status: "PRESENT" } });
  return db.attendance.create({ data: { employeeId, date, checkIn: now, status: "PRESENT", source: "SELF" } });
}

/** Self-service check-out: works out a full or half day from the hours worked. */
export async function checkOut(employeeId: string, now = new Date()) {
  await activeEmployee(employeeId);
  const date = day(istDay(now));
  const a = await db.attendance.findUnique({ where: { employeeId_date: { employeeId, date } } });
  if (!a?.checkIn) throw new AppError(400, "NOT_IN", "Check in first");
  const rules = await workRules();
  const status = a.source === "HR" ? a.status : statusForMinutes(workedMinutes({ checkIn: a.checkIn, checkOut: now }), rules);
  return db.attendance.update({ where: { id: a.id }, data: { checkOut: now, status } });
}

export const zMark = z.object({
  employeeId: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(["PRESENT", "HALF_DAY", "ABSENT", "CLEAR"]),
  checkIn: z.string().regex(/^\d{2}:\d{2}$/).optional().nullable(),
  checkOut: z.string().regex(/^\d{2}:\d{2}$/).optional().nullable(),
  note: z.string().trim().max(200).optional().nullable(),
});

/** "09:30" on an IST day → the UTC timestamp. */
const istTime = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00.000+05:30`);

/** HR marks or corrects a day ("CLEAR" removes the record). */
export async function markAttendance(raw: z.input<typeof zMark>, userId?: string) {
  const m = zMark.parse(raw);
  if (m.date > todayIso()) throw new AppError(400, "FUTURE", "Attendance can't be marked for a future day; use leave instead");
  const date = day(m.date);
  const key = { employeeId_date: { employeeId: m.employeeId, date } };
  if (m.status === "CLEAR") {
    await db.attendance.deleteMany({ where: { employeeId: m.employeeId, date } });
    return null;
  }
  const checkIn = m.checkIn ? istTime(m.date, m.checkIn) : null;
  const checkOut = m.checkOut ? istTime(m.date, m.checkOut) : null;
  if (checkIn && checkOut && checkOut < checkIn) throw new AppError(400, "TIMES", "Check-out is before check-in");
  const data = { status: m.status, note: m.note || null, source: "HR", markedById: userId ?? null, ...(m.checkIn !== undefined ? { checkIn } : {}), ...(m.checkOut !== undefined ? { checkOut } : {}) };
  return db.attendance.upsert({ where: key, create: { employeeId: m.employeeId, date, ...data }, update: data });
}

/** Approved leave by day for the given employees and range: employeeId → date → leave. */
export async function leaveByDay(employeeIds: string[], from: string, to: string, tx: Tx | typeof db = db) {
  const rows = await tx.leaveRequest.findMany({
    where: { employeeId: { in: employeeIds }, status: "APPROVED", fromDate: { lte: day(to) }, toDate: { gte: day(from) } },
    include: { leaveType: { select: { paid: true } } },
  });
  const out = new Map<string, Map<string, DayLeave>>();
  for (const r of rows) {
    const m = out.get(r.employeeId) ?? new Map<string, DayLeave>();
    for (const d of daysBetween(iso(r.fromDate), iso(r.toDate))) if (d >= from && d <= to) m.set(d, { paid: r.leaveType.paid, halfDay: r.halfDay });
    out.set(r.employeeId, m);
  }
  return out;
}

export interface RegisterRow {
  employee: { id: string; code: string; name: string; departmentName: string | null };
  summary: MonthSummary;
}

/** The attendance register for a month: one row per employee active in that month. */
export async function monthRegister(month: string, opts: { employeeIds?: string[]; tx?: Tx } = {}): Promise<{ days: string[]; rows: RegisterRow[] }> {
  const tx = opts.tx ?? db;
  const days = monthDays(month);
  const from = days[0];
  const to = days[days.length - 1];
  const employees = await tx.employee.findMany({
    where: {
      ...(opts.employeeIds ? { id: { in: opts.employeeIds } } : {}),
      joinDate: { lte: day(to) },
      OR: [{ exitDate: null }, { exitDate: { gte: day(from) } }],
      ...(opts.employeeIds ? {} : { active: true }),
    },
    include: { department: { select: { name: true } } },
    orderBy: { code: "asc" },
  });
  const ids = employees.map((e) => e.id);
  const [rules, holidays, att, leave] = await Promise.all([
    workRules(tx),
    holidaySet(from, to, tx),
    tx.attendance.findMany({ where: { employeeId: { in: ids }, date: { gte: day(from), lte: day(to) } } }),
    leaveByDay(ids, from, to, tx),
  ]);
  const byEmp = new Map<string, Map<string, DayAttendance & { late?: boolean }>>();
  for (const a of att) {
    const m = byEmp.get(a.employeeId) ?? new Map();
    m.set(iso(a.date), { status: a.status, late: a.checkIn ? isLate(a.checkIn, rules) : false });
    byEmp.set(a.employeeId, m);
  }
  const today = todayIso();
  return {
    days,
    rows: employees.map((e) => ({
      employee: { id: e.id, code: e.code, name: e.name, departmentName: e.department?.name ?? null },
      summary: monthSummary({
        month,
        today,
        rules,
        holidays,
        attendance: byEmp.get(e.id) ?? new Map(),
        leave: leave.get(e.id) ?? new Map(),
        joinDate: iso(e.joinDate),
        exitDate: e.exitDate ? iso(e.exitDate) : null,
      }),
    })),
  };
}

/** Everyone's status for one day: checked in, on leave, not in yet. */
export async function dailyBoard(date: string, opts: { employeeIds?: string[] } = {}) {
  const d = day(date);
  const [employees, att, leave, rules, holidays] = await Promise.all([
    db.employee.findMany({ where: { active: true, joinDate: { lte: d }, ...(opts.employeeIds ? { id: { in: opts.employeeIds } } : {}) }, include: { department: { select: { name: true } } }, orderBy: { code: "asc" } }),
    db.attendance.findMany({ where: { date: d } }),
    db.leaveRequest.findMany({ where: { status: "APPROVED", fromDate: { lte: d }, toDate: { gte: d } }, include: { leaveType: { select: { name: true } } } }),
    workRules(),
    holidaySet(date, date),
  ]);
  const a = new Map(att.map((x) => [x.employeeId, x]));
  const l = new Map(leave.map((x) => [x.employeeId, x]));
  const working = !rules.weeklyOffs.includes(new Date(`${date}T00:00:00Z`).getUTCDay()) && !holidays.has(date);
  return {
    working,
    rules,
    rows: employees.map((e) => {
      const at = a.get(e.id) ?? null;
      return { employee: e, attendance: at, leave: l.get(e.id) ?? null, late: at?.checkIn ? isLate(at.checkIn, rules) : false, minutes: at ? workedMinutes(at) : 0 };
    }),
  };
}

