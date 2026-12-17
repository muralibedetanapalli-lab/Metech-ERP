import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { addMember, createTicket, getTicket, listTickets, postUpdate, removeMember, ticketProjects, transferTicket, type Actor } from "@/server/projects/tickets";
import { resetDb } from "./helpers";

async function user(name: string, role: "OWNER" | "CUSTOM" | "EMPLOYEE" = "CUSTOM", perms: string[] = []): Promise<Actor> {
  const u = await db.user.create({ data: { name, email: `${name.toLowerCase()}@veloft.test`, passwordHash: "x", role } });
  return { id: u.id, role, perms: role === "OWNER" ? ["*"] : perms };
}

describe("project tickets (integration)", () => {
  let owner: Actor, asha: Actor, ravi: Actor, meena: Actor, outsider: Actor, pm: Actor;
  let projectId: string;

  beforeEach(async () => {
    await resetDb();
    owner = await user("Owner", "OWNER");
    asha = await user("Asha", "CUSTOM", ["crm.leads.edit"]);
    ravi = await user("Ravi", "EMPLOYEE");
    meena = await user("Meena", "EMPLOYEE");
    outsider = await user("Outsider", "CUSTOM", ["erp.projects.view"]);
    pm = await user("PM", "CUSTOM", ["erp.projects.edit", "erp.tickets.all"]);
    projectId = (await db.costCentre.create({ data: { code: "TENTOS", name: "TentOs", kind: "PROJECT" } })).id;
    for (const u of [asha, ravi, meena]) await addMember(owner, projectId, u.id);
  });

  it("members open tickets, the assignee updates, transfers and closes them, and history records it all", async () => {
    const t = await createTicket(asha, { projectId, title: "Login page broken", description: "500 on submit", assigneeId: ravi.id, priority: "HIGH" });
    expect(t).toMatchObject({ number: 1, status: "OPEN", assigneeId: ravi.id, createdById: asha.id, priority: "HIGH" });
    const t2 = await createTicket(ravi, { projectId, title: "Second", assigneeId: ravi.id });
    expect(t2.number).toBe(2);

    // Someone else in the project can comment, but not change status or transfer.
    await postUpdate(meena, t.id, { body: "Seeing it too" });
    await expect(postUpdate(meena, t.id, { status: "CLOSED" })).rejects.toThrow(/Only the assignee/);
    await expect(transferTicket(meena, t.id, { toUserId: meena.id })).rejects.toThrow(/Only the assignee/);
    await expect(postUpdate(ravi, t.id, { body: "  " })).rejects.toThrow(/Write an update/);

    await postUpdate(ravi, t.id, { body: "Looking into it", status: "IN_PROGRESS" });
    await expect(transferTicket(ravi, t.id, { toUserId: outsider.id })).rejects.toThrow(/member of the project/);
    await expect(transferTicket(ravi, t.id, { toUserId: ravi.id })).rejects.toThrow(/already assigned/);
    await transferTicket(ravi, t.id, { toUserId: meena.id, note: "Meena owns auth" });

    // Ravi is no longer the assignee.
    await expect(postUpdate(ravi, t.id, { status: "CLOSED" })).rejects.toThrow(/Only the assignee/);
    const closed = await postUpdate(meena, t.id, { body: "Fixed in 1.4.2", status: "CLOSED" });
    expect(closed.status).toBe("CLOSED");
    expect(closed.closedAt).toBeInstanceOf(Date);
    await expect(transferTicket(meena, t.id, { toUserId: asha.id })).rejects.toThrow(/Reopen it first/);
    const reopened = await postUpdate(meena, t.id, { status: "OPEN" });
    expect(reopened.closedAt).toBeNull();

    const { ticket, works } = await getTicket(meena, t.id);
    expect(works).toBe(true);
    expect(ticket.events.map((e) => [e.kind, e.actor?.name, e.fromUser?.name ?? null, e.toUser?.name ?? null, e.fromStatus, e.toStatus, e.body])).toEqual([
      ["CREATED", "Asha", null, "Ravi", null, "OPEN", null],
      ["UPDATE", "Meena", null, null, null, null, "Seeing it too"],
      ["UPDATE", "Ravi", null, null, "OPEN", "IN_PROGRESS", "Looking into it"],
      ["TRANSFER", "Ravi", "Ravi", "Meena", null, null, "Meena owns auth"],
      ["UPDATE", "Meena", null, null, "IN_PROGRESS", "CLOSED", "Fixed in 1.4.2"],
      ["UPDATE", "Meena", null, null, "CLOSED", "OPEN", null],
    ]);
  });

  it("only members (or ticket managers) see a project's tickets, and assignees must be members", async () => {
    const t = await createTicket(asha, { projectId, title: "A", assigneeId: ravi.id });
    await expect(createTicket(outsider, { projectId, title: "B", assigneeId: ravi.id })).rejects.toThrow(/not a member/);
    await expect(createTicket(asha, { projectId, title: "B", assigneeId: outsider.id })).rejects.toThrow(/must be a member/);
    await expect(getTicket(outsider, t.id)).rejects.toThrow(/not a member/);
    await expect(listTickets(outsider, { projectId, view: "all" })).rejects.toThrow(/not a member/);
    expect(await listTickets(outsider, { view: "all" })).toHaveLength(0);
    expect(await ticketProjects(outsider)).toHaveLength(0);

    // A ticket manager sees every project and can act like the assignee without being a member.
    expect((await ticketProjects(pm)).map((p) => p.code)).toEqual(["TENTOS"]);
    expect((await getTicket(pm, t.id)).works).toBe(true);
    await transferTicket(pm, t.id, { toUserId: asha.id, note: "Rebalancing" });
    expect((await getTicket(asha, t.id)).ticket.assigneeId).toBe(asha.id);
    // Owner has every right.
    await postUpdate(owner, t.id, { status: "CLOSED" });
  });

  it("lists mine / open / closed, across projects and per project", async () => {
    const other = (await db.costCentre.create({ data: { code: "DUKAAN", name: "Dukaan", kind: "PROJECT" } })).id;
    await addMember(owner, other, ravi.id);
    const a = await createTicket(asha, { projectId, title: "A", assigneeId: ravi.id });
    await createTicket(asha, { projectId, title: "B", assigneeId: meena.id });
    await createTicket(ravi, { projectId: other, title: "C", assigneeId: ravi.id });
    await postUpdate(ravi, a.id, { status: "CLOSED" });

    const titles = async (actor: Actor, opts: Parameters<typeof listTickets>[1]) => (await listTickets(actor, opts)).map((t) => t.title).sort();
    expect(await titles(ravi, { view: "mine" })).toEqual(["C"]);
    expect(await titles(ravi, { view: "all" })).toEqual(["A", "B", "C"]);
    expect(await titles(asha, { view: "all" })).toEqual(["A", "B"]);
    expect(await titles(ravi, { projectId, view: "open" })).toEqual(["B"]);
    expect(await titles(ravi, { projectId, view: "closed" })).toEqual(["A"]);
    expect(await titles(asha, { view: "all", createdByMe: true })).toEqual(["A", "B"]);
    expect((await ticketProjects(ravi)).map((p) => [p.code, p._count.tickets])).toEqual([
      ["DUKAAN", 1],
      ["TENTOS", 1],
    ]);
  });

  it("manages members: only project editors, and not while they hold open tickets", async () => {
    await expect(addMember(asha, projectId, outsider.id)).rejects.toThrow(/edit projects/);
    await addMember(pm, projectId, outsider.id);
    await addMember(pm, projectId, outsider.id); // already a member: no error
    expect(await db.projectMember.count({ where: { projectId } })).toBe(4);

    const t = await createTicket(asha, { projectId, title: "A", assigneeId: outsider.id });
    await expect(removeMember(pm, projectId, outsider.id)).rejects.toThrow(/1 open ticket/);
    await postUpdate(outsider, t.id, { status: "CLOSED" });
    await removeMember(pm, projectId, outsider.id);
    await expect(getTicket(outsider, t.id)).rejects.toThrow(/not a member/);

    const dept = await db.costCentre.create({ data: { code: "OPS", name: "Ops", kind: "DEPARTMENT" } });
    await expect(addMember(owner, dept.id, asha.id)).rejects.toThrow(/Project not found/);
  });

  it("keeps the history when a login is deleted, leaving the ticket for a manager to transfer", async () => {
    const t = await createTicket(asha, { projectId, title: "A", assigneeId: ravi.id });
    await db.user.delete({ where: { id: ravi.id } });
    const { ticket } = await getTicket(pm, t.id);
    expect(ticket.assigneeId).toBeNull();
    expect(ticket.events[0]).toMatchObject({ kind: "CREATED", toUserId: null });
    await transferTicket(pm, t.id, { toUserId: meena.id });
    expect((await getTicket(meena, t.id)).ticket.assigneeId).toBe(meena.id);
  });
});
