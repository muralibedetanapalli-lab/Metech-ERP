"use server";

import { db } from "@/server/db";
import { requireSelf, requireUser } from "@/server/auth/session";
import { hashPassword, passwordPolicy, verifyPassword } from "@/server/auth/password";
import { req, run, str } from "@/server/action";
import { AppError } from "@/server/errors";
import { checkIn, checkOut } from "@/server/hr/attendance";
import { applyLeave, cancelLeave } from "@/server/hr/leave";
import { fmtHalfDays } from "@/lib/hr";
import { todayIso } from "@/lib/dates";
import type { ActionState } from "@/lib/action-state";

const PATHS = ["/me", "/hr", "/hr/attendance", "/hr/leave"];

async function me() {
  const { employee } = await requireSelf();
  if (!employee) throw new AppError(403, "NO_EMPLOYEE", "Your login isn't linked to an employee record; ask HR");
  return employee;
}

export async function checkInAction(_p: ActionState): Promise<ActionState> {
  return run(async () => {
    await checkIn((await me()).id);
    return "Checked in";
  }, PATHS);
}

export async function checkOutAction(_p: ActionState): Promise<ActionState> {
  return run(async () => {
    await checkOut((await me()).id);
    return "Checked out";
  }, PATHS);
}

export async function applyLeaveAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const r = await applyLeave((await me()).id, {
      leaveTypeId: req(fd, "leaveTypeId", "Leave type"),
      fromDate: req(fd, "fromDate", "From"),
      toDate: str(fd, "toDate"),
      halfDay: fd.get("halfDay") === "on",
      reason: req(fd, "reason", "Reason"),
    });
    return `Leave request sent for ${fmtHalfDays(r.halfDays)}; HR will approve it`;
  }, PATHS);
}

export async function cancelMyLeaveAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const e = await me();
    await cancelLeave(req(fd, "id"), { employeeId: e.id, userId: e.userId ?? undefined }, todayIso());
    return "Leave request cancelled";
  }, PATHS);
}

export async function changeMyPasswordAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const u = await requireUser({ employee: true });
    const user = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    if (!(await verifyPassword(req(fd, "current", "Current password"), user.passwordHash))) throw new AppError(400, "WRONG", "Current password is wrong");
    const next = req(fd, "next", "New password");
    if (!passwordPolicy.test(next)) throw new AppError(400, "WEAK", passwordPolicy.message);
    await db.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(next) } });
    return "Password changed";
  });
}
