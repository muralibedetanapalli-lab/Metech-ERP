import type { Role } from "@/server/auth/jwt";

/**
 * Access control. Every screen belongs to an *area* (CRM leads, sales invoices, payroll…). An access role grants
 * each area "view" or "edit" (edit includes view), plus a few extra rights. Users get one access role; the
 * built-in roles (Owner, Accountant, HR Manager, Sales, Viewer, Employee) are rows like any custom role, so they can
 * be tuned too, except Owner (always everything) and Employee (self-service only).
 */

export interface AreaDef {
  key: string;
  label: string;
  /** Some areas have only one level, e.g. Settings is either managed or not shown. */
  levels: readonly ("view" | "edit")[];
  hint?: string;
}

const VE = ["view", "edit"] as const;

export const MODULES = [
  {
    key: "crm",
    label: "CRM",
    areas: [
      { key: "crm.contacts", label: "Contacts & companies", levels: VE },
      { key: "crm.leads", label: "Leads", levels: VE, hint: "Edit: add leads and qualify them into the pipeline" },
      { key: "crm.deals", label: "Deals pipeline", levels: VE },
      { key: "crm.tasks", label: "Tasks & follow-ups", levels: VE },
    ],
  },
  {
    key: "acc",
    label: "Accounting",
    areas: [
      { key: "acc.sales", label: "Sales invoices", levels: VE },
      { key: "acc.purchase", label: "Purchase bills", levels: VE },
      { key: "acc.payments", label: "Receipts & payments", levels: VE },
      { key: "acc.expenses", label: "Expenses", levels: VE },
      { key: "acc.bank", label: "Bank reconciliation", levels: VE },
      { key: "acc.journal", label: "Journal & ledgers", levels: VE },
      { key: "acc.accounts", label: "Chart of accounts", levels: VE },
      { key: "acc.reports", label: "Reports & GST returns", levels: ["view"] },
    ],
  },
  {
    key: "erp",
    label: "ERP",
    areas: [
      { key: "erp.items", label: "Items & inventory", levels: VE },
      { key: "erp.assets", label: "Fixed assets", levels: VE },
      { key: "erp.projects", label: "Projects & cost centres", levels: VE },
      { key: "erp.renewals", label: "Renewals", levels: VE, hint: "Booking a renewal bill also needs Purchase bills: edit" },
    ],
  },
  {
    key: "hr",
    label: "HRMS",
    areas: [
      { key: "hr.employees", label: "Employees", levels: VE, hint: "Edit includes giving employees their logins" },
      { key: "hr.departments", label: "Departments", levels: VE },
      { key: "hr.attendance", label: "Attendance", levels: VE },
      { key: "hr.leave", label: "Leave & holidays", levels: VE, hint: "Edit: approve leave, holidays, leave types" },
      { key: "hr.payroll", label: "Payroll", levels: VE, hint: "Edit: post payroll to the books" },
    ],
  },
  {
    key: "sys",
    label: "System",
    areas: [
      { key: "sys.dukaan", label: "Dukaan Express sync", levels: VE, hint: "Edit: run syncs" },
      { key: "sys.settings", label: "Settings, users & access roles", levels: ["edit"], hint: "Company profile, users, access roles and connection secrets" },
    ],
  },
] as const;

export type Area = (typeof MODULES)[number]["areas"][number]["key"];
export type Level = "view" | "edit";
/** Extra rights that aren't a screen. */
export const EXTRAS = [
  { key: "crm.all", label: "See everyone's leads, deals and tasks", hint: "Without it, users see only the leads and deals they own and tasks assigned to them" },
  { key: "hr.salaries", label: "See salaries and bank details", hint: "Needed to run payroll" },
  {
    key: "erp.tickets.all",
    label: "See and manage every project's tickets",
    hint: "Without it, users see tickets only in projects they are a member of, and only the assignee updates, closes or transfers a ticket",
  },
] as const;
export type Extra = (typeof EXTRAS)[number]["key"];
export type Permission = `${Area}.${Level}` | Extra;

export const AREAS: AreaDef[] = MODULES.flatMap((m) => m.areas as readonly AreaDef[]);
const EXTRA_KEYS = new Set<string>(EXTRAS.map((e) => e.key));

/** Who is asking: their role kind and the permission list of their access role ("*" = everything). */
export interface Grants {
  role: Role;
  perms: readonly string[];
}

export function can(user: Grants, perm: Permission): boolean {
  if (user.role === "EMPLOYEE") return false;
  if (user.perms.includes("*")) return true;
  if (user.perms.includes(perm)) return true;
  // edit includes view
  if (perm.endsWith(".view")) return user.perms.includes(`${perm.slice(0, -5)}.edit`);
  return false;
}

export const canView = (user: Grants, area: Area) => can(user, `${area}.view` as Permission);
export const canEdit = (user: Grants, area: Area) => can(user, `${area}.edit` as Permission);

/** Highest level a permission list grants an area. */
export function levelOf(perms: readonly string[], area: string): Level | null {
  if (perms.includes("*") || perms.includes(`${area}.edit`)) return "edit";
  return perms.includes(`${area}.view`) ? "view" : null;
}

/** Keep only known permission keys, one level per area (the higher). */
export function normalisePerms(input: readonly string[]): string[] {
  const out = new Set<string>();
  for (const p of input) {
    if (EXTRA_KEYS.has(p)) {
      out.add(p);
      continue;
    }
    const m = /^(.+)\.(view|edit)$/.exec(p);
    const def = m && AREAS.find((a) => a.key === m[1]);
    if (!def || !def.levels.includes(m![2] as Level)) continue;
    out.add(p);
  }
  for (const p of [...out]) if (p.endsWith(".edit")) out.delete(`${p.slice(0, -5)}.view`);
  return [...out].sort();
}

/** Short summary of what a role grants, e.g. "CRM: full · Accounting: 3 of 8". */
export function summarise(perms: readonly string[]): string {
  if (perms.includes("*")) return "Everything";
  const parts = MODULES.map((m) => {
    const levels = m.areas.map((a) => levelOf(perms, a.key));
    const n = levels.filter(Boolean).length;
    if (!n) return null;
    const allEdit = m.areas.every((a, i) => levels[i] === ((a.levels as readonly string[]).includes("edit") ? "edit" : "view"));
    const allView = levels.every(Boolean);
    return `${m.label}: ${allEdit ? "full" : allView ? (levels.includes("edit") ? "view, some edit" : "view") : `${n} of ${levels.length}`}`;
  }).filter(Boolean);
  return parts.length ? parts.join(" · ") : "Only their own workspace";
}

/** Built-in roles whose rights are fixed: Owner has everything, Employee only self-service. */
export const LOCKED_KEYS: readonly Role[] = ["OWNER", "EMPLOYEE"];

/** Area a screen path belongs to. "self" = /me, "any" = every staff user. */
export function areaForPath(pathname: string, kind?: string | null): Area | "self" | "tickets" | "any" | null {
  const p = pathname;
  const starts = (x: string) => p === x || p.startsWith(`${x}/`);
  if (starts("/me")) return "self";
  // Project tickets: open to staff and self-service users; each project's members decide who sees what.
  if (starts("/tickets")) return "tickets";
  if (p === "/" || starts("/settings") || starts("/link")) return "any";
  if (starts("/crm/contacts")) return "crm.contacts";
  if (starts("/crm/leads")) return "crm.leads";
  if (starts("/crm/deals")) return "crm.deals";
  if (starts("/crm/tasks")) return "crm.tasks";
  if (starts("/accounting/invoices")) return kind === "PURCHASE" ? "acc.purchase" : "acc.sales";
  if (starts("/accounting/payments")) return "acc.payments";
  if (starts("/accounting/expenses")) return "acc.expenses";
  if (starts("/accounting/bank")) return "acc.bank";
  if (starts("/accounting/journal") || starts("/accounting/ledger")) return "acc.journal";
  if (starts("/accounting/accounts")) return "acc.accounts";
  if (starts("/reports")) return "acc.reports";
  if (starts("/erp/items")) return "erp.items";
  if (starts("/erp/assets")) return "erp.assets";
  if (starts("/erp/projects")) return "erp.projects";
  if (starts("/erp/renewals")) return "erp.renewals";
  if (starts("/erp/employees") || starts("/hr/employees")) return "hr.employees";
  if (starts("/hr/departments")) return "hr.departments";
  if (starts("/hr/attendance")) return "hr.attendance";
  if (starts("/hr/leave")) return "hr.leave";
  if (starts("/hr/payroll")) return "hr.payroll";
  if (starts("/integrations/dukaan")) return "sys.dukaan";
  return null;
}

/** Paths a self-service (EMPLOYEE) user may open: their workspace, and the tickets of projects they are a member of. */
export const isSelfServicePath = (pathname: string) => ["/me", "/tickets"].some((p) => pathname === p || pathname.startsWith(`${p}/`));

const pick = (level: Level, ...modules: string[]) =>
  AREAS.filter((a) => modules.some((m) => a.key.startsWith(`${m}.`))).map((a) => `${a.key}.${a.levels.includes(level) ? level : a.levels[0]}`);

export interface RoleTemplate {
  key: Role | null;
  name: string;
  description: string;
  perms: string[];
  designations?: string[];
}

/**
 * Seeded access roles. The built-ins keep what each role could do before access roles existed (every staff role
 * could read CRM, accounting and ERP). The rest are ready-made roles for common positions; edit or delete freely.
 */
export const DEFAULT_ROLES: RoleTemplate[] = [
  { key: "OWNER", name: "Owner / Admin", description: "Everything, including users, access roles and settings", perms: ["*"] },
  {
    key: "ACCOUNTANT",
    name: "Accountant",
    description: "Accounting, ERP and Dukaan sync; posts payroll",
    perms: normalisePerms([...pick("view", "crm", "hr"), ...pick("edit", "acc", "erp"), "hr.payroll.edit", "hr.salaries", "sys.dukaan.edit", "crm.all"]),
  },
  {
    key: "HR",
    name: "HR Manager",
    description: "HRMS: employees, departments, attendance, leave; views payroll, CRM, accounting and ERP",
    perms: normalisePerms([...pick("view", "crm", "acc", "erp"), ...pick("edit", "hr").filter((p) => !p.startsWith("hr.payroll.")), "hr.payroll.view", "hr.salaries", "crm.all"]),
  },
  { key: "SALES", name: "Sales", description: "CRM; views accounting and ERP", perms: normalisePerms([...pick("edit", "crm"), ...pick("view", "acc", "erp"), "crm.all"]) },
  { key: "VIEWER", name: "Viewer", description: "Views CRM, accounting and ERP; no HRMS", perms: normalisePerms([...pick("view", "crm", "acc", "erp"), "sys.dukaan.view", "crm.all"]) },
  { key: "EMPLOYEE", name: "Employee (self-service)", description: "Only their own workspace: attendance, leave and payslips", perms: [] },
  {
    key: null,
    name: "Head of Sales",
    description: "Full CRM for the whole team; views sales invoices, receipts, projects and renewals",
    perms: normalisePerms([...pick("edit", "crm"), "crm.all", "acc.sales.view", "acc.payments.view", "acc.reports.view", "erp.items.view", "erp.projects.view", "erp.renewals.view"]),
    designations: ["Head of Sales", "Sales Head", "HOD Sales", "Sales Manager"],
  },
  {
    key: null,
    name: "Sales Executive",
    description: "Contacts, and their own leads, deals and tasks; views sales invoices",
    perms: normalisePerms([...pick("edit", "crm"), "acc.sales.view", "erp.items.view"]),
    designations: ["Sales Executive", "Business Development Executive", "Telecaller"],
  },
  {
    key: null,
    name: "Head of Accounts",
    description: "Full accounting, payroll posting, assets and renewals; views contacts, ERP and employees",
    perms: normalisePerms([...pick("edit", "acc"), ...pick("view", "erp"), "erp.assets.edit", "erp.renewals.edit", "crm.contacts.view", "hr.employees.view", "hr.payroll.edit", "hr.salaries", "sys.dukaan.edit"]),
    designations: ["Head of Accounts", "Accounts Head", "HOD Accounts", "Finance Manager", "Chief Accountant"],
  },
  {
    key: null,
    name: "Accounts Executive",
    description: "Invoices, bills, receipts and expenses; views bank, journal, accounts and reports",
    perms: normalisePerms(["acc.sales.edit", "acc.purchase.edit", "acc.payments.edit", "acc.expenses.edit", "acc.bank.view", "acc.journal.view", "acc.accounts.view", "acc.reports.view", "crm.contacts.view", "erp.items.view"]),
    designations: ["Accounts Executive", "Accounts Assistant", "Junior Accountant"],
  },
  {
    key: null,
    name: "Purchase & Stores",
    description: "Purchase bills, items and stock, fixed assets; views expenses and vendors",
    perms: normalisePerms(["acc.purchase.edit", "acc.expenses.view", "erp.items.edit", "erp.assets.edit", "crm.contacts.view"]),
    designations: ["Purchase Manager", "Purchase Executive", "Store Keeper", "Stores In-charge"],
  },
  {
    key: null,
    name: "Project Manager",
    description: "Projects, their members and tickets, and renewals; views contacts, deals, expenses and reports",
    perms: normalisePerms(["erp.projects.edit", "erp.renewals.edit", "erp.tickets.all", "crm.contacts.view", "crm.deals.view", "crm.all", "acc.expenses.view", "acc.reports.view"]),
    designations: ["Project Manager", "Delivery Manager"],
  },
];
