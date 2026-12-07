import Link from "next/link";
import { requireArea } from "@/server/auth/session";
import { dailyBoard, monthRegister } from "@/server/hr/attendance";
import { can } from "@/lib/permissions";
import { todayIso } from "@/lib/dates";
import { WEEKDAYS, addDays, fmtMinutes, fmtTime, istMinutes } from "@/lib/hr";
import { Empty, PageHeader, Panel, Pill, T, fmtDate, td, tdNum } from "@/components/page";
import { ActionForm, Field, NativeSelect, SubmitButton } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { DayBox, Legend } from "../register";
import { markAllAction, markAttendanceAction, saveWorkRulesAction } from "../actions";

export const metadata = { title: "Attendance" };

const hhmm = (t: Date | null) => {
  if (!t) return "";
  const m = istMinutes(t);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ date?: string; month?: string }> }) {
  const user = await requireArea("hr.attendance");
  const sp = await searchParams;
  const writable = can(user, "hr.attendance.edit");
  const today = todayIso();

  if (sp.month && /^\d{4}-\d{2}$/.test(sp.month)) {
    const { days, rows } = await monthRegister(sp.month);
    const [y, m] = sp.month.split("-").map(Number);
    const prev = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, "0")}`;
    const next = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}`;
    return (
      <>
        <PageHeader
          title={`Attendance register · ${new Date(`${sp.month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })}`}
          description="Every employee, every day. Click a day to correct it. Days with no record (?) are not deducted until HR marks them."
          actions={
            <div className="flex gap-2">
              <Button variant="outline" asChild>
                <Link href={`/hr/attendance?month=${prev}`}>← {prev}</Link>
              </Button>
              <Button variant="outline" asChild>
                <Link href={`/hr/attendance?month=${next}`}>{next} →</Link>
              </Button>
              <Button variant="outline" asChild>
                <Link href="/hr/attendance">Today</Link>
              </Button>
            </div>
          }
        />
        {rows.length === 0 ? (
          <Empty>No employees in this month.</Empty>
        ) : (
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="text-sm">
              <thead>
                <tr className="border-b text-xs text-muted-foreground">
                  <th className="sticky left-0 bg-card px-3 py-2 text-left font-medium">Employee</th>
                  {days.map((d) => (
                    <th key={d} className="px-0.5 py-2 text-center font-normal">
                      <div>{Number(d.slice(8))}</div>
                      <div className="text-[10px]">{WEEKDAYS[new Date(`${d}T00:00:00Z`).getUTCDay()].slice(0, 2)}</div>
                    </th>
                  ))}
                  <th className="px-2 py-2 text-right font-medium">Present</th>
                  <th className="px-2 py-2 text-right font-medium">Leave</th>
                  <th className="px-2 py-2 text-right font-medium">LOP</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.employee.id} className="border-b last:border-0">
                    <td className="sticky left-0 bg-card px-3 py-1.5 whitespace-nowrap">
                      <Link href={`/hr/employees/${r.employee.id}?month=${sp.month}`} className="font-medium hover:underline">
                        {r.employee.name}
                      </Link>
                      <div className="text-[11px] text-muted-foreground">{r.employee.departmentName ?? r.employee.code}</div>
                    </td>
                    {r.summary.cells.map((c) => (
                      <td key={c.date} className="px-0.5 py-1.5">
                        {c.date <= today ? (
                          <Link href={`/hr/attendance?date=${c.date}`}>
                            <DayBox cell={c} small />
                          </Link>
                        ) : (
                          <DayBox cell={c} small />
                        )}
                      </td>
                    ))}
                    <td className="px-2 text-right tabular-nums">{r.summary.present / 2}</td>
                    <td className="px-2 text-right tabular-nums">{(r.summary.paidLeave + r.summary.unpaidLeave) / 2}</td>
                    <td className={`px-2 text-right tabular-nums ${r.summary.lopHalfDays ? "text-destructive" : ""}`}>{r.summary.lopHalfDays / 2}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Legend />
      </>
    );
  }

  const date = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) && sp.date <= today ? sp.date : today;
  const board = await dailyBoard(date);
  const counts = {
    in: board.rows.filter((r) => r.attendance && r.attendance.status !== "ABSENT").length,
    leave: board.rows.filter((r) => r.leave).length,
    late: board.rows.filter((r) => r.late).length,
    none: board.rows.filter((r) => !r.attendance && !r.leave).length,
  };
  const { rules } = board;
  return (
    <>
      <PageHeader
        title="Attendance"
        description={`${fmtDate(new Date(`${date}T00:00:00Z`))} · ${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]}${board.working ? "" : " · not a working day"}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <Link href={`/hr/attendance?date=${addDays(date, -1)}`}>← Previous day</Link>
            </Button>
            {date < today && (
              <Button variant="outline" asChild>
                <Link href={`/hr/attendance?date=${addDays(date, 1)}`}>Next day →</Link>
              </Button>
            )}
            <Button asChild>
              <Link href={`/hr/attendance?month=${date.slice(0, 7)}`}>Monthly register</Link>
            </Button>
          </div>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        <Pill tone="green">{counts.in} in</Pill>
        <Pill tone="blue">{counts.leave} on leave</Pill>
        <Pill tone="amber">{counts.late} late</Pill>
        <Pill>{counts.none} no record</Pill>
      </div>
      {board.rows.length === 0 ? (
        <Empty>No active employees yet.</Empty>
      ) : (
        <T head={["Employee", "Status", "In", "Out", <span key="w" className="block text-right">Worked</span>, ...(writable ? ["Correct"] : [])]}>
          {board.rows.map(({ employee: e, attendance: a, leave: l, late, minutes }) => (
            <tr key={e.id}>
              <td className={td}>
                <Link href={`/hr/employees/${e.id}`} className="font-medium hover:underline">
                  {e.name}
                </Link>
                <div className="text-xs text-muted-foreground">{e.department?.name ?? e.code}</div>
              </td>
              <td className={td}>
                {l && <Pill tone="blue">{`${l.leaveType.name}${l.halfDay ? " (½)" : ""}`}</Pill>}{" "}
                {a ? <Pill tone={a.status === "PRESENT" ? "green" : a.status === "HALF_DAY" ? "amber" : "red"}>{a.status === "HALF_DAY" ? "half day" : a.status.toLowerCase()}</Pill> : !l && <span className="text-xs text-muted-foreground">no record</span>}
                {late && <span className="ml-1 text-xs text-amber-700">late</span>}
                {a?.source === "HR" && <div className="text-[11px] text-muted-foreground">marked by HR{a.note ? `: ${a.note}` : ""}</div>}
              </td>
              <td className={td}>{fmtTime(a?.checkIn)}</td>
              <td className={td}>{a?.checkIn && !a.checkOut && date === today ? <span className="text-xs text-emerald-700">working</span> : fmtTime(a?.checkOut)}</td>
              <td className={tdNum}>{minutes ? fmtMinutes(minutes) : "—"}</td>
              {writable && (
                <td className={td}>
                  <ActionForm key={`${a?.id}-${a?.status}-${a?.checkIn?.getTime()}-${a?.checkOut?.getTime()}`} action={markAttendanceAction} resetOnSuccess={false} className="flex flex-wrap items-center gap-1">
                    <input type="hidden" name="employeeId" value={e.id} />
                    <input type="hidden" name="date" value={date} />
                    <NativeSelect name="status" defaultValue={a?.status ?? "PRESENT"} className="h-8 w-28 text-xs">
                      <option value="PRESENT">Present</option>
                      <option value="HALF_DAY">Half day</option>
                      <option value="ABSENT">Absent</option>
                      {a && <option value="CLEAR">Clear</option>}
                    </NativeSelect>
                    <input type="time" name="checkIn" defaultValue={hhmm(a?.checkIn ?? null)} className="h-8 rounded-md border bg-background px-1 text-xs" aria-label="In" />
                    <input type="time" name="checkOut" defaultValue={hhmm(a?.checkOut ?? null)} className="h-8 rounded-md border bg-background px-1 text-xs" aria-label="Out" />
                    <input name="note" defaultValue={a?.note ?? ""} placeholder="Note" className="h-8 w-24 rounded-md border bg-background px-2 text-xs" />
                    <SubmitButton size="xs" variant="outline">
                      Save
                    </SubmitButton>
                  </ActionForm>
                </td>
              )}
            </tr>
          ))}
        </T>
      )}
      {writable && counts.none > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          <ActionForm action={markAllAction}>
            <input type="hidden" name="date" value={date} />
            <input type="hidden" name="status" value="PRESENT" />
            <SubmitButton variant="outline" size="sm">
              Mark the {counts.none} without a record present
            </SubmitButton>
          </ActionForm>
          <ActionForm action={markAllAction}>
            <input type="hidden" name="date" value={date} />
            <input type="hidden" name="status" value="ABSENT" />
            <SubmitButton variant="outline" size="sm">
              …or absent
            </SubmitButton>
          </ActionForm>
        </div>
      )}
      <Panel title="Attendance rules" className="mt-6">
        {writable ? (
          <ActionForm key={`${rules.workStart}|${rules.fullDayMinutes}|${rules.lateGraceMinutes}|${rules.weeklyOffs.join()}`} action={saveWorkRulesAction} resetOnSuccess={false} className="grid gap-3 md:grid-cols-4">
            <Field label="Office starts at" name="workStartTime" type="time" defaultValue={rules.workStart} required />
            <Field label="Late after (minutes of grace)" name="lateGraceMinutes" type="number" min={0} max={240} defaultValue={String(rules.lateGraceMinutes)} />
            <Field label="Hours for a full day" name="fullDayHours" type="number" step="0.5" min={1} max={16} defaultValue={String(rules.fullDayMinutes / 60)} hint="Less than this at check-out makes a half day" />
            <fieldset className="grid gap-1 text-sm">
              <legend className="mb-1 text-sm font-medium">Weekly off</legend>
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                {WEEKDAYS.map((w, i) => (
                  <label key={w} className="flex items-center gap-1">
                    <input type="checkbox" name="weeklyOff" value={i} defaultChecked={rules.weeklyOffs.includes(i)} /> {w.slice(0, 3)}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="md:col-span-4">
              <SubmitButton>Save rules</SubmitButton>
            </div>
          </ActionForm>
        ) : (
          <p className="text-sm">
            Office starts {rules.workStart} (late after {rules.lateGraceMinutes} min) · full day {rules.fullDayMinutes / 60} h · weekly off: {rules.weeklyOffs.map((i) => WEEKDAYS[i]).join(", ") || "none"}
          </p>
        )}
      </Panel>
    </>
  );
}
