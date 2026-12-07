import type { Role } from "@/server/auth/jwt";

/**
 * What each role may change. Every signed-in staff user can read the business modules (CRM, accounting, ERP).
 * HRMS (employees, salaries, attendance, leave) is readable only with "hr.read". The EMPLOYEE role sees nothing
 * but its own self-service workspace (/me).
 */
export type Permission = "crm.write" | "accounting.write" | "erp.write" | "dukaan.sync" | "hr.read" | "hr.write" | "admin";

const MATRIX: Record<Role, Permission[]> = {
  OWNER: ["crm.write", "accounting.write", "erp.write", "dukaan.sync", "hr.read", "hr.write", "admin"],
  ACCOUNTANT: ["accounting.write", "erp.write", "dukaan.sync", "hr.read"],
  HR: ["hr.read", "hr.write"],
  SALES: ["crm.write"],
  VIEWER: [],
  EMPLOYEE: [],
};

export const can = (role: Role, perm: Permission) => MATRIX[role].includes(perm);

export const ROLES: Role[] = ["OWNER", "ACCOUNTANT", "HR", "SALES", "VIEWER", "EMPLOYEE"];

export const ROLE_LABEL: Record<Role, string> = {
  OWNER: "Owner / Admin",
  ACCOUNTANT: "Accountant",
  HR: "HR Manager",
  SALES: "Sales",
  VIEWER: "Viewer",
  EMPLOYEE: "Employee (self-service)",
};

/** Paths a self-service (EMPLOYEE) user may open. */
export const isSelfServicePath = (pathname: string) => pathname === "/me" || pathname.startsWith("/me/");
