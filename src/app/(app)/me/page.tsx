import { db } from "@/server/db";
import { requireSelf } from "@/server/auth/session";
import { dailyBoard, workRules, monthRegister } from "@/server/hr/attendance";
import { teamIds } from "@/server/hr/team";
import { leaveBalances } from "@/server/hr/leave";
import { todayIso } from "@/lib/dates";
import { fmtHalfDays, fmtMinutes, fmtTime, isLate, workedMinutes } from "@/lib/hr";
import { Empty, Money, PageHeader, Panel, Pill, T, fmtDate, td, tdNum } from "@/components/page";
import { ActionForm, Field, SelectField, SubmitButton, TextareaField } from "@/components/forms";
import { Balances, MonthCalendar, SummaryLine, leaveTone } from "../hr/register";
import { applyLeaveAction, cancelMyLeaveAction, changeMyPasswordAction, checkInAction, checkOutAction, teamDecideLeaveAction } from "./actions";

export const metadata = { title: "My workspace" };

export default async function MePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { user, employee: e } = await requireSelf();
  if (!e) {
    return (
      <>
        <PageHeader title="My workspace" />
        <Empty>Your login isn&apos;t linked to an employee record yet. Ask HR to link it from your employee page.</Empty>
      </>
    );
  }
  const sp = await searchParams;
  const today = todayIso();
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : today.slice(0, 7);
  const [att, rules, register, balances, requests, types, payslips, holidays] = await Promise.all([
    db.attendance.findUnique({ where: { employeeId_date: { employeeId: e.id, date: new Date(`${today}T00:00:00Z`) } } }),
    workRules(),
    monthRegister(month, { employeeIds: [e.id] }),
    leaveBalances(e.id, Number(today.slice(0, 4))),
    db.leaveRequest.findMany({ where: { employeeId: e.id }, include: { leaveType: { select: { name: true } } }, orderBy: { fromDate: "desc" }, take: 15 }),
    db.leaveType.findMany({ where: { active: true }, orderBy: [{ paid: "desc" }, { code: "asc" }] }),
    db.payslip.findMany({ where: { employeeId: e.id }, orderBy: { period: "desc" }, take: 12 }),
    db.holiday.findMany({ where: { date: { gte: new Date(`${today}T00:00:00Z`) } }, orderBy: { date: "asc" }, take: 6 }),
  ]);
  const summary = register.rows[0]?.summary;
  const team = await teamIds(e.id);
  const [teamBoard, teamPending] = team.length
    ? await Promise.all([
        dailyBoard(today, { employeeIds: team }),
        db.leaveRequest.findMany({ where: { status: "PENDING", employeeId: { in: team } }, include: { employee: { select: { name: true } }, leaveType: { select: { name: true, paid: true } } }, orderBy: { fromDate: "asc" } }),
      ])
    : [null, []];
  const worked = att ? workedMinutes(att) : 0;
  return (
    <>
      <PageHeader
        title={`Hi, ${e.name.split(" ")[0]}`}
        description={[e.designation, e.department?.name, e.code].filter(Boolean).join(" · ")}
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title={`Today · ${fmtDate(new Date(`${today}T00:00:00Z`))}`}>
          <div className="flex flex-wrap items-center gap-6">
            <div className="grid gap-1 text-sm">
              <div>
                In: <b>{fmtTime(att?.checkIn)}</b>
                {att?.checkIn && isLate(att.checkIn, rules) && <span className="ml-2 text-xs text-amber-700">late</span>}
              </div>
              <div>
                Out: <b>{fmtTime(att?.checkOut)}</b>
                {worked > 0 && <span className="ml-2 text-xs text-muted-foreground">{fmtMinutes(worked)}</span>}
              </div>
              {att?.source === "HR" && <div className="text-xs text-muted-foreground">Marked by HR ({att.status === "HALF_DAY" ? "half day" : att.status.toLowerCase()})</div>}
              <div className="text-xs text-muted-foreground">Office starts {rules.workStart}</div>
            </div>
            {!att?.checkIn ? (
              <ActionForm action={checkInAction}>
                <SubmitButton size="lg">Check in</SubmitButton>
              </ActionForm>
            ) : !att.checkOut ? (
              <ActionForm action={checkOutAction}>
                <SubmitButton size="lg" variant="outline">
                  Check out
                </SubmitButton>
              </ActionForm>
            ) : (
              <Pill tone="green">Done for today</Pill>
            )}
          </div>
        </Panel>

        <Panel title={`My leave ${today.slice(0, 4)}`}>
          <Balances balances={balances} />
        </Panel>

        <Panel
          title="My attendance"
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
            </div>
          ) : (
            <Empty>No attendance for this month.</Empty>
          )}
        </Panel>

        <Panel title="Apply for leave">
          <ActionForm action={applyLeaveAction} className="grid gap-3 sm:grid-cols-2">
            <SelectField label="Leave type" name="leaveTypeId" options={types.map((t) => ({ value: t.id, label: `${t.name}${t.paid ? "" : " (unpaid)"}` }))} className="sm:col-span-2" />
            <Field label="From" name="fromDate" type="date" required defaultValue={today} />
            <Field label="To" name="toDate" type="date" hint="Leave empty for one day" />
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" name="halfDay" /> Half day (one day only)
            </label>
            <TextareaField label="Reason" name="reason" required rows={2} className="sm:col-span-2" />
            <div>
              <SubmitButton>Send request</SubmitButton>
            </div>
          </ActionForm>
          {holidays.length > 0 && (
            <div className="mt-4 border-t pt-3 text-xs text-muted-foreground">
              Upcoming holidays: {holidays.map((h) => `${fmtDate(h.date)} ${h.name}`).join(" · ")}
            </div>
          )}
        </Panel>

        <Panel title="My leave requests">
          {requests.length === 0 ? (
            <Empty>No requests yet.</Empty>
          ) : (
            <ul className="grid gap-2 text-sm">
              {requests.map((r) => {
                const canCancel = r.status === "PENDING" || (r.status === "APPROVED" && r.fromDate.toISOString().slice(0, 10) > today);
                return (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {r.leaveType.name} · {fmtDate(r.fromDate)}
                      {r.toDate.getTime() !== r.fromDate.getTime() && ` – ${fmtDate(r.toDate)}`} ({fmtHalfDays(r.halfDays)})
                      {r.decisionNote && <span className="block text-xs text-muted-foreground">HR: {r.decisionNote}</span>}
                    </span>
                    <span className="flex items-center gap-2">
                      <Pill tone={leaveTone(r.status)}>{r.status.toLowerCase()}</Pill>
                      {canCancel && (
                        <ActionForm action={cancelMyLeaveAction}>
                          <input type="hidden" name="id" value={r.id} />
                          <SubmitButton size="xs" variant="ghost">
                            Cancel
                          </SubmitButton>
                        </ActionForm>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <Panel title="My payslips">
          {payslips.length === 0 ? (
            <Empty>No payslips yet.</Empty>
          ) : (
            <T head={["Month", <span key="g" className="block text-right">Gross</span>, <span key="d" className="block text-right">PF + PT + TDS</span>, <span key="n" className="block text-right">Net pay</span>]}>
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

        {teamBoard && (
          <Panel title={`My team (${team.length})`} className="lg:col-span-2">
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Today</div>
                <ul className="grid gap-1 text-sm">
                  {teamBoard.rows.map((r) => (
                    <li key={r.employee.id} className="flex justify-between gap-2">
                      <span>{r.employee.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {r.leave ? (
                          <Pill tone="blue">on leave</Pill>
                        ) : r.attendance?.checkIn ? (
                          <>
                            in {fmtTime(r.attendance.checkIn)}
                            {r.attendance.checkOut && ` · out ${fmtTime(r.attendance.checkOut)}`}
                            {r.late && <span className="ml-1 text-amber-700">late</span>}
                          </>
                        ) : r.attendance ? (
                          r.attendance.status.toLowerCase().replace("_", " ")
                        ) : teamBoard.working ? (
                          "not in yet"
                        ) : (
                          "off today"
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Leave waiting for you ({teamPending.length})</div>
                {teamPending.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nothing to approve.</p>
                ) : (
                  <ul className="grid gap-3 text-sm">
                    {teamPending.map((r) => (
                      <li key={r.id} className="grid gap-1">
                        <span>
                          <b>{r.employee.name}</b> · {r.leaveType.name}
                          {!r.leaveType.paid && " (unpaid)"} · {fmtDate(r.fromDate)}
                          {r.toDate.getTime() !== r.fromDate.getTime() && ` – ${fmtDate(r.toDate)}`} ({fmtHalfDays(r.halfDays)})
                        </span>
                        <span className="text-xs text-muted-foreground">{r.reason}</span>
                        <ActionForm action={teamDecideLeaveAction} className="flex flex-wrap items-center gap-1">
                          <input type="hidden" name="id" value={r.id} />
                          <input name="note" placeholder="Note (needed to reject)" className="h-8 w-44 rounded-md border bg-background px-2 text-xs" />
                          <button name="decision" value="approve" className="h-8 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90">
                            Approve
                          </button>
                          <button name="decision" value="reject" className="h-8 rounded-md border px-3 text-xs font-medium hover:bg-muted">
                            Reject
                          </button>
                        </ActionForm>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </Panel>
        )}

        <Panel title="Change password">
          <ActionForm action={changeMyPasswordAction} className="grid gap-3 sm:grid-cols-2">
            <Field label="Current password" name="current" type="password" autoComplete="current-password" required className="sm:col-span-2" />
            <Field label="New password" name="next" type="password" autoComplete="new-password" required className="sm:col-span-2" />
            <div>
              <SubmitButton variant="outline">Change password</SubmitButton>
            </div>
          </ActionForm>
          <p className="mt-2 text-xs text-muted-foreground">Signed in as {user.email}</p>
        </Panel>
      </div>
    </>
  );
}
