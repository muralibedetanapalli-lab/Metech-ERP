"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/server/auth/session";
import { req, run, str } from "@/server/action";
import { addMember, createTicket, postUpdate, removeMember, transferTicket } from "@/server/projects/tickets";
import { db } from "@/server/db";
import { ticketKey } from "@/lib/tickets";
import type { ActionState } from "@/lib/action-state";

// Self-service (EMPLOYEE) users work on tickets too: membership decides what they can do.
const actor = () => requireUser({ employee: true });

const ticketPaths = (ticketId: string, projectId: string) => [`/tickets/${ticketId}`, `/tickets/project/${projectId}`, "/tickets"];

export async function createTicketAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const projectId = req(fd, "projectId");
  let id: string | null = null;
  const state = await run(async () => {
    const t = await createTicket(await actor(), {
      projectId,
      title: req(fd, "title", "Title"),
      description: str(fd, "description"),
      assigneeId: req(fd, "assigneeId", "Assignee"),
      priority: (str(fd, "priority") ?? "MEDIUM") as "MEDIUM",
    });
    id = t.id;
  }, [`/tickets/project/${projectId}`, "/tickets"]);
  if (id) redirect(`/tickets/${id}`);
  return state;
}

export async function postUpdateAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = req(fd, "id");
  return run(async () => {
    const close = fd.get("close") === "1";
    const t = await postUpdate(await actor(), id, { body: str(fd, "body"), status: close ? "CLOSED" : ((str(fd, "status") as "OPEN" | null) ?? null) });
    return t.status === "CLOSED" && close ? "Ticket closed" : "Update posted";
  }, ticketPaths(id, req(fd, "projectId")));
}

export async function transferTicketAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = req(fd, "id");
  return run(async () => {
    const t = await transferTicket(await actor(), id, { toUserId: req(fd, "toUserId", "New assignee"), note: str(fd, "note") });
    const [to, p] = await Promise.all([db.user.findUnique({ where: { id: t.assigneeId! }, select: { name: true } }), db.costCentre.findUnique({ where: { id: t.projectId }, select: { code: true } })]);
    return `${ticketKey(p?.code ?? "", t.number)} transferred to ${to?.name ?? "them"}`;
  }, ticketPaths(id, req(fd, "projectId")));
}

const memberPaths = (projectId: string) => [`/erp/projects/${projectId}`, `/tickets/project/${projectId}`, "/tickets"];

export async function addMemberAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const projectId = req(fd, "projectId");
  return run(async () => {
    await addMember(await actor(), projectId, req(fd, "userId", "User"));
    return "Member added";
  }, memberPaths(projectId));
}

export async function removeMemberAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const projectId = req(fd, "projectId");
  return run(async () => {
    await removeMember(await actor(), projectId, req(fd, "userId", "User"));
    return "Member removed";
  }, memberPaths(projectId));
}
