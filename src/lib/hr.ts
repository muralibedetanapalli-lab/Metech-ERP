/**
 * HRMS rules that need no database: working days, leave length, attendance from check-in times,
 * the monthly attendance register and loss of pay. Days are ISO "YYYY-MM-DD" strings (IST calendar days).
 */

export const EMPLOYMENT_TYPES = { FULL_TIME: "Full time", PART_TIME: "Part time", CONTRACT: "Contract", INTERN: "Intern" } as const;
export type EmploymentType = keyof typeof EMPLOYMENT_TYPES;

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export interface WorkRules {
  /** Weekdays off, 0 = Sunday. */
  weeklyOffs: number[];
  /** Office start "HH:MM" (IST) and grace for marking late. */
  workStart: string;
  lateGraceMinutes: number;
  /** Minutes for a full day; at least half of it makes a half day. */
  fullDayMinutes: number;
}

export function parseWeeklyOffs(s: string | null | undefined): number[] {
  return [...new Set((s ?? "").split(",").map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort();
}

export const rulesFrom = (c: { weeklyOffDays: string; workStartTime: string; lateGraceMinutes: number; fullDayMinutes: number }): WorkRules => ({
  weeklyOffs: parseWeeklyOffs(c.weeklyOffDays),
  workStart: c.workStartTime,
  lateGraceMinutes: c.lateGraceMinutes,
  fullDayMinutes: c.fullDayMinutes,
});

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
export const isoOf = (d: Date) => d.toISOString().slice(0, 10);
export const weekday = (iso: string) => utc(iso).getUTCDay();

export function addDays(iso: string, n: number) {
  const d = utc(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return isoOf(d);
}

/** Every day from `from` to `to`, inclusive. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

export function monthDays(month: string): string[] {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return daysBetween(`${month}-01`, `${month}-${String(last).padStart(2, "0")}`);
}

export const isWorkingDay = (iso: string, rules: Pick<WorkRules, "weeklyOffs">, holidays: Set<string>) => !rules.weeklyOffs.includes(weekday(iso)) && !holidays.has(iso);

/** Working days a leave covers, in half days. A half-day leave is one half day (if that day is a working day). */
export function leaveHalfDays(from: string, to: string, halfDay: boolean, rules: Pick<WorkRules, "weeklyOffs">, holidays: Set<string>) {
  const days = daysBetween(from, to).filter((d) => isWorkingDay(d, rules, holidays)).length;
  return halfDay ? Math.min(days, 1) : days * 2;
}

/** "2.5 days", "1 day", "½ day". */
export function fmtHalfDays(h: number) {
  if (h === 1) return "½ day";
  const d = h / 2;
  return `${Number.isInteger(d) ? d : d.toFixed(1)} day${d === 1 ? "" : "s"}`;
}

const IST_MS = 330 * 60_000;
/** Minutes past midnight IST of a timestamp. */
export const istMinutes = (t: Date) => {
  const d = new Date(t.getTime() + IST_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
/** The IST calendar day of a timestamp. */
export const istDay = (t: Date) => isoOf(new Date(t.getTime() + IST_MS));
/** "09:42" in IST. */
export const fmtTime = (t: Date | null | undefined) => {
  if (!t) return "—";
  const m = istMinutes(t);
  const h = Math.floor(m / 60);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
export const fmtMinutes = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;

const hhmm = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

export const isLate = (checkIn: Date, rules: Pick<WorkRules, "workStart" | "lateGraceMinutes">) => istMinutes(checkIn) > hhmm(rules.workStart) + rules.lateGraceMinutes;

export const workedMinutes = (a: { checkIn: Date | null; checkOut: Date | null }) =>
  a.checkIn && a.checkOut ? Math.max(0, Math.round((a.checkOut.getTime() - a.checkIn.getTime()) / 60_000)) : 0;

/** Status at check-out: a full day, else a half day (HR can correct either). */
export const statusForMinutes = (minutes: number, rules: Pick<WorkRules, "fullDayMinutes">): "PRESENT" | "HALF_DAY" => (minutes >= rules.fullDayMinutes ? "PRESENT" : "HALF_DAY");

// ─────────────────────────── Monthly register ───────────────────────────

export type DayCode = "P" | "H" | "A" | "L" | "HL" | "U" | "HU" | "OFF" | "HOL" | "MISS" | "FUT";

export const DAY_CODE_LABEL: Record<DayCode, string> = {
  P: "Present",
  H: "Half day",
  A: "Absent",
  L: "Paid leave",
  HL: "Half-day paid leave",
  U: "Unpaid leave",
  HU: "Half-day unpaid leave",
  OFF: "Weekly off",
  HOL: "Holiday",
  MISS: "No record",
  FUT: "",
};

export interface DayAttendance {
  status: "PRESENT" | "HALF_DAY" | "ABSENT";
}
export interface DayLeave {
  paid: boolean;
  halfDay: boolean;
}

export interface DayCell {
  date: string;
  code: DayCode;
  /** Loss of pay on this day, in half days. */
  lop: number;
}

/**
 * Classify one day. Approved leave wins over attendance; a half-day leave covers half the day and the other half
 * needs attendance. Working days with no record are flagged ("MISS") but not deducted: HR marks them first.
 */
export function classifyDay(date: string, today: string, working: boolean, holiday: boolean, att?: DayAttendance, leave?: DayLeave): DayCell {
  if (holiday && !att) return { date, code: "HOL", lop: 0 };
  if (!working && !att) return { date, code: "OFF", lop: 0 };
  if (leave && !leave.halfDay) return { date, code: leave.paid ? "L" : "U", lop: leave.paid ? 0 : 2 };
  if (leave && leave.halfDay) {
    const other = att ? (att.status === "ABSENT" ? 1 : 0) : 0;
    return { date, code: leave.paid ? "HL" : "HU", lop: (leave.paid ? 0 : 1) + other };
  }
  if (att) return att.status === "PRESENT" ? { date, code: "P", lop: 0 } : att.status === "HALF_DAY" ? { date, code: "H", lop: 1 } : { date, code: "A", lop: 2 };
  if (date > today) return { date, code: "FUT", lop: 0 };
  return { date, code: "MISS", lop: 0 };
}

export interface MonthSummary {
  cells: DayCell[];
  present: number; // in half days
  workingDays: number;
  paidLeave: number; // half days
  unpaidLeave: number; // half days
  absent: number; // half days (absences and the missing half of half days)
  missing: number; // days with no record
  late: number;
  lopHalfDays: number;
}

/** The monthly register for one employee; days before joining or after leaving count as unpaid. */
export function monthSummary(input: {
  month: string;
  today: string;
  rules: Pick<WorkRules, "weeklyOffs">;
  holidays: Set<string>;
  attendance: Map<string, DayAttendance & { late?: boolean }>;
  leave: Map<string, DayLeave>;
  joinDate?: string;
  exitDate?: string | null;
}): MonthSummary {
  const s: MonthSummary = { cells: [], present: 0, workingDays: 0, paidLeave: 0, unpaidLeave: 0, absent: 0, missing: 0, late: 0, lopHalfDays: 0 };
  for (const date of monthDays(input.month)) {
    const outside = (input.joinDate && date < input.joinDate) || (input.exitDate && date > input.exitDate);
    if (outside) {
      s.cells.push({ date, code: "FUT", lop: 2 });
      s.lopHalfDays += 2;
      continue;
    }
    const holiday = input.holidays.has(date);
    const working = isWorkingDay(date, input.rules, input.holidays);
    const att = input.attendance.get(date);
    const cell = classifyDay(date, input.today, working, holiday, att, working ? input.leave.get(date) : undefined);
    s.cells.push(cell);
    if (working) s.workingDays++;
    if (att?.late) s.late++;
    s.lopHalfDays += cell.lop;
    switch (cell.code) {
      case "P":
        s.present += 2;
        break;
      case "H":
        s.present += 1;
        s.absent += 1;
        break;
      case "A":
        s.absent += 2;
        break;
      case "L":
        s.paidLeave += 2;
        break;
      case "U":
        s.unpaidLeave += 2;
        break;
      case "HL":
      case "HU":
        if (cell.code === "HL") s.paidLeave += 1;
        else s.unpaidLeave += 1;
        if (att && att.status !== "ABSENT") s.present += 1;
        else if (att) s.absent += 1;
        break;
      case "MISS":
        s.missing++;
        break;
    }
  }
  return s;
}

/** Scale a monthly amount for loss of pay: amount × (1 − lop / (2 × calendar days)). */
export const afterLop = (amount: number, lopHalfDays: number, days: number) => (lopHalfDays <= 0 ? amount : Math.max(0, Math.round((amount * (2 * days - lopHalfDays)) / (2 * days))));
