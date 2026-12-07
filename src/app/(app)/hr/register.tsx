import { DAY_CODE_LABEL, type DayCell, type DayCode, type MonthSummary, fmtHalfDays } from "@/lib/hr";
import type { LeaveBalance } from "@/server/hr/leave";
import { cn } from "@/lib/utils";

const SHORT: Record<DayCode, string> = { P: "P", H: "½", A: "A", L: "L", HL: "½L", U: "U", HU: "½U", OFF: "", HOL: "H", MISS: "?", FUT: "" };

const TONE: Record<DayCode, string> = {
  P: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200",
  H: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  A: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-200",
  L: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200",
  HL: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200",
  U: "bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-200",
  HU: "bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-200",
  OFF: "bg-muted text-muted-foreground",
  HOL: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200",
  MISS: "border border-dashed border-amber-400 text-amber-700",
  FUT: "text-muted-foreground/40",
};

export function DayBox({ cell, small = false }: { cell: DayCell; small?: boolean }) {
  return (
    <div
      title={`${cell.date}: ${DAY_CODE_LABEL[cell.code] || "—"}${cell.lop ? ` (loss of pay ${fmtHalfDays(cell.lop)})` : ""}`}
      className={cn("flex items-center justify-center rounded text-[11px] font-medium tabular-nums", small ? "size-6" : "size-9", TONE[cell.code])}
    >
      {cell.code === "FUT" || cell.code === "OFF" ? <span className="opacity-60">{Number(cell.date.slice(8))}</span> : SHORT[cell.code]}
    </div>
  );
}

/** A month as a calendar (weeks start on Monday). */
export function MonthCalendar({ summary }: { summary: MonthSummary }) {
  const first = new Date(`${summary.cells[0].date}T00:00:00Z`).getUTCDay();
  const pad = (first + 6) % 7;
  return (
    <div>
      <div className="grid w-max grid-cols-7 gap-1 text-center text-[11px] text-muted-foreground">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <div key={d} className="w-9">
            {d}
          </div>
        ))}
        {Array.from({ length: pad }).map((_, i) => (
          <div key={`p${i}`} />
        ))}
        {summary.cells.map((c) => (
          <DayBox key={c.date} cell={c} />
        ))}
      </div>
      <Legend />
    </div>
  );
}

export function Legend() {
  const codes: DayCode[] = ["P", "H", "A", "L", "U", "HOL", "OFF", "MISS"];
  return (
    <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
      {codes.map((c) => (
        <span key={c} className="flex items-center gap-1">
          <span className={cn("inline-flex size-4 items-center justify-center rounded text-[9px]", TONE[c])}>{SHORT[c]}</span>
          {DAY_CODE_LABEL[c]}
        </span>
      ))}
    </div>
  );
}

export function SummaryLine({ s }: { s: MonthSummary }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      <span>
        Present <b>{s.present / 2}</b> of {s.workingDays}
      </span>
      <span>
        Paid leave <b>{s.paidLeave / 2}</b>
      </span>
      <span>
        Unpaid leave <b>{s.unpaidLeave / 2}</b>
      </span>
      <span>
        Absent <b>{s.absent / 2}</b>
      </span>
      <span>
        Late <b>{s.late}</b>
      </span>
      {s.missing > 0 && <span className="text-amber-700">No record {s.missing}</span>}
      {s.lopHalfDays > 0 && <span className="text-destructive">Loss of pay {fmtHalfDays(s.lopHalfDays)}</span>}
    </div>
  );
}

export function Balances({ balances }: { balances: LeaveBalance[] }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {balances.map((b) => (
        <div key={b.leaveType.id} className="rounded-lg border p-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-medium">{b.leaveType.name}</span>
            <span className="text-xs text-muted-foreground">{b.leaveType.paid ? "paid" : "unpaid"}</span>
          </div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{b.available == null ? "—" : b.available / 2}</div>
          <div className="text-xs text-muted-foreground">
            {b.allowance == null ? "no yearly limit" : `left of ${b.allowance / 2}`} · taken {b.taken / 2}
            {b.pending ? ` · pending ${b.pending / 2}` : ""}
          </div>
        </div>
      ))}
    </div>
  );
}

export const leaveTone = (s: string) => (s === "APPROVED" ? "green" : s === "PENDING" ? "amber" : s === "REJECTED" ? "red" : "default") as "green" | "amber" | "red" | "default";
