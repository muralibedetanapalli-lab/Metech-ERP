import Link from "next/link";
import { db } from "@/server/db";
import { requireArea } from "@/server/auth/session";
import { can } from "@/lib/permissions";
import { todayIso } from "@/lib/dates";
import { EMPLOYMENT_TYPES, type EmploymentType } from "@/lib/hr";
import { Empty, Money, PageHeader, Panel, Pill, T, fmtDate, td, tdNum } from "@/components/page";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { EmployeeFields } from "../employee-fields";
import { saveEmployeeAction } from "../actions";

export const metadata = { title: "Employees" };

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<{ q?: string; dept?: string; show?: string }> }) {
  const user = await requireArea("hr.employees");
  const sp = await searchParams;
  const q = sp.q?.trim();
  const [employees, departments, managers] = await Promise.all([
    db.employee.findMany({
      where: {
        ...(sp.show === "all" ? {} : { active: true }),
        ...(sp.dept ? { departmentId: sp.dept } : {}),
        ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { code: { contains: q, mode: "insensitive" } }, { designation: { contains: q, mode: "insensitive" } }] } : {}),
      },
      include: { department: { select: { name: true } }, manager: { select: { name: true } }, user: { select: { id: true } } },
      orderBy: { code: "asc" },
    }),
    db.department.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
    db.employee.findMany({ where: { active: true }, select: { id: true, name: true, code: true }, orderBy: { name: "asc" } }),
  ]);
  const writable = can(user, "hr.employees.edit");
  const salaries = can(user, "hr.salaries");
  return (
    <>
      <PageHeader title="Employees" description="Everyone on the payroll: job, reporting line, personal details, salary and their self-service login." />
      <form className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <Input name="q" defaultValue={q ?? ""} placeholder="Search name, code, designation" className="w-64" />
        <select name="dept" defaultValue={sp.dept ?? ""} className="h-9 rounded-md border bg-background px-2">
          <option value="">All departments</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" name="show" value="all" defaultChecked={sp.show === "all"} /> Include former
        </label>
        <Button type="submit" variant="outline">
          Filter
        </Button>
      </form>
      {employees.length === 0 ? (
        <Empty>No employees match.</Empty>
      ) : (
        <T head={["Employee", "Department", "Reports to", "Type", "Joined", "Login", ...(salaries ? [<span key="c" className="block text-right">Monthly CTC</span>] : [])]}>
          {employees.map((e) => (
            <tr key={e.id} className={e.active ? "hover:bg-muted/30" : "opacity-50"}>
              <td className={td}>
                <Link href={`/hr/employees/${e.id}`} className="font-medium text-primary hover:underline">
                  {e.name}
                </Link>
                <div className="text-xs text-muted-foreground">
                  {e.code}
                  {e.designation ? ` · ${e.designation}` : ""}
                  {!e.active && " · former"}
                </div>
              </td>
              <td className={td}>{e.department?.name ?? "—"}</td>
              <td className={td}>{e.manager?.name ?? "—"}</td>
              <td className={td}>{EMPLOYMENT_TYPES[e.employmentType as EmploymentType] ?? e.employmentType}</td>
              <td className={td}>{fmtDate(e.joinDate)}</td>
              <td className={td}>{e.user ? <Pill tone="green">yes</Pill> : <span className="text-xs text-muted-foreground">no</span>}</td>
              {salaries && (
                <td className={tdNum}>
                  <Money value={e.monthlyCtc} />
                </td>
              )}
            </tr>
          ))}
        </T>
      )}
      {writable && (
        <Panel title="Add employee" className="mt-6">
          <ActionForm action={saveEmployeeAction} className="grid gap-3 md:grid-cols-4">
            <EmployeeFields d={{ joinDate: todayIso() }} departments={departments} managers={managers} salaries={salaries} />
            <label className="flex items-start gap-2 rounded-lg border bg-muted/30 p-3 text-sm md:col-span-4">
              <input type="checkbox" name="sendWelcome" defaultChecked className="mt-0.5" />
              <span>
                <span className="font-medium">Create their login and send a welcome email</span>
                <span className="block text-xs text-muted-foreground">
                  Goes to the work email above with a warm welcome, their sign-in link and a temporary password. They set their own password the first time they sign in.
                </span>
              </span>
            </label>
            <div className="md:col-span-4">
              <SubmitButton>Add employee</SubmitButton>
            </div>
          </ActionForm>
          <p className="mt-2 text-xs text-muted-foreground">Without the welcome email, open the employee later to give them a login for check-in, leave and payslips.</p>
        </Panel>
      )}
    </>
  );
}
