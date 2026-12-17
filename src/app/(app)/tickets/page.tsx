import Link from "next/link";
import { requireUser } from "@/server/auth/session";
import { asView, isTicketManager, listTickets, ticketProjects } from "@/server/projects/tickets";
import { Empty, PageHeader, Panel, Pill } from "@/components/page";
import { TicketTable, ViewTabs } from "./ticket-ui";

export const metadata = { title: "My tickets" };

export default async function MyTicketsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const user = await requireUser({ employee: true });
  const view = asView((await searchParams).view, "mine");
  const [projects, tickets] = await Promise.all([ticketProjects(user), listTickets(user, { view })]);
  return (
    <>
      <PageHeader
        title="My tickets"
        description={isTicketManager(user) ? "Tickets across every project" : "Tickets in the projects you are a member of"}
      />
      {projects.length === 0 ? (
        <Empty>You are not a member of any project yet. Ask a project manager to add you to one.</Empty>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[1fr_16rem]">
          <div className="min-w-0">
            <ViewTabs base="/tickets" view={view} />
            <TicketTable
              tickets={tickets}
              showProject
              empty={view === "mine" ? "Nothing assigned to you right now." : "No tickets here."}
            />
          </div>
          <Panel title="Projects">
            <ul className="grid gap-2 text-sm">
              {projects.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2">
                  <Link href={`/tickets/project/${p.id}`} className="text-primary hover:underline">
                    {p.name}
                    {!p.active && <span className="text-xs text-muted-foreground"> · inactive</span>}
                  </Link>
                  <Pill tone={p._count.tickets ? "amber" : "default"}>{p._count.tickets} open</Pill>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      )}
    </>
  );
}
