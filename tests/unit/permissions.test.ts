import { describe, expect, it } from "vitest";
import { DEFAULT_ROLES, areaForPath, can, isSelfServicePath, levelOf, normalisePerms, summarise } from "@/lib/permissions";

const role = (name: string) => DEFAULT_ROLES.find((r) => r.name === name)!;
const as = (name: string, kind: "CUSTOM" | "OWNER" | "EMPLOYEE" | "SALES" = "CUSTOM") => ({ role: kind, perms: role(name).perms });

describe("permissions", () => {
  it("edit includes view; owner has everything; employees nothing", () => {
    const u = { role: "CUSTOM" as const, perms: ["crm.leads.edit", "acc.sales.view"] };
    expect(can(u, "crm.leads.view")).toBe(true);
    expect(can(u, "crm.leads.edit")).toBe(true);
    expect(can(u, "acc.sales.edit")).toBe(false);
    expect(can(u, "crm.deals.view")).toBe(false);
    expect(can({ role: "OWNER", perms: ["*"] }, "sys.settings.edit")).toBe(true);
    expect(can({ role: "EMPLOYEE", perms: ["*"] }, "crm.contacts.view")).toBe(false);
  });

  it("normalises permission lists", () => {
    expect(normalisePerms(["crm.leads.view", "crm.leads.edit", "bogus.edit", "acc.reports.edit", "acc.reports.view", "crm.all", "sys.settings.view"])).toEqual(["acc.reports.view", "crm.all", "crm.leads.edit"]);
    expect(levelOf(["crm.leads.edit"], "crm.leads")).toBe("edit");
    expect(levelOf(["*"], "hr.payroll")).toBe("edit");
    expect(levelOf([], "hr.payroll")).toBeNull();
  });

  it("ready-made roles match common positions", () => {
    const hos = as("Head of Sales");
    expect(can(hos, "crm.deals.edit") && can(hos, "crm.all")).toBe(true);
    expect(can(hos, "acc.sales.view") && !can(hos, "acc.sales.edit")).toBe(true);
    expect(can(hos, "hr.employees.view")).toBe(false);

    const exec = as("Sales Executive");
    expect(can(exec, "crm.leads.edit") && !can(exec, "crm.all")).toBe(true);

    const hoa = as("Head of Accounts");
    expect(["acc.sales", "acc.purchase", "acc.journal", "acc.bank"].every((a) => can(hoa, `${a}.edit` as "acc.sales.edit"))).toBe(true);
    expect(can(hoa, "hr.payroll.edit") && can(hoa, "hr.salaries") && !can(hoa, "hr.employees.edit")).toBe(true);
    expect(can(hoa, "crm.deals.view")).toBe(false);

    // Built-ins keep what they could do before access roles.
    expect(can(as("HR Manager"), "hr.payroll.edit")).toBe(false);
    expect(can(as("HR Manager"), "hr.leave.edit")).toBe(true);
    expect(can(as("Accountant"), "hr.payroll.edit")).toBe(true);
    expect(can(as("Viewer"), "hr.employees.view")).toBe(false);
    expect(can(as("Sales", "SALES"), "acc.journal.view")).toBe(true);
    expect(summarise(role("Head of Sales").perms)).toContain("CRM: full");
    expect(summarise([])).toBe("Only their own workspace");
    expect(can(as("Project Manager"), "erp.tickets.all")).toBe(true);
    expect(can(exec, "erp.tickets.all")).toBe(false);
    expect(normalisePerms(["erp.tickets.all", "tickets.view"])).toEqual(["erp.tickets.all"]);
  });

  it("maps screens to areas", () => {
    expect(areaForPath("/accounting/invoices", "PURCHASE")).toBe("acc.purchase");
    expect(areaForPath("/accounting/invoices/abc")).toBe("acc.sales");
    expect(areaForPath("/accounting/ledger")).toBe("acc.journal");
    expect(areaForPath("/hr/payroll")).toBe("hr.payroll");
    expect(areaForPath("/me")).toBe("self");
    expect(areaForPath("/")).toBe("any");
    expect(areaForPath("/tickets/abc")).toBe("tickets");
    expect(isSelfServicePath("/tickets")).toBe(true);
    expect(isSelfServicePath("/tickets/project/x")).toBe(true);
    expect(isSelfServicePath("/ticketsx")).toBe(false);
    expect(isSelfServicePath("/crm/leads")).toBe(false);
  });
});
