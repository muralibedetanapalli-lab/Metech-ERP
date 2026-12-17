import Link from "next/link";
import { Empty, Pill, T, td } from "@/components/page";
import { cn } from "@/lib/utils";
import { priorityLabel, priorityTone, statusLabel, statusTone, ticketKey } from "@/lib/tickets";
import { TICKET_VIEWS, type TicketView } from "@/server/projects/tickets";

export const fmtDateTime = (d: Date | null | undefined) => (d ? d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—");

export const personName = (u: { name: string } | null | undefined) => u?.name ?? "a deleted user";

export function StatusPill({ status }: { status: string }) {
  return <Pill tone={statusTone(status)}>{statusLabel(status)}</Pill>;
}

export function PriorityPill({ priority }: { priority: string }) {
  return <Pill tone={priorityTone(priority)}>{priorityLabel(priority)}</Pill>;
}

/** Filter tabs: Assigned to me / Open / Closed / All. */
export function ViewTabs({ base, view }: { base: string; view: TicketView }) {
  return (
    <div className="mb-4 flex flex-wrap gap-1 text-sm">
      {(Object.keys(TICKET_VIEWS) as TicketView[]).map((v) => (
        <Link
          key={v}
          href={`${base}?view=${v}`}
          className={cn("rounded-full border px-3 py-1 hover:bg-muted", v === view && "border-primary bg-primary text-primary-foreground hover:bg-primary/90")}
          aria-current={v === view ? "page" : undefined}
        >
          {TICKET_VIEWS[v]}
        </Link>
      ))}
    </div>
  );
}

interface Row {
  id: string;
  number: number;
  title: string;
  status: string;
  priority: string;
  updatedAt: Date;
  project: { code: string; name: string };
  assignee: { name: string } | null;
  createdBy: { name: string } | null;
}

export function TicketTable({ tickets, showProject, empty }: { tickets: Row[]; showProject?: boolean; empty: React.ReactNode }) {
  if (!tickets.length) return <Empty>{empty}</Empty>;
  return (
    <T head={["Ticket", ...(showProject ? ["Project"] : []), "Status", "Priority", "Assignee", "Opened by", "Updated"]}>
      {tickets.map((t) => (
        <tr key={t.id} className="hover:bg-muted/30">
          <td className={cn(td, "min-w-56")}>
            <Link href={`/tickets/${t.id}`} className="font-medium whitespace-nowrap text-primary hover:underline">
              {ticketKey(t.project.code, t.number)}
            </Link>
            <div className="max-w-md">{t.title}</div>
          </td>
          {showProject && <td className={td}>{t.project.name}</td>}
          <td className={td}>
            <StatusPill status={t.status} />
          </td>
          <td className={td}>
            <PriorityPill priority={t.priority} />
          </td>
          <td className={cn(td, "whitespace-nowrap")}>{t.assignee?.name ?? <span className="text-muted-foreground">unassigned</span>}</td>
          <td className={cn(td, "whitespace-nowrap")}>{personName(t.createdBy)}</td>
          <td className={cn(td, "whitespace-nowrap text-muted-foreground")}>{fmtDateTime(t.updatedAt)}</td>
        </tr>
      ))}
    </T>
  );
}
