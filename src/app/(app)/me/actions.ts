"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/server/db";
import { requireSelf, requireUser } from "@/server/auth/session";
import { hashPassword, passwordPolicy, verifyPassword } from "@/server/auth/password";
import { req, run, str } from "@/server/action";
import { AppError } from "@/server/errors";
import { checkIn, checkOut } from "@/server/hr/attendance";
import { applyLeave, cancelLeave, decideLeave } from "@/server/hr/leave";
import { teamIds } from "@/server/hr/team";
import { fmtHalfDays } from "@/lib/hr";
import { todayIso } from "@/lib/dates";
import type { ActionState } from "@/lib/action-state";

const PATHS = ["/me", "/hr", "/hr/attendance", "/hr/leave"];

async function me() {
  const { employee } = await requireSelf();
  if (!employee) throw new AppError(403, "NO_EMPLOYEE", "Your login isn't linked to an employee record; ask HR");
  return employee;
}

/** Managers and department heads approve or reject their team's leave. */
export async function teamDecideLeaveAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const { user, employee } = await requireSelf();
    if (!employee) throw new AppError(403, "NO_EMPLOYEE", "Your login isn't linked to an employee record; ask HR");
    const r = await db.leaveRequest.findUnique({ where: { id: req(fd, "id") }, select: { employeeId: true } });
    if (!r || !(await teamIds(employee.id)).includes(r.employeeId)) throw new AppError(404, "NOT_FOUND", "Leave request not found in your team");
    const approve = req(fd, "decision") === "approve";
    await decideLeave(req(fd, "id"), approve, str(fd, "note"), user.id);
    return approve ? "Leave approved" : "Leave rejected";
  }, PATHS);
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

/** First sign-in with an issued password: set your own, then carry on into the app. */
export async function setFirstPasswordAction(p: ActionState, fd: FormData): Promise<ActionState> {
  const r = await changeMyPasswordAction(p, fd);
  if (r.ok) {
    // The form lives in the shared layout: refresh it, otherwise redirecting to the same page keeps showing it.
    revalidatePath("/", "layout");
    redirect("/");
  }
  return r;
}

export async function changeMyPasswordAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const u = await requireUser({ employee: true });
    const user = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    if (!(await verifyPassword(req(fd, "current", "Current password"), user.passwordHash))) throw new AppError(400, "WRONG", "Current password is wrong");
    const next = req(fd, "next", "New password");
    if (!passwordPolicy.test(next)) throw new AppError(400, "WEAK", passwordPolicy.message);
    if (await verifyPassword(next, user.passwordHash)) throw new AppError(400, "SAME", "Choose a password different from the current one");
    await db.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(next), mustChangePassword: false } });
    return "Password changed";
  });
}
