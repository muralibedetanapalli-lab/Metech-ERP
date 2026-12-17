import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/server/auth/session";
import { AppError } from "@/server/errors";
import { asView, canManageMembers, listMembers, listTickets, projectForActor } from "@/server/projects/tickets";
import { TICKET_PRIORITIES } from "@/lib/tickets";
import { canView } from "@/lib/permissions";
import { Empty, PageHeader, Panel } from "@/components/page";
import { ActionForm, SelectField, SubmitButton, TextareaField, Field } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { createTicketAction } from "../../actions";
import { TicketTable, ViewTabs } from "../../ticket-ui";

export const metadata = { title: "Project tickets" };

export default async function ProjectTicketsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ view?: string }> }) {
  const { id } = await params;
  const user = await requireUser({ employee: true });
  const view = asView((await searchParams).view, "open");
  let access;
  try {
    access = await projectForActor(user, id);
  } catch (err) {
    if (err instanceof AppError && err.status === 404) notFound();
    if (err instanceof AppError && err.status === 403) {
      return (
        <>
          <PageHeader title="Project tickets" />
          <Empty>You are not a member of this project. Ask a project manager to add you.</Empty>
        </>
      );
    }
    throw err;
  }
  const { project } = access;
  const [tickets, members] = await Promise.all([listTickets(user, { projectId: id, view }), listMembers(id)]);
  const active = members.filter((m) => m.user.active);
  return (
    <>
      <PageHeader
        title={`${project.name} tickets`}
        description={`${project.code} · ${members.length} member${members.length === 1 ? "" : "s"}`}
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/tickets">My tickets</Link>
            </Button>
            {canView(user, "erp.projects") && (
              <Button variant="outline" asChild>
                <Link href={`/erp/projects/${id}`}>Project</Link>
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_20rem]">
        <div className="min-w-0">
          <ViewTabs base={`/tickets/project/${id}`} view={view} />
          <TicketTable tickets={tickets} empty={view === "mine" ? "Nothing in this project is assigned to you." : "No tickets here."} />
        </div>
        <div className="grid content-start gap-6">
          <Panel title="Open a ticket">
            {active.length === 0 ? (
              <p className="text-sm text-muted-foreground">Add members to the project first: a ticket is assigned to one of them.</p>
            ) : (
              <ActionForm action={createTicketAction} className="grid gap-3">
                <input type="hidden" name="projectId" value={id} />
                <Field label="Title" name="title" required maxLength={200} placeholder="What needs doing?" />
                <TextareaField label="Description" name="description" placeholder="Details, steps, links…" />
                <SelectField label="Assign to" name="assigneeId" required placeholder="Choose a member" options={active.map((m) => ({ value: m.user.id, label: m.user.id === user.id ? `${m.user.name} (me)` : m.user.name }))} />
                <SelectField label="Priority" name="priority" defaultValue="MEDIUM" options={Object.entries(TICKET_PRIORITIES).map(([value, label]) => ({ value, label }))} />
                <div>
                  <SubmitButton>Open ticket</SubmitButton>
                </div>
              </ActionForm>
            )}
          </Panel>
          <Panel title="Members">
            {members.length === 0 ? (
              <p className="text-sm text-muted-foreground">No members yet.</p>
            ) : (
              <ul className="grid gap-1 text-sm">
                {members.map((m) => (
                  <li key={m.userId}>
                    {m.user.name}
                    {!m.user.active && <span className="text-xs text-muted-foreground"> · inactive</span>}
                  </li>
                ))}
              </ul>
            )}
            {canManageMembers(user) && (
              <Link href={`/erp/projects/${id}#members`} className="mt-3 block text-xs text-primary hover:underline">
                Manage members
              </Link>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
