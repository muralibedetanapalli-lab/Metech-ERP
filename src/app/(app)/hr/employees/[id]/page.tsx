import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requireHr } from "@/server/auth/session";
import { monthRegister } from "@/server/hr/attendance";
import { leaveBalances } from "@/server/hr/leave";
import { can } from "@/lib/permissions";
import { todayIso } from "@/lib/dates";
import { fmtHalfDays } from "@/lib/hr";
import { Empty, Money, PageHeader, Panel, Pill, T, fmtDate, isoDate, td, tdNum } from "@/components/page";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { EmployeeFields } from "../../employee-fields";
import { Balances, MonthCalendar, SummaryLine, leaveTone } from "../../register";
import { giveLoginAction, removeLoginAction, saveEmployeeAction } from "../../actions";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const e = await db.employee.findUnique({ where: { id }, select: { name: true } });
  return { title: e?.name ?? "Employee" };
}

export default async function EmployeePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ month?: string }> }) {
  const { id } = await params;
  const user = await requireHr();
  const e = await db.employee.findUnique({
    where: { id },
    include: { department: true, manager: { select: { id: true, name: true } }, reports: { select: { id: true, name: true }, orderBy: { name: "asc" } }, user: { select: { email: true, role: true, active: true, lastLoginAt: true } } },
  });
  if (!e) notFound();
  const sp = await searchParams;
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : todayIso().slice(0, 7);
  const [departments, managers, register, balances, leave, payslips] = await Promise.all([
    db.department.findMany({ where: { OR: [{ active: true }, { id: e.departmentId ?? "" }] }, orderBy: { name: "asc" } }),
    db.employee.findMany({ where: { active: true, id: { not: e.id } }, select: { id: true, name: true, code: true }, orderBy: { name: "asc" } }),
    monthRegister(month, { employeeIds: [e.id] }),
    leaveBalances(e.id, Number(month.slice(0, 4))),
    db.leaveRequest.findMany({ where: { employeeId: e.id }, include: { leaveType: { select: { name: true } } }, orderBy: { fromDate: "desc" }, take: 10 }),
    db.payslip.findMany({ where: { employeeId: e.id }, orderBy: { period: "desc" }, take: 12 }),
  ]);
  const summary = register.rows[0]?.summary;
  const writable = can(user.role, "hr.write");
  return (
    <>
      <PageHeader
        title={e.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span>{e.code}</span>
            {e.designation && <span>· {e.designation}</span>}
            {e.department && <span>· {e.department.name}</span>}
            {e.manager && (
              <span>
                · reports to{" "}
                <Link href={`/hr/employees/${e.manager.id}`} className="text-primary hover:underline">
                  {e.manager.name}
                </Link>
              </span>
            )}
            {!e.active && <Pill tone="red">former</Pill>}
          </span>
        }
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel
          title="Attendance"
          actions={
            <form className="flex items-center gap-2">
              <input type="month" name="month" defaultValue={month} className="h-8 rounded-md border bg-background px-2 text-sm" />
              <button className="text-sm text-primary hover:underline">Show</button>
            </form>
          }
        >
          {summary ? (
            <div className="grid gap-4">
              <SummaryLine s={summary} />
              <MonthCalendar summary={summary} />
              <Link href={`/hr/attendance?month=${month}`} className="text-xs text-primary hover:underline">
                Correct days in the attendance register
              </Link>
            </div>
          ) : (
            <Empty>Not employed in this month.</Empty>
          )}
        </Panel>

        <Panel title={`Leave ${month.slice(0, 4)}`}>
          <Balances balances={balances} />
          {leave.length > 0 && (
            <ul className="mt-4 grid gap-1 text-sm">
              {leave.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {l.leaveType.name}: {fmtDate(l.fromDate)}
                    {l.toDate.getTime() !== l.fromDate.getTime() && ` – ${fmtDate(l.toDate)}`} ({fmtHalfDays(l.halfDays)})
                  </span>
                  <Pill tone={leaveTone(l.status)}>{l.status.toLowerCase()}</Pill>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Login (self-service)">
          {e.user ? (
            <div className="grid gap-3 text-sm">
              <div>
                {e.user.email} {e.user.active ? <Pill tone="green">active</Pill> : <Pill tone="red">off</Pill>}
                {e.user.role !== "EMPLOYEE" && <span className="ml-2 text-xs text-muted-foreground">staff login ({e.user.role.toLowerCase()})</span>}
              </div>
              <div className="text-xs text-muted-foreground">Last sign-in: {e.user.lastLoginAt ? fmtDate(e.user.lastLoginAt) : "never"}</div>
              {writable && (
                <ActionForm action={removeLoginAction}>
                  <input type="hidden" name="id" value={e.id} />
                  <SubmitButton variant="outline" size="sm">
                    Remove login
                  </SubmitButton>
                </ActionForm>
              )}
            </div>
          ) : writable ? (
            <ActionForm action={giveLoginAction} className="grid gap-3 md:grid-cols-2">
              <input type="hidden" name="id" value={e.id} />
              <Field label="Login email" name="email" type="email" required defaultValue={e.email ?? ""} />
              <Field label="Temporary password" name="password" type="password" autoComplete="new-password" hint="Not needed if this email already has a staff login" />
              <div className="md:col-span-2">
                <SubmitButton>Give login</SubmitButton>
              </div>
              <p className="text-xs text-muted-foreground md:col-span-2">They sign in at the same address and see only “My workspace”: check in and out, apply for leave, see payslips.</p>
            </ActionForm>
          ) : (
            <Empty>No login.</Empty>
          )}
          {e.reports.length > 0 && (
            <div className="mt-4 border-t pt-3 text-sm">
              <div className="mb-1 text-xs text-muted-foreground">Team ({e.reports.length})</div>
              {e.reports.map((r, i) => (
                <span key={r.id}>
                  {i > 0 && ", "}
                  <Link href={`/hr/employees/${r.id}`} className="text-primary hover:underline">
                    {r.name}
                  </Link>
                </span>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Payslips">
          {payslips.length === 0 ? (
            <Empty>No payslips yet.</Empty>
          ) : (
            <T head={["Month", <span key="g" className="block text-right">Gross</span>, <span key="d" className="block text-right">Deductions</span>, <span key="n" className="block text-right">Net</span>]}>
              {payslips.map((p) => (
                <tr key={p.id}>
                  <td className={td}>
                    {p.period}
                    {p.lopHalfDays > 0 && <div className="text-xs text-muted-foreground">loss of pay {fmtHalfDays(p.lopHalfDays)}</div>}
                  </td>
                  <td className={tdNum}>
                    <Money value={p.gross} />
                  </td>
                  <td className={tdNum}>
                    <Money value={p.pfEmployee + p.professionalTax + p.tds} />
                  </td>
                  <td className={tdNum}>
                    <Money value={p.net} />
                  </td>
                </tr>
              ))}
            </T>
          )}
        </Panel>

        {writable && (
          <Panel title="Details" className="lg:col-span-2">
            <ActionForm key={`${e.id}-${e.departmentId}-${e.managerId}-${e.active}-${e.monthlyCtc}`} action={saveEmployeeAction} resetOnSuccess={false} className="grid gap-3 md:grid-cols-4">
              <input type="hidden" name="id" value={e.id} />
              <EmployeeFields
                edit
                d={{
                  ...e,
                  joinDate: isoDate(e.joinDate),
                  exitDate: e.exitDate ? isoDate(e.exitDate) : "",
                  dateOfBirth: e.dateOfBirth ? isoDate(e.dateOfBirth) : "",
                }}
                departments={departments}
                managers={managers}
              />
              <div className="md:col-span-4">
                <SubmitButton>Save</SubmitButton>
              </div>
            </ActionForm>
          </Panel>
        )}
      </div>
    </>
  );
}
