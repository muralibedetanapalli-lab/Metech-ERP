import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { fmtHalfDays, leaveHalfDays } from "@/lib/hr";
import { holidaySet, workRules } from "./attendance";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const isoRe = /^\d{4}-\d{2}-\d{2}$/;

export const zLeaveInput = z
  .object({
    leaveTypeId: z.string().min(1, "Choose a leave type"),
    fromDate: z.string().regex(isoRe, "Choose the first day"),
    toDate: z.string().regex(isoRe).optional().nullable(),
    halfDay: z.boolean().default(false),
    reason: z.string().trim().min(3, "Give a reason").max(500),
  })
  .transform((v) => ({ ...v, toDate: v.toDate || v.fromDate }))
  .refine((v) => v.toDate >= v.fromDate, { message: "The last day is before the first day", path: ["toDate"] })
  .refine((v) => !v.halfDay || v.toDate === v.fromDate, { message: "A half day must be a single day", path: ["halfDay"] });

export interface LeaveBalance {
  leaveType: { id: string; code: string; name: string; paid: boolean; daysPerYear: number | null };
  /** All in half days; allowance null = unlimited. */
  allowance: number | null;
  taken: number;
  pending: number;
  available: number | null;
}

/** Leave balances for a calendar year (leave counts in the year it starts). */
export async function leaveBalances(employeeId: string, year: number): Promise<LeaveBalance[]> {
  const [types, requests] = await Promise.all([
    db.leaveType.findMany({ where: { active: true }, orderBy: [{ paid: "desc" }, { code: "asc" }] }),
    db.leaveRequest.findMany({ where: { employeeId, status: { in: ["APPROVED", "PENDING"] }, fromDate: { gte: day(`${year}-01-01`), lte: day(`${year}-12-31`) } } }),
  ]);
  return types.map((t) => {
    const mine = requests.filter((r) => r.leaveTypeId === t.id);
    const taken = mine.filter((r) => r.status === "APPROVED").reduce((s, r) => s + r.halfDays, 0);
    const pending = mine.filter((r) => r.status === "PENDING").reduce((s, r) => s + r.halfDays, 0);
    const allowance = t.daysPerYear == null ? null : t.daysPerYear * 2;
    return { leaveType: t, allowance, taken, pending, available: allowance == null ? null : allowance - taken - pending };
  });
}

/** An employee applies for leave; it waits for HR approval. */
export async function applyLeave(employeeId: string, raw: z.input<typeof zLeaveInput>) {
  const input = zLeaveInput.parse(raw);
  const employee = await db.employee.findUnique({ where: { id: employeeId } });
  if (!employee?.active) throw new AppError(400, "INACTIVE", "This employee record is not active");
  const type = await db.leaveType.findUnique({ where: { id: input.leaveTypeId } });
  if (!type?.active) throw new AppError(400, "TYPE", "Choose a leave type");
  const [rules, holidays] = await Promise.all([workRules(), holidaySet(input.fromDate, input.toDate)]);
  const halfDays = leaveHalfDays(input.fromDate, input.toDate, input.halfDay, rules, holidays);
  if (halfDays === 0) throw new AppError(400, "NO_DAYS", "Those days are all weekly offs or holidays");
  const overlap = await db.leaveRequest.findFirst({
    where: { employeeId, status: { in: ["PENDING", "APPROVED"] }, fromDate: { lte: day(input.toDate) }, toDate: { gte: day(input.fromDate) } },
  });
  if (overlap) throw new AppError(409, "OVERLAP", `You already have leave from ${iso(overlap.fromDate)} to ${iso(overlap.toDate)}`);
  if (type.daysPerYear != null) {
    const b = (await leaveBalances(employeeId, Number(input.fromDate.slice(0, 4)))).find((x) => x.leaveType.id === type.id);
    if (b && b.available != null && b.available < halfDays) {
      throw new AppError(400, "BALANCE", `Only ${fmtHalfDays(Math.max(0, b.available))} of ${type.name.toLowerCase()} left this year (including pending requests)`);
    }
  }
  return db.leaveRequest.create({
    data: { employeeId, leaveTypeId: type.id, fromDate: day(input.fromDate), toDate: day(input.toDate), halfDay: input.halfDay, halfDays, reason: input.reason },
  });
}

/** HR approves or rejects a pending request. */
export async function decideLeave(id: string, approve: boolean, note: string | null, userId?: string) {
  const r = await db.leaveRequest.findUnique({ where: { id } });
  if (!r) throw new AppError(404, "NOT_FOUND", "Leave request not found");
  if (r.status !== "PENDING") throw new AppError(409, "DECIDED", `This request is already ${r.status.toLowerCase()}`);
  if (!approve && !note) throw new AppError(400, "NOTE", "Give a reason for rejecting");
  return db.leaveRequest.update({ where: { id }, data: { status: approve ? "APPROVED" : "REJECTED", decisionNote: note, decidedById: userId ?? null, decidedAt: new Date() } });
}

/**
 * Cancel a request. The employee can cancel a pending request, or approved leave that hasn't started;
 * HR can cancel any pending or approved request.
 */
export async function cancelLeave(id: string, by: { employeeId?: string; hr?: boolean; userId?: string }, today: string) {
  const r = await db.leaveRequest.findUnique({ where: { id } });
  if (!r || (!by.hr && r.employeeId !== by.employeeId)) throw new AppError(404, "NOT_FOUND", "Leave request not found");
  if (r.status !== "PENDING" && r.status !== "APPROVED") throw new AppError(409, "CLOSED", `This request is already ${r.status.toLowerCase()}`);
  if (!by.hr && r.status === "APPROVED" && iso(r.fromDate) <= today) throw new AppError(400, "STARTED", "This leave has started; ask HR to change it");
  return db.leaveRequest.update({ where: { id }, data: { status: "CANCELLED", decidedById: by.userId ?? r.decidedById, decidedAt: new Date() } });
}
