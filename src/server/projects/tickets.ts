import "server-only";
import { z } from "zod";
import { db } from "@/server/db";
import { AppError } from "@/server/errors";
import { can, type Grants } from "@/lib/permissions";
import { TICKET_PRIORITY_KEYS, TICKET_STATUS_KEYS, statusLabel, type TicketStatus } from "@/lib/tickets";

/**
 * Project tickets, Jira-style. A project's members (ProjectMember) see its tickets and can open one, assigning it to
 * any member. The assignee posts updates (a comment, a status change or both), closes the ticket or transfers it to
 * another member. Users with "erp.tickets.all" see every project and can do what an assignee can. Every change is a
 * TicketEvent, so the ticket page shows its full history.
 */

export type Actor = Grants & { id: string };

const forbidden = (msg: string) => new AppError(403, "FORBIDDEN", msg);
const userSelect = { id: true, name: true, email: true } as const;

/** Sees and manages every project's tickets. */
export const isTicketManager = (actor: Grants) => can(actor, "erp.tickets.all");
/** Adds and removes project members. */
export const canManageMembers = (actor: Grants) => can(actor, "erp.projects.edit");

async function loadProject(projectId: string) {
  const p = await db.costCentre.findUnique({ where: { id: projectId } });
  if (!p || p.kind !== "PROJECT") throw new AppError(404, "NOT_FOUND", "Project not found");
  return p;
}

const isMember = async (projectId: string, userId: string) => !!(await db.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } }));

/** The project, if the actor may see its tickets (member or ticket manager); otherwise a 403. */
export async function projectForActor(actor: Actor, projectId: string) {
  const project = await loadProject(projectId);
  const member = await isMember(projectId, actor.id);
  if (!member && !isTicketManager(actor)) throw forbidden("You are not a member of this project");
  return { project, member };
}

/** Projects whose tickets the actor can see, with their open-ticket counts. */
export async function ticketProjects(actor: Actor) {
  const where = isTicketManager(actor) ? { kind: "PROJECT" } : { kind: "PROJECT", members: { some: { userId: actor.id } } };
  return db.costCentre.findMany({
    where,
    select: { id: true, code: true, name: true, active: true, _count: { select: { members: true, tickets: { where: { status: { not: "CLOSED" } } } } } },
    orderBy: [{ active: "desc" }, { name: "asc" }],
  });
}

export function listMembers(projectId: string) {
  return db.projectMember.findMany({ where: { projectId }, include: { user: { select: { ...userSelect, active: true, role: true } } }, orderBy: { user: { name: "asc" } } });
}

export async function addMember(actor: Actor, projectId: string, userId: string) {
  if (!canManageMembers(actor)) throw forbidden("Only users who can edit projects manage their members");
  await loadProject(projectId);
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user || !user.active) throw new AppError(400, "BAD_USER", "Choose an active user");
  return db.projectMember.upsert({ where: { projectId_userId: { projectId, userId } }, update: {}, create: { projectId, userId, addedById: actor.id } });
}

/** Remove a member; their open tickets must be transferred first, so no ticket is left with someone who can't see it. */
export async function removeMember(actor: Actor, projectId: string, userId: string) {
  if (!canManageMembers(actor)) throw forbidden("Only users who can edit projects manage their members");
  const open = await db.ticket.count({ where: { projectId, assigneeId: userId, status: { not: "CLOSED" } } });
  if (open) throw new AppError(400, "HAS_TICKETS", `They have ${open} open ticket${open === 1 ? "" : "s"} in this project. Transfer ${open === 1 ? "it" : "them"} to another member first.`);
  await db.projectMember.delete({ where: { projectId_userId: { projectId, userId } } });
}

export const zNewTicket = z.object({
  projectId: z.string().min(1),
  title: z.string().trim().min(1, "Title is required").max(200),
  description: z.string().trim().max(10_000).optional().nullable().transform((v) => v || null),
  assigneeId: z.string().min(1, "Choose who works on it"),
  priority: z.enum(TICKET_PRIORITY_KEYS).default("MEDIUM"),
});
export type NewTicket = z.input<typeof zNewTicket>;

export async function createTicket(actor: Actor, raw: NewTicket) {
  const input = zNewTicket.parse(raw);
  await projectForActor(actor, input.projectId);
  if (!(await isMember(input.projectId, input.assigneeId))) throw new AppError(400, "NOT_MEMBER", "The assignee must be a member of the project");
  return db.$transaction(async (tx) => {
    const { ticketSeq } = await tx.costCentre.update({ where: { id: input.projectId }, data: { ticketSeq: { increment: 1 } }, select: { ticketSeq: true } });
    return tx.ticket.create({
      data: {
        projectId: input.projectId,
        number: ticketSeq,
        title: input.title,
        description: input.description,
        priority: input.priority,
        assigneeId: input.assigneeId,
        createdById: actor.id,
        events: { create: { kind: "CREATED", actorId: actor.id, toUserId: input.assigneeId, toStatus: "OPEN" } },
      },
    });
  });
}

/** A ticket the actor may see, with what they may do on it. */
async function ticketForActor(actor: Actor, ticketId: string) {
  const ticket = await db.ticket.findUnique({ where: { id: ticketId } });
  if (!ticket) throw new AppError(404, "NOT_FOUND", "Ticket not found");
  const { member } = await projectForActor(actor, ticket.projectId);
  const manager = isTicketManager(actor);
  return { ticket, member, manager, works: ticket.assigneeId === actor.id || manager };
}

export const zTicketUpdate = z.object({
  body: z.string().trim().max(10_000).optional().nullable().transform((v) => v || null),
  status: z.enum(TICKET_STATUS_KEYS).optional().nullable(),
});

/**
 * Post an update: a comment, a status change, or both. Only the assignee (or a ticket manager) changes the status;
 * any other member can comment.
 */
export async function postUpdate(actor: Actor, ticketId: string, raw: z.input<typeof zTicketUpdate>) {
  const input = zTicketUpdate.parse(raw);
  const { ticket, works } = await ticketForActor(actor, ticketId);
  const to: TicketStatus | null = input.status && input.status !== ticket.status ? input.status : null;
  if (to && !works) throw forbidden("Only the assignee can change this ticket's status");
  if (!to && !input.body) throw new AppError(400, "EMPTY", "Write an update or change the status");
  return db.$transaction(async (tx) => {
    await tx.ticketEvent.create({ data: { ticketId, kind: "UPDATE", actorId: actor.id, body: input.body, ...(to ? { fromStatus: ticket.status, toStatus: to } : {}) } });
    return tx.ticket.update({
      where: { id: ticketId },
      // updatedAt also moves for a plain comment, so lists sort by latest activity.
      data: to ? { status: to, closedAt: to === "CLOSED" ? new Date() : null } : { updatedAt: new Date() },
    });
  });
}

/** Hand the ticket to another project member, with an optional note. */
export async function transferTicket(actor: Actor, ticketId: string, raw: { toUserId: string; note?: string | null }) {
  const { ticket, works } = await ticketForActor(actor, ticketId);
  if (!works) throw forbidden("Only the assignee can transfer this ticket");
  if (ticket.status === "CLOSED") throw new AppError(400, "CLOSED", `This ticket is ${statusLabel("CLOSED").toLowerCase()}. Reopen it first.`);
  const toUserId = z.string().min(1, "Choose who to transfer it to").parse(raw.toUserId);
  if (toUserId === ticket.assigneeId) throw new AppError(400, "SAME", "It is already assigned to them");
  if (!(await isMember(ticket.projectId, toUserId))) throw new AppError(400, "NOT_MEMBER", "You can only transfer to a member of the project");
  const note = raw.note?.trim() || null;
  return db.$transaction(async (tx) => {
    await tx.ticketEvent.create({ data: { ticketId, kind: "TRANSFER", actorId: actor.id, fromUserId: ticket.assigneeId, toUserId, body: note } });
    return tx.ticket.update({ where: { id: ticketId }, data: { assigneeId: toUserId } });
  });
}

export type TicketView = "mine" | "open" | "closed" | "all";
export const TICKET_VIEWS: Record<TicketView, string> = { mine: "Assigned to me", open: "Open", closed: "Closed", all: "All" };
export const asView = (v: string | undefined, fallback: TicketView): TicketView => (v && v in TICKET_VIEWS ? (v as TicketView) : fallback);

/**
 * Tickets the actor can see. With a project: that project's tickets (the actor must have access). Without one:
 * across every project they can see.
 */
export async function listTickets(actor: Actor, opts: { projectId?: string; view: TicketView; createdByMe?: boolean }) {
  const scope = opts.projectId
    ? (await projectForActor(actor, opts.projectId), { projectId: opts.projectId })
    : isTicketManager(actor)
      ? {}
      : { project: { members: { some: { userId: actor.id } } } };
  const view =
    opts.view === "mine"
      ? { assigneeId: actor.id, status: { not: "CLOSED" } }
      : opts.view === "open"
        ? { status: { not: "CLOSED" } }
        : opts.view === "closed"
          ? { status: "CLOSED" }
          : {};
  return db.ticket.findMany({
    where: { ...scope, ...view, ...(opts.createdByMe ? { createdById: actor.id } : {}) },
    include: { project: { select: { id: true, code: true, name: true } }, assignee: { select: userSelect }, createdBy: { select: userSelect } },
    orderBy: [{ updatedAt: "desc" }],
    take: 300,
  });
}

/** A ticket with its full history and what the actor may do. */
export async function getTicket(actor: Actor, ticketId: string) {
  const access = await ticketForActor(actor, ticketId);
  const ticket = await db.ticket.findUniqueOrThrow({
    where: { id: ticketId },
    include: {
      project: { select: { id: true, code: true, name: true } },
      assignee: { select: userSelect },
      createdBy: { select: userSelect },
      events: { include: { actor: { select: userSelect }, fromUser: { select: userSelect }, toUser: { select: userSelect } }, orderBy: { createdAt: "asc" } },
    },
  });
  return { ticket, member: access.member, manager: access.manager, works: access.works };
}
