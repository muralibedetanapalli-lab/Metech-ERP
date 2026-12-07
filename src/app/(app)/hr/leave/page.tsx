import Link from "next/link";
import { db } from "@/server/db";
import { requireArea } from "@/server/auth/session";
import { can } from "@/lib/permissions";
import { todayIso } from "@/lib/dates";
import { WEEKDAYS, fmtHalfDays } from "@/lib/hr";
import { Empty, PageHeader, Panel, Pill, T, fmtDate, td } from "@/components/page";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { leaveTone } from "../register";
import { decideLeaveAction, deleteHolidayAction, hrCancelLeaveAction, saveHolidayAction, saveLeaveTypeAction } from "../actions";

export const metadata = { title: "Leave & holidays" };

const range = (a: Date, b: Date) => (a.getTime() === b.getTime() ? fmtDate(a) : `${fmtDate(a)} – ${fmtDate(b)}`);

export default async function LeavePage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const user = await requireArea("hr.leave");
  const sp = await searchParams;
  const today = todayIso();
  const year = /^\d{4}$/.test(sp.year ?? "") ? Number(sp.year) : Number(today.slice(0, 4));
  const [pending, recent, types, holidays] = await Promise.all([
    db.leaveRequest.findMany({ where: { status: "PENDING" }, include: { employee: { select: { id: true, name: true, code: true } }, leaveType: { select: { name: true, paid: true } } }, orderBy: { fromDate: "asc" } }),
    db.leaveRequest.findMany({
      where: { status: { not: "PENDING" }, fromDate: { gte: new Date(`${year}-01-01T00:00:00Z`), lte: new Date(`${year}-12-31T00:00:00Z`) } },
      include: { employee: { select: { id: true, name: true } }, leaveType: { select: { name: true } } },
      orderBy: { fromDate: "desc" },
      take: 50,
    }),
    db.leaveType.findMany({ orderBy: [{ active: "desc" }, { paid: "desc" }, { code: "asc" }] }),
    db.holiday.findMany({ where: { date: { gte: new Date(`${year}-01-01T00:00:00Z`), lte: new Date(`${year}-12-31T00:00:00Z`) } }, orderBy: { date: "asc" } }),
  ]);
  const writable = can(user, "hr.leave.edit");
  return (
    <>
      <PageHeader title="Leave & holidays" description="Approve leave requests, set the leave types and allowances, and the company holiday list." />

      <Panel title={`Waiting for approval (${pending.length})`} className="mb-6">
        {pending.length === 0 ? (
          <Empty>No pending requests.</Empty>
        ) : (
          <T head={["Employee", "Leave", "Days", "Reason", ...(writable ? ["Decision"] : [])]}>
            {pending.map((r) => (
              <tr key={r.id}>
                <td className={td}>
                  <Link href={`/hr/employees/${r.employee.id}`} className="font-medium hover:underline">
                    {r.employee.name}
                  </Link>
                  <div className="text-xs text-muted-foreground">asked {fmtDate(r.createdAt)}</div>
                </td>
                <td className={td}>
                  {r.leaveType.name}
                  {!r.leaveType.paid && <span className="ml-1 text-xs text-orange-700">unpaid</span>}
                  <div className="text-xs text-muted-foreground">{range(r.fromDate, r.toDate)}</div>
                </td>
                <td className={td}>{fmtHalfDays(r.halfDays)}</td>
                <td className={`${td} max-w-xs`}>{r.reason}</td>
                {writable && (
                  <td className={td}>
                    <ActionForm action={decideLeaveAction} className="flex flex-wrap items-center gap-1">
                      <input type="hidden" name="id" value={r.id} />
                      <input name="note" placeholder="Note (needed to reject)" className="h-8 w-44 rounded-md border bg-background px-2 text-xs" />
                      <button name="decision" value="approve" className="h-8 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90">
                        Approve
                      </button>
                      <button name="decision" value="reject" className="h-8 rounded-md border px-3 text-xs font-medium hover:bg-muted">
                        Reject
                      </button>
                    </ActionForm>
                  </td>
                )}
              </tr>
            ))}
          </T>
        )}
      </Panel>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel
          title={`Decided in ${year}`}
          actions={
            <span className="flex gap-2 text-sm">
              <Link className="text-primary hover:underline" href={`/hr/leave?year=${year - 1}`}>
                {year - 1}
              </Link>
              <Link className="text-primary hover:underline" href={`/hr/leave?year=${year + 1}`}>
                {year + 1}
              </Link>
            </span>
          }
        >
          {recent.length === 0 ? (
            <Empty>Nothing yet.</Empty>
          ) : (
            <ul className="grid gap-2 text-sm">
              {recent.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <Link href={`/hr/employees/${r.employee.id}`} className="hover:underline">
                      {r.employee.name}
                    </Link>{" "}
                    · {r.leaveType.name} · {range(r.fromDate, r.toDate)} ({fmtHalfDays(r.halfDays)})
                    {r.decisionNote && <span className="block text-xs text-muted-foreground">{r.decisionNote}</span>}
                  </span>
                  <span className="flex items-center gap-2">
                    <Pill tone={leaveTone(r.status)}>{r.status.toLowerCase()}</Pill>
                    {writable && r.status === "APPROVED" && (
                      <ActionForm action={hrCancelLeaveAction}>
                        <input type="hidden" name="id" value={r.id} />
                        <SubmitButton size="xs" variant="ghost">
                          Cancel
                        </SubmitButton>
                      </ActionForm>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title={`Holidays ${year}`}>
          {holidays.length === 0 ? (
            <Empty>No holidays added for {year}.</Empty>
          ) : (
            <ul className="grid gap-1 text-sm">
              {holidays.map((h) => (
                <li key={h.id} className="flex items-center justify-between gap-2">
                  <span>
                    {fmtDate(h.date)} <span className="text-xs text-muted-foreground">{WEEKDAYS[h.date.getUTCDay()]}</span> · {h.name}
                  </span>
                  {writable && (
                    <ActionForm action={deleteHolidayAction}>
                      <input type="hidden" name="id" value={h.id} />
                      <SubmitButton size="xs" variant="ghost">
                        Remove
                      </SubmitButton>
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
          )}
          {writable && (
            <ActionForm action={saveHolidayAction} className="mt-4 grid gap-2 border-t pt-4 sm:grid-cols-[auto_1fr_auto] sm:items-end">
              <Field label="Date" name="date" type="date" required />
              <Field label="Holiday" name="name" required placeholder="Diwali" />
              <SubmitButton>Add</SubmitButton>
            </ActionForm>
          )}
        </Panel>

        <Panel title="Leave types" className="lg:col-span-2">
          <T head={["Code", "Name", "Per year", "Paid", "Active", ...(writable ? [""] : [])]}>
            {types.map((t) => (
              <tr key={t.id}>
                {writable ? (
                  <td className={td} colSpan={6}>
                    <ActionForm key={`${t.code}|${t.name}|${t.daysPerYear}|${t.paid}|${t.active}`} action={saveLeaveTypeAction} resetOnSuccess={false} className="grid grid-cols-2 items-center gap-2 md:grid-cols-[6rem_1fr_7rem_5rem_5rem_auto]">
                      <input type="hidden" name="id" value={t.id} />
                      <input name="code" defaultValue={t.code} className="h-8 rounded-md border bg-background px-2 text-sm" aria-label="Code" />
                      <input name="name" defaultValue={t.name} className="h-8 rounded-md border bg-background px-2 text-sm" aria-label="Name" />
                      <input name="daysPerYear" type="number" min={0} defaultValue={t.daysPerYear ?? ""} placeholder="no limit" className="h-8 rounded-md border bg-background px-2 text-sm" aria-label="Days per year" />
                      <label className="flex items-center gap-1 text-sm">
                        <input type="checkbox" name="paid" defaultChecked={t.paid} /> paid
                      </label>
                      <label className="flex items-center gap-1 text-sm">
                        <input type="checkbox" name="active" defaultChecked={t.active} /> active
                      </label>
                      <SubmitButton size="xs" variant="outline">
                        Save
                      </SubmitButton>
                    </ActionForm>
                  </td>
                ) : (
                  <>
                    <td className={td}>{t.code}</td>
                    <td className={td}>{t.name}</td>
                    <td className={td}>{t.daysPerYear ?? "no limit"}</td>
                    <td className={td}>{t.paid ? "yes" : "no"}</td>
                    <td className={td}>{t.active ? "yes" : "no"}</td>
                  </>
                )}
              </tr>
            ))}
          </T>
          {writable && (
            <ActionForm action={saveLeaveTypeAction} className="mt-4 grid gap-2 border-t pt-4 md:grid-cols-[6rem_1fr_7rem_auto_auto] md:items-end">
              <Field label="Code" name="code" required placeholder="ML" />
              <Field label="Name" name="name" required placeholder="Maternity leave" />
              <Field label="Days / year" name="daysPerYear" type="number" min={0} placeholder="no limit" />
              <label className="flex items-center gap-1 pb-2 text-sm">
                <input type="checkbox" name="paid" defaultChecked /> paid
              </label>
              <SubmitButton>Add type</SubmitButton>
            </ActionForm>
          )}
          <p className="mt-3 text-xs text-muted-foreground">Allowances are per calendar year; leave counts in the year it starts. Unpaid leave becomes loss of pay in payroll.</p>
        </Panel>
      </div>
    </>
  );
}
