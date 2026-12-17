import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/server/auth/session";
import { AppError } from "@/server/errors";
import { getTicket, listMembers } from "@/server/projects/tickets";
import { TICKET_STATUSES, statusLabel, ticketKey } from "@/lib/tickets";
import { Empty, PageHeader, Panel } from "@/components/page";
import { ActionForm, SelectField, SubmitButton, TextareaField } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { postUpdateAction, transferTicketAction } from "../actions";
import { PriorityPill, StatusPill, fmtDateTime, personName } from "../ticket-ui";

type Loaded = Awaited<ReturnType<typeof getTicket>>;
type Event = Loaded["ticket"]["events"][number];

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser({ employee: true });
  try {
    const { ticket } = await getTicket(user, id);
    return { title: `${ticketKey(ticket.project.code, ticket.number)} ${ticket.title}` };
  } catch {
    return { title: "Ticket" };
  }
}

/** One line of history: who did what, when, and the comment or note if any. */
function HistoryItem({ e }: { e: Event }) {
  const who = <strong className="font-medium">{personName(e.actor)}</strong>;
  const what =
    e.kind === "CREATED" ? (
      <>
        {who} opened the ticket and assigned it to <strong className="font-medium">{personName(e.toUser)}</strong>
      </>
    ) : e.kind === "TRANSFER" ? (
      <>
        {who} transferred it from <strong className="font-medium">{personName(e.fromUser)}</strong> to{" "}
        <strong className="font-medium">{personName(e.toUser)}</strong>
      </>
    ) : e.toStatus ? (
      <>
        {who} changed the status from <StatusPill status={e.fromStatus ?? "OPEN"} /> to <StatusPill status={e.toStatus} />
      </>
    ) : (
      <>{who} commented</>
    );
  return (
    <li className="relative border-l pb-5 pl-5 last:pb-0">
      <span className={`absolute top-1.5 -left-[5px] size-2.5 rounded-full ${e.kind === "UPDATE" && !e.toStatus ? "bg-muted-foreground/40" : "bg-primary"}`} />
      <div className="text-sm leading-6">{what}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">{fmtDateTime(e.createdAt)}</div>
      {e.body && <div className="mt-2 rounded-lg bg-muted/50 px-3 py-2 text-sm whitespace-pre-wrap">{e.body}</div>}
    </li>
  );
}

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser({ employee: true });
  let loaded: Loaded;
  try {
    loaded = await getTicket(user, id);
  } catch (err) {
    if (err instanceof AppError && err.status === 404) notFound();
    if (err instanceof AppError && err.status === 403) {
      return (
        <>
          <PageHeader title="Ticket" />
          <Empty>You are not a member of this ticket&apos;s project.</Empty>
        </>
      );
    }
    throw err;
  }
  const { ticket: t, works } = loaded;
  const members = works ? (await listMembers(t.projectId)).filter((m) => m.user.active && m.userId !== t.assigneeId) : [];
  const key = ticketKey(t.project.code, t.number);
  const closed = t.status === "CLOSED";
  return (
    <>
      <PageHeader
        title={`${key} · ${t.title}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusPill status={t.status} />
            <PriorityPill priority={t.priority} />
            <span>
              in{" "}
              <Link href={`/tickets/project/${t.projectId}`} className="text-primary hover:underline">
                {t.project.name}
              </Link>
            </span>
          </span>
        }
        actions={
          <Button variant="outline" asChild>
            <Link href={`/tickets/project/${t.projectId}`}>All {t.project.code} tickets</Link>
          </Button>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="grid min-w-0 content-start gap-6">
          <Panel title="Description">
            {t.description ? <div className="text-sm whitespace-pre-wrap">{t.description}</div> : <p className="text-sm text-muted-foreground">No description.</p>}
          </Panel>
          <Panel title="History">
            <ol className="ml-1">
              {t.events.map((e) => (
                <HistoryItem key={e.id} e={e} />
              ))}
            </ol>
          </Panel>
          <Panel title={works ? "Post an update" : "Comment"}>
            <ActionForm key={t.status} action={postUpdateAction} className="grid gap-3">
              <input type="hidden" name="id" value={t.id} />
              <input type="hidden" name="projectId" value={t.projectId} />
              <TextareaField label={works ? "Update" : "Comment"} name="body" placeholder={works ? "What changed? What's next?" : "Add a comment for the assignee"} />
              {works ? (
                <div className="flex flex-wrap items-end gap-3">
                  <SelectField label="Status" name="status" defaultValue={t.status} className="w-44" options={Object.entries(TICKET_STATUSES).map(([value, label]) => ({ value, label }))} />
                  <SubmitButton>Post update</SubmitButton>
                  {!closed && (
                    <SubmitButton variant="outline" name="close" value="1">
                      Close ticket
                    </SubmitButton>
                  )}
                </div>
              ) : (
                <div>
                  <SubmitButton>Comment</SubmitButton>
                  <p className="mt-2 text-xs text-muted-foreground">Only the assignee changes the status, closes or transfers this ticket.</p>
                </div>
              )}
            </ActionForm>
          </Panel>
        </div>
        <div className="grid content-start gap-6">
          <Panel title="Details">
            <dl className="grid grid-cols-[6rem_1fr] gap-y-2 text-sm">
              <dt className="text-muted-foreground">Assignee</dt>
              <dd className="font-medium">{t.assignee ? (t.assignee.id === user.id ? `${t.assignee.name} (me)` : t.assignee.name) : "Unassigned"}</dd>
              <dt className="text-muted-foreground">Status</dt>
              <dd>{statusLabel(t.status)}</dd>
              <dt className="text-muted-foreground">Opened by</dt>
              <dd>{personName(t.createdBy)}</dd>
              <dt className="text-muted-foreground">Opened</dt>
              <dd>{fmtDateTime(t.createdAt)}</dd>
              <dt className="text-muted-foreground">Updated</dt>
              <dd>{fmtDateTime(t.updatedAt)}</dd>
              {t.closedAt && (
                <>
                  <dt className="text-muted-foreground">Closed</dt>
                  <dd>{fmtDateTime(t.closedAt)}</dd>
                </>
              )}
            </dl>
          </Panel>
          {works && (
            <Panel title="Transfer">
              {closed ? (
                <p className="text-sm text-muted-foreground">Reopen the ticket to transfer it.</p>
              ) : members.length === 0 ? (
                <p className="text-sm text-muted-foreground">No other members in this project to transfer to.</p>
              ) : (
                <ActionForm key={t.assigneeId ?? ""} action={transferTicketAction} className="grid gap-3">
                  <input type="hidden" name="id" value={t.id} />
                  <input type="hidden" name="projectId" value={t.projectId} />
                  <SelectField label="Transfer to" name="toUserId" required placeholder="Choose a member" options={members.map((m) => ({ value: m.userId, label: m.user.name }))} />
                  <TextareaField label="Note (optional)" name="note" placeholder="Context for the next person" />
                  <div>
                    <SubmitButton variant="outline">Transfer</SubmitButton>
                  </div>
                </ActionForm>
              )}
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
