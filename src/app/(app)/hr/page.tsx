import Link from "next/link";
import { db } from "@/server/db";
import { requireArea } from "@/server/auth/session";
import { dailyBoard } from "@/server/hr/attendance";
import { hoursFromNow, todayIso } from "@/lib/dates";
import { fmtHalfDays, fmtTime } from "@/lib/hr";
import { can } from "@/lib/permissions";
import { Empty, Money, PageHeader, Panel, Pill, Stat, fmtDate } from "@/components/page";

export const metadata = { title: "HR overview" };

export default async function HrOverview() {
  const user = await requireArea("hr.employees");
  const salaries = can(user, "hr.salaries");
  const today = todayIso();
  const in30 = hoursFromNow(30 * 24);
  const [board, pending, departments, headcount, payroll, holidays, onLeaveSoon, birthdays] = await Promise.all([
    dailyBoard(today),
    db.leaveRequest.findMany({ where: { status: "PENDING" }, include: { employee: { select: { id: true, name: true } }, leaveType: { select: { name: true } } }, orderBy: { fromDate: "asc" }, take: 8 }),
    db.department.findMany({ where: { active: true }, include: { _count: { select: { employees: { where: { active: true } } } } }, orderBy: { name: "asc" } }),
    db.employee.count({ where: { active: true } }),
    db.employee.aggregate({ where: { active: true }, _sum: { monthlyCtc: true } }),
    db.holiday.findMany({ where: { date: { gte: new Date(`${today}T00:00:00Z`) } }, orderBy: { date: "asc" }, take: 5 }),
    db.leaveRequest.findMany({
      where: { status: "APPROVED", toDate: { gte: new Date(`${today}T00:00:00Z`) }, fromDate: { lte: in30 } },
      include: { employee: { select: { id: true, name: true } }, leaveType: { select: { name: true } } },
      orderBy: { fromDate: "asc" },
      take: 8,
    }),
    db.employee.findMany({ where: { active: true, dateOfBirth: { not: null } }, select: { id: true, name: true, dateOfBirth: true } }),
  ]);
  const checkedIn = board.rows.filter((r) => r.attendance?.checkIn);
  const onLeave = board.rows.filter((r) => r.leave);
  const notIn = board.rows.filter((r) => !r.attendance && !r.leave);
  const md = today.slice(5);
  const upcomingBirthdays = birthdays
    .map((b) => ({ ...b, md: b.dateOfBirth!.toISOString().slice(5, 10) }))
    .filter((b) => b.md >= md)
    .sort((a, b) => a.md.localeCompare(b.md))
    .slice(0, 5);
  return (
    <>
      <PageHeader title="HR overview" description={`Today, ${fmtDate(new Date(`${today}T00:00:00Z`))}${board.working ? "" : " (not a working day)"}`} />
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Employees" value={headcount} hint={`${departments.length} department${departments.length === 1 ? "" : "s"}`} href="/hr/employees" />
        <Stat label="Checked in today" value={`${checkedIn.length} / ${board.rows.length}`} hint={`${board.rows.filter((r) => r.late).length} late`} href="/hr/attendance" />
        <Stat label="On leave today" value={onLeave.length} href="/hr/leave" />
        {salaries && <Stat label="Monthly payroll (CTC)" value={<Money value={payroll._sum.monthlyCtc ?? 0} />} href="/hr/payroll" />}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Leave waiting for approval" actions={<Link href="/hr/leave" className="text-sm text-primary hover:underline">All leave</Link>}>
          {pending.length === 0 ? (
            <Empty>Nothing to approve.</Empty>
          ) : (
            <ul className="grid gap-2 text-sm">
              {pending.map((r) => (
                <li key={r.id} className="flex justify-between gap-2">
                  <span>
                    <Link href={`/hr/employees/${r.employee.id}`} className="font-medium hover:underline">
                      {r.employee.name}
                    </Link>{" "}
                    · {r.leaveType.name}
                  </span>
                  <span className="text-muted-foreground">
                    {fmtDate(r.fromDate)} · {fmtHalfDays(r.halfDays)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Today" actions={<Link href="/hr/attendance" className="text-sm text-primary hover:underline">Attendance</Link>}>
          <div className="grid gap-3 text-sm">
            <div>
              <div className="mb-1 text-xs text-muted-foreground">In ({checkedIn.length})</div>
              {checkedIn.length === 0 ? "—" : checkedIn.map((r) => (
                <span key={r.employee.id} className="mr-3 inline-block">
                  {r.employee.name} <span className="text-xs text-muted-foreground">{fmtTime(r.attendance?.checkIn)}</span>
                  {r.late && <span className="ml-1 text-xs text-amber-700">late</span>}
                </span>
              ))}
            </div>
            <div>
              <div className="mb-1 text-xs text-muted-foreground">On leave ({onLeave.length})</div>
              {onLeave.length === 0 ? "—" : onLeave.map((r) => <span key={r.employee.id} className="mr-3 inline-block">{r.employee.name}</span>)}
            </div>
            {board.working && (
              <div>
                <div className="mb-1 text-xs text-muted-foreground">Not in yet ({notIn.length})</div>
                {notIn.length === 0 ? "—" : notIn.map((r) => <span key={r.employee.id} className="mr-3 inline-block">{r.employee.name}</span>)}
              </div>
            )}
          </div>
        </Panel>
        <Panel title="Departments" actions={<Link href="/hr/departments" className="text-sm text-primary hover:underline">Manage</Link>}>
          {departments.length === 0 ? (
            <Empty>No departments yet.</Empty>
          ) : (
            <ul className="grid gap-1 text-sm">
              {departments.map((d) => (
                <li key={d.id} className="flex justify-between">
                  <span>{d.name}</span>
                  <span className="text-muted-foreground">{d._count.employees}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Coming up">
          <div className="grid gap-3 text-sm">
            <div>
              <div className="mb-1 text-xs text-muted-foreground">Leave in the next 30 days</div>
              {onLeaveSoon.length === 0
                ? "—"
                : onLeaveSoon.map((r) => (
                    <div key={r.id}>
                      {r.employee.name} · {r.leaveType.name} · {fmtDate(r.fromDate)} ({fmtHalfDays(r.halfDays)})
                    </div>
                  ))}
            </div>
            <div>
              <div className="mb-1 text-xs text-muted-foreground">Holidays</div>
              {holidays.length === 0 ? "—" : holidays.map((h) => <div key={h.id}>{fmtDate(h.date)} · {h.name}</div>)}
            </div>
            {upcomingBirthdays.length > 0 && (
              <div>
                <div className="mb-1 text-xs text-muted-foreground">Birthdays this year</div>
                {upcomingBirthdays.map((b) => (
                  <div key={b.id}>
                    {b.name} · {new Date(`2000-${b.md}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })} {b.md === md && <Pill tone="green">today</Pill>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </Panel>
      </div>
    </>
  );
}
