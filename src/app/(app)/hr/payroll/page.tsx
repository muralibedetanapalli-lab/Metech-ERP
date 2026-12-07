import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/server/db";
import { requireArea } from "@/server/auth/session";
import { computePayslip } from "@/server/erp/payroll";
import { monthRegister } from "@/server/hr/attendance";
import { can } from "@/lib/permissions";
import { todayIso } from "@/lib/dates";
import { fmtHalfDays } from "@/lib/hr";
import { Empty, Money, PageHeader, Panel, T, td, tdNum } from "@/components/page";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { payrollAction } from "../actions";

export const metadata = { title: "Payroll" };

function lastMonth() {
  const [y, m] = todayIso().split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

export default async function PayrollPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const user = await requireArea("hr.payroll");
  if (!can(user, "hr.salaries")) redirect("/?denied=hr.payroll");
  const sp = await searchParams;
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : lastMonth();
  const [employees, runs, done] = await Promise.all([
    db.employee.findMany({ where: { active: true, joinDate: { lte: new Date(`${month}-28T00:00:00Z`) } }, orderBy: { code: "asc" } }),
    db.payslip.groupBy({ by: ["period"], _sum: { gross: true, net: true }, _count: true, orderBy: { period: "desc" }, take: 12 }),
    db.payslip.findMany({ where: { period: month }, include: { employee: { select: { id: true, name: true, code: true } } }, orderBy: { employee: { code: "asc" } } }),
  ]);
  const register = done.length ? null : await monthRegister(month, { employeeIds: employees.map((e) => e.id) });
  const sum = new Map(register?.rows.map((r) => [r.employee.id, r.summary]) ?? []);
  const missing = register?.rows.reduce((s, r) => s + r.summary.missing, 0) ?? 0;
  const preview = employees.map((e) => {
    const s = sum.get(e.id);
    return { e, s, pay: computePayslip(e, { halfDays: s?.lopHalfDays ?? 0, monthDays: register?.days.length ?? 30 }) };
  });
  const total = preview.reduce((a, p) => a + p.pay.net, 0);
  return (
    <>
      <PageHeader
        title="Payroll"
        description="Gross = basic + HRA + allowances, reduced for loss of pay (unpaid leave, absences, half days). PF 12% of basic (up to ₹15,000); Telangana professional tax. Posting needs an accounting login."
      />
      <form className="mb-4 flex items-center gap-2 text-sm">
        <Input type="month" name="month" defaultValue={month} className="w-44" />
        <Button type="submit" variant="outline">
          Show
        </Button>
      </form>

      {done.length > 0 ? (
        <Panel title={`Payslips for ${month} (posted)`}>
          <T head={["Employee", "LOP", <span key="g" className="block text-right">Gross</span>, <span key="p" className="block text-right">PF</span>, <span key="t" className="block text-right">PT</span>, <span key="n" className="block text-right">Net</span>]}>
            {done.map((p) => (
              <tr key={p.id}>
                <td className={td}>
                  <Link href={`/hr/employees/${p.employee.id}`} className="hover:underline">
                    {p.employee.name}
                  </Link>
                </td>
                <td className={td}>{p.lopHalfDays ? fmtHalfDays(p.lopHalfDays) : "—"}</td>
                <td className={tdNum}>
                  <Money value={p.gross} />
                </td>
                <td className={tdNum}>
                  <Money value={p.pfEmployee} />
                </td>
                <td className={tdNum}>
                  <Money value={p.professionalTax} />
                </td>
                <td className={tdNum}>
                  <Money value={p.net} />
                </td>
              </tr>
            ))}
          </T>
        </Panel>
      ) : employees.length === 0 ? (
        <Empty>No active employees for {month}.</Empty>
      ) : (
        <Panel title={`Preview for ${month}`}>
          {missing > 0 && (
            <p className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
              {missing} working day{missing === 1 ? " has" : "s have"} no attendance record. They are paid in full unless marked absent:{" "}
              <Link href={`/hr/attendance?month=${month}`} className="font-medium underline">
                check the register
              </Link>
              .
            </p>
          )}
          <T head={["Employee", "Present", "Leave", "LOP", <span key="g" className="block text-right">Gross</span>, <span key="p" className="block text-right">PF</span>, <span key="t" className="block text-right">PT</span>, <span key="n" className="block text-right">Net</span>]}>
            {preview.map(({ e, s, pay }) => (
              <tr key={e.id}>
                <td className={td}>
                  <Link href={`/hr/employees/${e.id}?month=${month}`} className="hover:underline">
                    {e.name}
                  </Link>
                  <div className="text-xs text-muted-foreground">{e.code}</div>
                </td>
                <td className={td}>{s ? `${s.present / 2} / ${s.workingDays}` : "—"}</td>
                <td className={td}>{s ? (s.paidLeave + s.unpaidLeave) / 2 : "—"}</td>
                <td className={`${td} ${s?.lopHalfDays ? "text-destructive" : ""}`}>{s?.lopHalfDays ? fmtHalfDays(s.lopHalfDays) : "—"}</td>
                <td className={tdNum}>
                  <Money value={pay.gross} />
                </td>
                <td className={tdNum}>
                  <Money value={pay.pfEmployee} />
                </td>
                <td className={tdNum}>
                  <Money value={pay.professionalTax} />
                </td>
                <td className={tdNum}>
                  <Money value={pay.net} />
                </td>
              </tr>
            ))}
            <tr className="bg-muted/40 font-semibold">
              <td className={td} colSpan={7}>
                Total net pay
              </td>
              <td className={tdNum}>
                <Money value={total} />
              </td>
            </tr>
          </T>
          {can(user, "hr.payroll.edit") ? (
            <ActionForm action={payrollAction} className="mt-4 flex items-end gap-2">
              <Field label="Month" name="period" type="month" defaultValue={month} required />
              <SubmitButton>Generate payslips & post</SubmitButton>
            </ActionForm>
          ) : (
            <p className="mt-3 text-xs text-muted-foreground">Posting payroll needs Payroll: edit in your access role.</p>
          )}
        </Panel>
      )}

      {runs.length > 0 && (
        <Panel title="Past payroll runs" className="mt-6">
          <ul className="grid gap-1 text-sm">
            {runs.map((r) => (
              <li key={r.period} className="flex justify-between">
                <Link href={`/hr/payroll?month=${r.period}`} className="text-primary hover:underline">
                  {r.period} · {r._count} payslips
                </Link>
                <span>
                  gross <Money value={r._sum.gross} /> · net <Money value={r._sum.net} />
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}
