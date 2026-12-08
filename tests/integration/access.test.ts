import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { checkAssignment, deleteAccessRole, deleteUser, roleForDesignation, saveAccessRole } from "@/server/auth/access-roles";
import { assertDealInScope, crmScope } from "@/server/crm/scope";
import { createEmployee, giveLogin } from "@/server/hr/employees";
import { teamIds } from "@/server/hr/team";
import { can } from "@/lib/permissions";
import { resetDb } from "./helpers";

const role = (key: "OWNER" | "EMPLOYEE" | "SALES") => db.accessRole.findUniqueOrThrow({ where: { key } });
const named = (name: string) => db.accessRole.findUniqueOrThrow({ where: { name } });
async function user(email: string, roleId: string) {
  const r = await db.accessRole.findUniqueOrThrow({ where: { id: roleId } });
  const u = await db.user.create({ data: { name: email, email, role: r.key ?? "CUSTOM", accessRoleId: r.id, passwordHash: "x" } });
  return { ...u, perms: u.role === "OWNER" ? ["*"] : r.permissions };
}

describe("access roles (integration)", () => {
  beforeEach(resetDb);

  it("creates, edits and deletes custom roles; built-ins are protected", async () => {
    const r = await saveAccessRole(null, { name: "Telecaller", permissions: ["crm.leads.edit", "crm.leads.view", "nope.edit"], designations: [" Telecaller ", "telecaller", ""] });
    expect(r.permissions).toEqual(["crm.leads.edit"]);
    expect(r.designations).toEqual(["Telecaller", "telecaller"]);
    await expect(saveAccessRole(null, { name: "telecaller", permissions: [], designations: [] })).rejects.toThrow(/already/);

    const owner = await role("OWNER");
    const kept = await saveAccessRole(owner.id, { name: "Boss", description: "Founders", permissions: [], designations: ["Director"] });
    expect(kept).toMatchObject({ name: "Owner / Admin", permissions: ["*"], description: "Founders", designations: ["Director"] });
    await expect(deleteAccessRole(owner.id)).rejects.toThrow(/Built-in/);

    await user("t@x.in", r.id);
    await expect(deleteAccessRole(r.id)).rejects.toThrow(/still have/);
  });

  it("guards who can assign which role", async () => {
    const owner = await user("o@x.in", (await role("OWNER")).id);
    const admin = await saveAccessRole(null, { name: "Office admin", permissions: ["sys.settings.edit"], designations: [] });
    const manager = await user("m@x.in", admin.id);
    const sales = await role("SALES");

    await expect(checkAssignment(manager, null, (await role("OWNER")).id)).rejects.toThrow(/Only an owner/);
    await expect(checkAssignment(manager, owner.id, sales.id)).rejects.toThrow(/owner's access/);
    await expect(checkAssignment(manager, manager.id, sales.id)).rejects.toThrow(/your own access/);
    await expect(checkAssignment(owner, owner.id, sales.id)).rejects.toThrow(/your own access/);
    expect((await checkAssignment(manager, null, sales.id)).id).toBe(sales.id);

    const owner2 = await user("o2@x.in", (await role("OWNER")).id);
    expect((await checkAssignment(owner, owner2.id, sales.id)).id).toBe(sales.id);
  });

  it("suggests a role from the designation and gives logins with it", async () => {
    expect((await roleForDesignation("hod sales")).name).toBe("Head of Sales");
    expect((await roleForDesignation("Intern")).key).toBe("EMPLOYEE");
    const e = await createEmployee({ code: "S1", name: "Sana", designation: "HOD Sales", joinDate: "2026-01-01", basic: 1 });
    const hos = await named("Head of Sales");
    const r = await giveLogin(e.id, "sana@x.in", "Sana@12345", hos.id);
    expect(r.user).toMatchObject({ role: "CUSTOM", accessRoleId: hos.id });
    const e2 = await createEmployee({ code: "S2", name: "Ravi", joinDate: "2026-01-01", basic: 1 });
    const r2 = await giveLogin(e2.id, "ravi@x.in", "Ravi@12345");
    expect(r2.user.role).toBe("EMPLOYEE");
  });

  it("limits CRM to own records without 'see everyone's'", async () => {
    const execRole = await named("Sales Executive");
    const exec = await user("e@x.in", execRole.id);
    const other = await user("f@x.in", execRole.id);
    const head = await user("h@x.in", (await named("Head of Sales")).id);
    const stage = await db.pipelineStage.create({ data: { name: "New", sortOrder: 1, isLead: true } });
    const mine = await db.deal.create({ data: { title: "Mine", stageId: stage.id, ownerId: exec.id } });
    const theirs = await db.deal.create({ data: { title: "Theirs", stageId: stage.id, ownerId: other.id } });

    expect(can(exec, "crm.leads.edit")).toBe(true);
    expect((await db.deal.findMany({ where: crmScope(exec).deals })).map((d) => d.title)).toEqual(["Mine"]);
    expect(await db.deal.count({ where: crmScope(head).deals })).toBe(2);
    await expect(assertDealInScope(exec, mine.id)).resolves.toBeUndefined();
    await expect(assertDealInScope(exec, theirs.id)).rejects.toThrow(/your own/);
    await expect(assertDealInScope(head, theirs.id)).resolves.toBeUndefined();
  });

  it("finds a manager's team: direct reports and their department", async () => {
    const boss = await createEmployee({ code: "B1", name: "Boss", joinDate: "2026-01-01", basic: 1 });
    const dept = await db.department.create({ data: { name: "Sales", headId: boss.id } });
    const a = await createEmployee({ code: "A1", name: "A", managerId: boss.id, joinDate: "2026-01-01", basic: 1 });
    const b = await createEmployee({ code: "B2", name: "B", departmentId: dept.id, joinDate: "2026-01-01", basic: 1 });
    await createEmployee({ code: "C1", name: "C", joinDate: "2026-01-01", basic: 1 });
    expect((await teamIds(boss.id)).sort()).toEqual([a.id, b.id].sort());
    expect(await teamIds(a.id)).toEqual([]);
  });

  it("deletes users but keeps their history and at least one owner", async () => {
    const owner = await user("o@x.in", (await role("OWNER")).id);
    const admin = await user("a@x.in", (await saveAccessRole(null, { name: "Office admin", permissions: ["sys.settings.edit"], designations: [] })).id);
    const sales = await user("s@x.in", (await role("SALES")).id);
    const stage = await db.pipelineStage.create({ data: { name: "New", sortOrder: 1, isLead: true } });
    const deal = await db.deal.create({ data: { title: "Kept", stageId: stage.id, ownerId: sales.id } });
    const e = await createEmployee({ code: "S1", name: "Sana", joinDate: "2026-01-01", basic: 1 });
    await db.employee.update({ where: { id: e.id }, data: { userId: sales.id } });

    await expect(deleteUser(admin, admin.id)).rejects.toThrow(/your own/);
    await expect(deleteUser(admin, owner.id)).rejects.toThrow(/Only an owner/);
    await deleteUser(admin, sales.id);
    expect(await db.user.count({ where: { id: sales.id } })).toBe(0);
    expect((await db.deal.findUniqueOrThrow({ where: { id: deal.id } })).ownerId).toBeNull();
    expect((await db.employee.findUniqueOrThrow({ where: { id: e.id } })).userId).toBeNull();
    expect(await db.auditLog.findFirst({ where: { action: "user.delete", entityId: sales.id } })).toMatchObject({ actorId: admin.id });

    const owner2 = await user("o2@x.in", (await role("OWNER")).id);
    await deleteUser(owner, owner2.id);
    const ownerRow = await db.user.findUniqueOrThrow({ where: { id: owner.id } });
    await expect(deleteUser({ id: "someone", role: "OWNER" }, ownerRow.id)).rejects.toThrow(/at least one active owner/);
  });
});
