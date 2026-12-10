import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requirePage } from "@/server/auth/session";
import { sortRoles } from "@/server/auth/access-roles";
import { EXTRAS, LOCKED_KEYS, MODULES, levelOf, summarise } from "@/lib/permissions";
import { PageHeader, Panel, Pill } from "@/components/page";
import { ActionForm, Field, SubmitButton, TextareaField } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { deleteRoleAction, saveRoleAction } from "../../actions";

export const metadata = { title: "Access role" };

const LEVELS = [
  { value: "", label: "No access" },
  { value: "view", label: "View" },
  { value: "edit", label: "Edit" },
] as const;

export default async function AccessRolePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  await requirePage("sys.settings.edit");
  const isNew = id === "new";
  const role = isNew ? null : await db.accessRole.findUnique({ where: { id }, include: { users: { where: { active: true }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" } } } });
  if (!isNew && !role) notFound();
  const all = sortRoles(await db.accessRole.findMany({ select: { id: true, key: true, name: true, permissions: true } }));
  const from = isNew && sp.from ? all.find((r) => r.id === sp.from) : null;
  const perms = role?.permissions ?? from?.permissions.filter((p) => p !== "*") ?? [];
  const locked = Boolean(role?.key && LOCKED_KEYS.includes(role.key));
  const title = isNew ? (from ? `New role (copy of ${from.name})` : "New access role") : role!.name;

  return (
    <>
      <PageHeader
        title={title}
        description={isNew ? "Pick what this role can see and change on each screen." : summarise(role!.permissions)}
        actions={
          <Button variant="outline" asChild>
            <Link href="/settings">Back to settings</Link>
          </Button>
        }
      />
      {isNew && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Start from:</span>
          {all
            .filter((r) => r.key !== "OWNER" && r.key !== "EMPLOYEE")
            .map((r) => (
              <Link key={r.id} href={`/settings/roles/new?from=${r.id}`} className={`rounded-full border px-3 py-1 hover:border-primary ${from?.id === r.id ? "border-primary bg-primary/10" : ""}`}>
                {r.name}
              </Link>
            ))}
        </div>
      )}
      <ActionForm key={`${id}-${from?.id ?? ""}`} action={saveRoleAction} resetOnSuccess={false} className="grid gap-6">
        {!isNew && <input type="hidden" name="id" value={id} />}
        <Panel title="Role">
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Name" name="name" required defaultValue={role?.name ?? (from ? `${from.name} (copy)` : "")} readOnly={Boolean(role?.key)} hint={role?.key ? "Built-in roles keep their name" : undefined} />
            <Field label="Description" name="description" defaultValue={role?.description ?? ""} placeholder="What this role is for" />
            <TextareaField
              label="Default for designations"
              name="designations"
              rows={2}
              defaultValue={role?.designations.join(", ") ?? ""}
              placeholder="Head of Sales, Sales Manager"
              className="md:col-span-2"
            />
            <p className="-mt-2 text-xs text-muted-foreground md:col-span-2">
              Comma-separated. When an owner gives an employee a login, this role is suggested for these designations (matched ignoring case).
            </p>
          </div>
        </Panel>

        {locked ? (
          <Panel title="Access">
            <p className="text-sm text-muted-foreground">
              {role!.key === "OWNER" ? "Owners always have full access to everything, including users, access roles and settings." : "Employees only see their own workspace: check in and out, leave and payslips."} These rights can&apos;t be changed;
              create a new role instead.
            </p>
          </Panel>
        ) : (
          <>
            {MODULES.map((m) => (
              <Panel key={m.key} title={m.label}>
                <div className="grid gap-1">
                  {m.areas.map((a) => {
                    const current = levelOf(perms, a.key) ?? "";
                    return (
                      <div key={a.key} className="grid items-center gap-2 border-b py-2 last:border-0 sm:grid-cols-[1fr_auto]">
                        <div>
                          <div className="text-sm font-medium">{a.label}</div>
                          {"hint" in a && a.hint && <div className="text-xs text-muted-foreground">{a.hint}</div>}
                        </div>
                        <div className="flex gap-1">
                          {LEVELS.filter((l) => !l.value || (a.levels as readonly string[]).includes(l.value)).map((l) => (
                            <label key={l.value} className="cursor-pointer">
                              <input type="radio" name={`area:${a.key}`} value={l.value} defaultChecked={current === l.value} className="peer sr-only" />
                              <span className="inline-block rounded-md border px-3 py-1 text-xs peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
                                {l.label}
                              </span>
                            </label>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                  {EXTRAS.filter((e) => e.key.startsWith(`${m.key}.`)).map((e) => (
                    <label key={e.key} className="mt-2 flex items-start gap-2 text-sm">
                      <input type="checkbox" name={`extra:${e.key}`} defaultChecked={perms.includes(e.key)} className="mt-1" />
                      <span>
                        <span className="font-medium">{e.label}</span>
                        <span className="block text-xs text-muted-foreground">{e.hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </Panel>
            ))}
          </>
        )}
        {/* Always in view, however long the list: changes only apply once saved. */}
        <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-3 rounded-t-xl border-t bg-background/95 px-4 py-3 shadow-[0_-4px_12px_rgba(0,0,0,0.06)] backdrop-blur">
          <SubmitButton>{isNew ? "Create role" : "Save role"}</SubmitButton>
          <span className="text-sm text-muted-foreground group-data-[dirty=true]/form:hidden">{isNew ? "Choose the access, then create the role." : "No unsaved changes."}</span>
          <span className="hidden text-sm font-medium text-amber-700 group-data-[dirty=true]/form:inline">Unsaved changes: save to apply them to everyone with this role.</span>
        </div>
      </ActionForm>

      {role && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <Panel title={`Users with this role (${role.users.length})`}>
            {role.users.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nobody yet. Assign it under Settings → Users.</p>
            ) : (
              <ul className="grid gap-1 text-sm">
                {role.users.map((u) => (
                  <li key={u.id}>
                    {u.name} <span className="text-xs text-muted-foreground">{u.email}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="More">
            <div className="flex flex-wrap items-center gap-2">
              {role.key !== "OWNER" && (
                <Button variant="outline" size="sm" asChild>
                  <Link href={`/settings/roles/new?from=${role.id}`}>Copy to a new role</Link>
                </Button>
              )}
              {role.key ? (
                <Pill>built-in, can&apos;t be deleted</Pill>
              ) : role.users.length > 0 ? (
                <span className="text-xs text-muted-foreground">Move its users to another role to delete it.</span>
              ) : (
                <ActionForm action={deleteRoleAction}>
                  <input type="hidden" name="id" value={role.id} />
                  <SubmitButton variant="destructive" size="sm">
                    Delete role
                  </SubmitButton>
                </ActionForm>
              )}
            </div>
          </Panel>
        </div>
      )}
    </>
  );
}
