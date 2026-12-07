import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { can, type Grants } from "@/lib/permissions";

/**
 * Which CRM records a user may see and change. With "crm.all" everything; otherwise only the leads and deals they
 * own, and tasks assigned to them or on their deals.
 */
export function crmScope(user: Grants & { id: string }) {
  const own = !can(user, "crm.all");
  return {
    own,
    deals: (own ? { ownerId: user.id } : {}) satisfies Prisma.DealWhereInput,
    tasks: (own ? { OR: [{ assigneeId: user.id }, { deal: { ownerId: user.id } }] } : {}) satisfies Prisma.ActivityWhereInput,
  };
}

/** Throw unless the user may change this deal. */
export async function assertDealInScope(user: Grants & { id: string }, dealId: string) {
  const scope = crmScope(user);
  if (!scope.own) return;
  const d = await db.deal.findUnique({ where: { id: dealId }, select: { ownerId: true } });
  if (!d || d.ownerId !== user.id) throw new AppError(403, "NOT_YOURS", "You can only change your own leads and deals.");
}

/** Throw unless the user may change this task. */
export async function assertTaskInScope(user: Grants & { id: string }, activityId: string) {
  const scope = crmScope(user);
  if (!scope.own) return;
  const n = await db.activity.count({ where: { id: activityId, ...scope.tasks } });
  if (!n) throw new AppError(403, "NOT_YOURS", "You can only change your own tasks.");
}
