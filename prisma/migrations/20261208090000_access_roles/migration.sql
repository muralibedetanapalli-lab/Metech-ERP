-- AlterEnum
ALTER TYPE "UserRole" ADD VALUE 'CUSTOM';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "accessRoleId" TEXT;

-- CreateTable
CREATE TABLE "AccessRole" (
    "id" TEXT NOT NULL,
    "key" "UserRole",
    "name" TEXT NOT NULL,
    "description" TEXT,
    "permissions" TEXT[],
    "designations" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccessRole_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AccessRole_key_key" ON "AccessRole"("key");

-- CreateIndex
CREATE UNIQUE INDEX "AccessRole_name_key" ON "AccessRole"("name");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_accessRoleId_fkey" FOREIGN KEY ("accessRoleId") REFERENCES "AccessRole"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Seed access roles: built-ins keep what each role could do before; the rest are ready-made roles for common positions.
INSERT INTO "AccessRole" ("id", "key", "name", "description", "permissions", "designations", "updatedAt") VALUES
('ar_owner', 'OWNER'::"UserRole", 'Owner / Admin', 'Everything, including users, access roles and settings', ARRAY['*']::TEXT[], ARRAY[]::TEXT[], CURRENT_TIMESTAMP),
('ar_accountant', 'ACCOUNTANT'::"UserRole", 'Accountant', 'Accounting, ERP and Dukaan sync; posts payroll', ARRAY['acc.accounts.edit', 'acc.bank.edit', 'acc.expenses.edit', 'acc.journal.edit', 'acc.payments.edit', 'acc.purchase.edit', 'acc.reports.view', 'acc.sales.edit', 'crm.all', 'crm.contacts.view', 'crm.deals.view', 'crm.leads.view', 'crm.tasks.view', 'erp.assets.edit', 'erp.items.edit', 'erp.projects.edit', 'erp.renewals.edit', 'hr.attendance.view', 'hr.departments.view', 'hr.employees.view', 'hr.leave.view', 'hr.payroll.edit', 'hr.salaries', 'sys.dukaan.edit']::TEXT[], ARRAY[]::TEXT[], CURRENT_TIMESTAMP),
('ar_hr', 'HR'::"UserRole", 'HR Manager', 'HRMS: employees, departments, attendance, leave; views payroll, CRM, accounting and ERP', ARRAY['acc.accounts.view', 'acc.bank.view', 'acc.expenses.view', 'acc.journal.view', 'acc.payments.view', 'acc.purchase.view', 'acc.reports.view', 'acc.sales.view', 'crm.all', 'crm.contacts.view', 'crm.deals.view', 'crm.leads.view', 'crm.tasks.view', 'erp.assets.view', 'erp.items.view', 'erp.projects.view', 'erp.renewals.view', 'hr.attendance.edit', 'hr.departments.edit', 'hr.employees.edit', 'hr.leave.edit', 'hr.payroll.view', 'hr.salaries']::TEXT[], ARRAY[]::TEXT[], CURRENT_TIMESTAMP),
('ar_sales', 'SALES'::"UserRole", 'Sales', 'CRM; views accounting and ERP', ARRAY['acc.accounts.view', 'acc.bank.view', 'acc.expenses.view', 'acc.journal.view', 'acc.payments.view', 'acc.purchase.view', 'acc.reports.view', 'acc.sales.view', 'crm.all', 'crm.contacts.edit', 'crm.deals.edit', 'crm.leads.edit', 'crm.tasks.edit', 'erp.assets.view', 'erp.items.view', 'erp.projects.view', 'erp.renewals.view']::TEXT[], ARRAY[]::TEXT[], CURRENT_TIMESTAMP),
('ar_viewer', 'VIEWER'::"UserRole", 'Viewer', 'Views CRM, accounting and ERP; no HRMS', ARRAY['acc.accounts.view', 'acc.bank.view', 'acc.expenses.view', 'acc.journal.view', 'acc.payments.view', 'acc.purchase.view', 'acc.reports.view', 'acc.sales.view', 'crm.all', 'crm.contacts.view', 'crm.deals.view', 'crm.leads.view', 'crm.tasks.view', 'erp.assets.view', 'erp.items.view', 'erp.projects.view', 'erp.renewals.view', 'sys.dukaan.view']::TEXT[], ARRAY[]::TEXT[], CURRENT_TIMESTAMP),
('ar_employee', 'EMPLOYEE'::"UserRole", 'Employee (self-service)', 'Only their own workspace: attendance, leave and payslips', ARRAY[]::TEXT[], ARRAY[]::TEXT[], CURRENT_TIMESTAMP),
('ar_head_of_sales', NULL, 'Head of Sales', 'Full CRM for the whole team; views sales invoices, receipts, projects and renewals', ARRAY['acc.payments.view', 'acc.reports.view', 'acc.sales.view', 'crm.all', 'crm.contacts.edit', 'crm.deals.edit', 'crm.leads.edit', 'crm.tasks.edit', 'erp.items.view', 'erp.projects.view', 'erp.renewals.view']::TEXT[], ARRAY['Head of Sales', 'Sales Head', 'HOD Sales', 'Sales Manager']::TEXT[], CURRENT_TIMESTAMP),
('ar_sales_executive', NULL, 'Sales Executive', 'Contacts, and their own leads, deals and tasks; views sales invoices', ARRAY['acc.sales.view', 'crm.contacts.edit', 'crm.deals.edit', 'crm.leads.edit', 'crm.tasks.edit', 'erp.items.view']::TEXT[], ARRAY['Sales Executive', 'Business Development Executive', 'Telecaller']::TEXT[], CURRENT_TIMESTAMP),
('ar_head_of_accounts', NULL, 'Head of Accounts', 'Full accounting, payroll posting, assets and renewals; views contacts, ERP and employees', ARRAY['acc.accounts.edit', 'acc.bank.edit', 'acc.expenses.edit', 'acc.journal.edit', 'acc.payments.edit', 'acc.purchase.edit', 'acc.reports.view', 'acc.sales.edit', 'crm.contacts.view', 'erp.assets.edit', 'erp.items.view', 'erp.projects.view', 'erp.renewals.edit', 'hr.employees.view', 'hr.payroll.edit', 'hr.salaries', 'sys.dukaan.edit']::TEXT[], ARRAY['Head of Accounts', 'Accounts Head', 'HOD Accounts', 'Finance Manager', 'Chief Accountant']::TEXT[], CURRENT_TIMESTAMP),
('ar_accounts_executive', NULL, 'Accounts Executive', 'Invoices, bills, receipts and expenses; views bank, journal, accounts and reports', ARRAY['acc.accounts.view', 'acc.bank.view', 'acc.expenses.edit', 'acc.journal.view', 'acc.payments.edit', 'acc.purchase.edit', 'acc.reports.view', 'acc.sales.edit', 'crm.contacts.view', 'erp.items.view']::TEXT[], ARRAY['Accounts Executive', 'Accounts Assistant', 'Junior Accountant']::TEXT[], CURRENT_TIMESTAMP),
('ar_purchase_stores', NULL, 'Purchase & Stores', 'Purchase bills, items and stock, fixed assets; views expenses and vendors', ARRAY['acc.expenses.view', 'acc.purchase.edit', 'crm.contacts.view', 'erp.assets.edit', 'erp.items.edit']::TEXT[], ARRAY['Purchase Manager', 'Purchase Executive', 'Store Keeper', 'Stores In-charge']::TEXT[], CURRENT_TIMESTAMP),
('ar_project_manager', NULL, 'Project Manager', 'Projects and renewals; views contacts, deals, expenses and reports', ARRAY['acc.expenses.view', 'acc.reports.view', 'crm.all', 'crm.contacts.view', 'crm.deals.view', 'erp.projects.edit', 'erp.renewals.edit']::TEXT[], ARRAY['Project Manager', 'Delivery Manager']::TEXT[], CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;

UPDATE "User" u SET "accessRoleId" = r."id" FROM "AccessRole" r WHERE r."key" = u."role" AND u."accessRoleId" IS NULL;
