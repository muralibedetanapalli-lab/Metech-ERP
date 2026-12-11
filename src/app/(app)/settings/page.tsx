import { db } from "@/server/db";
import { requireUser } from "@/server/auth/session";
import Link from "next/link";
import { can, summarise } from "@/lib/permissions";
import { listAccessRoles, sortRoles } from "@/server/auth/access-roles";
import { Button } from "@/components/ui/button";
import { GST_STATES } from "@/lib/gst";
import { PageHeader, Panel, Pill, T, fmtDate, td } from "@/components/page";
import { ActionForm, Field, NativeSelect, SelectField, SubmitButton } from "@/components/forms";
import { Input } from "@/components/ui/input";
import { Trash2 } from "lucide-react";
import { changeOwnPassword, createUser, deleteUserAction, saveCompany, updateUser } from "./actions";

export const metadata = { title: "Settings & users" };

export default async function SettingsPage() {
  const user = await requireUser();
  const admin = can(user, "sys.settings.edit");
  const [company, users, roleRows] = await Promise.all([
    db.companySettings.upsert({ where: { id: "company" }, create: {}, update: {} }),
    admin ? db.user.findMany({ orderBy: { createdAt: "asc" }, include: { employee: { select: { id: true, designation: true } } } }) : [],
    admin ? listAccessRoles() : [],
  ]);
  const roles = sortRoles(roleRows);
  // Only an owner can hand out the Owner role.
  const roleOptions = roles.filter((r) => r.key !== "OWNER" || user.role === "OWNER").map((r) => ({ value: r.id, label: r.name }));
  return (
    <>
      <PageHeader title="Settings & users" />
      <div className="grid gap-6">
        {admin && (
          <Panel title="Company profile (printed on invoices)">
            <ActionForm action={saveCompany} resetOnSuccess={false} className="grid gap-3 md:grid-cols-3">
              <Field label="Name" name="name" defaultValue={company.name} required />
              <Field label="Legal name" name="legalName" defaultValue={company.legalName ?? ""} />
              <Field label="GSTIN" name="gstin" defaultValue={company.gstin ?? ""} />
              <Field label="PAN" name="pan" defaultValue={company.pan ?? ""} />
              <SelectField label="State (GST)" name="stateCode" defaultValue={company.stateCode} options={Object.entries(GST_STATES).sort(([a], [b]) => a.localeCompare(b)).map(([v, l]) => ({ value: v, label: `${v} · ${l}` }))} />
              <Field label="Invoice number prefix" name="invoicePrefix" defaultValue={company.invoicePrefix} />
              <Field label="Non-GST bill prefix" name="billOfSupplyPrefix" defaultValue={company.billOfSupplyPrefix} hint="Bill of Supply series" />
              <Field label="Address" name="address" defaultValue={company.address ?? ""} className="md:col-span-3" />
              <Field label="Email" name="email" defaultValue={company.email ?? ""} />
              <Field label="Phone" name="phone" defaultValue={company.phone ?? ""} />
              <div className="self-end">
                <SubmitButton>Save</SubmitButton>
              </div>
            </ActionForm>
          </Panel>
        )}
        {admin && (
          <Panel title="Users">
            <p className="mb-3 text-sm text-muted-foreground">
              Each user has one access role, which decides the screens they see and what they can change. Changing a user&apos;s role, deactivating them or resetting their password signs them out everywhere.
            </p>
            <T head={["User", "Access role", "Active", "Reset password", "Last login", ""]}>
              {users.map((u) => (
                <tr key={u.id}>
                  <td className={td}>
                    <div className="font-medium">
                      {u.employee ? (
                        <Link href={`/hr/employees/${u.employee.id}`} className="hover:underline">
                          {u.name}
                        </Link>
                      ) : (
                        u.name
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {u.email}
                      {u.employee?.designation && ` · ${u.employee.designation}`}
                    </div>
                  </td>
                  <td className={td} colSpan={4}>
                    <ActionForm action={updateUser} resetOnSuccess={false} className="grid grid-cols-[200px_60px_1fr_120px_auto] items-center gap-2">
                      <input type="hidden" name="id" value={u.id} />
                      <NativeSelect name="accessRoleId" defaultValue={u.accessRoleId ?? ""}>
                        {!u.accessRoleId && <option value="">—</option>}
                        {(u.role === "OWNER" && user.role !== "OWNER" ? roles.filter((r) => r.key === "OWNER").map((r) => ({ value: r.id, label: r.name })) : roleOptions).map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </NativeSelect>
                      <input type="checkbox" name="active" defaultChecked={u.active} aria-label="Active" />
                      <Input name="password" type="password" placeholder="New password (optional)" autoComplete="new-password" />
                      <span className="text-xs text-muted-foreground">{u.lastLoginAt ? fmtDate(u.lastLoginAt) : "never"}</span>
                      <SubmitButton size="sm" variant="outline" className="group-data-[dirty=true]/form:border-primary group-data-[dirty=true]/form:bg-primary group-data-[dirty=true]/form:text-primary-foreground">
                        <span className="group-data-[dirty=true]/form:hidden">Update</span>
                        <span className="hidden group-data-[dirty=true]/form:inline">Save change</span>
                      </SubmitButton>
                    </ActionForm>
                  </td>
                  <td className={td}>
                    {u.id === user.id ? (
                      <Pill>you</Pill>
                    ) : (
                      (u.role !== "OWNER" || user.role === "OWNER") && (
                        <ActionForm
                          action={deleteUserAction}
                          confirm={`Delete ${u.name} (${u.email})?\n\nThey can no longer sign in. Their entries, deals and tasks stay but won't show who made them${u.employee ? "; their employee record stays, without a login" : ""}. This can't be undone. To keep the history, untick Active instead.`}
                        >
                          <input type="hidden" name="id" value={u.id} />
                          <button type="submit" title={`Delete ${u.name}`} aria-label={`Delete ${u.name}`} className="rounded-md p-2 text-muted-foreground hover:bg-red-50 hover:text-red-600">
                            <Trash2 className="size-4" />
                          </button>
                        </ActionForm>
                      )
                    )}
                  </td>
                </tr>
              ))}
            </T>
            <ActionForm action={createUser} className="mt-4 grid gap-3 border-t pt-4 md:grid-cols-5">
              <Field label="Name" name="name" required />
              <Field label="Email" name="email" type="email" required />
              <SelectField label="Access role" name="accessRoleId" defaultValue={roles.find((r) => r.key === "VIEWER")?.id} options={roleOptions} />
              <Field label="Password" name="password" type="password" required autoComplete="new-password" />
              <div className="self-end">
                <SubmitButton>Add user</SubmitButton>
              </div>
            </ActionForm>
            <p className="mt-2 text-xs text-muted-foreground">Employees get their logins from HRMS → Employees; their role defaults to the one set for their designation below.</p>
          </Panel>
        )}
        {admin && (
          <Panel
            title="Access roles"
            actions={
              <Button size="sm" asChild>
                <Link href="/settings/roles/new">New role</Link>
              </Button>
            }
          >
            <p className="mb-3 text-sm text-muted-foreground">
              A role grants each screen <b>no access</b>, <b>view</b> or <b>edit</b>, e.g. a Head of Sales gets all of CRM, a Head of Accounts all of Accounting. Change a role and everyone with it gets the new access straight away.
            </p>
            <T head={["Role", "Access", "Designations", <span key="u" className="block text-right">Users</span>]}>
              {roles.map((r) => (
                <tr key={r.id}>
                  <td className={td}>
                    <Link href={`/settings/roles/${r.id}`} className="font-medium text-primary hover:underline">
                      {r.name}
                    </Link>
                    {r.key && <span className="ml-2 text-xs text-muted-foreground">built-in</span>}
                    {r.description && <div className="text-xs text-muted-foreground">{r.description}</div>}
                  </td>
                  <td className={`${td} text-xs`}>{summarise(r.permissions)}</td>
                  <td className={`${td} text-xs text-muted-foreground`}>{r.designations.join(", ") || "—"}</td>
                  <td className={`${td} text-right`}>{r._count.users}</td>
                </tr>
              ))}
            </T>
          </Panel>
        )}
        <Panel title="Change your password">
          <ActionForm action={changeOwnPassword} className="grid max-w-xl gap-3 md:grid-cols-3">
            <Field label="Current" name="current" type="password" required autoComplete="current-password" />
            <Field label="New" name="next" type="password" required autoComplete="new-password" />
            <div className="self-end">
              <SubmitButton>Change</SubmitButton>
            </div>
          </ActionForm>
        </Panel>
      </div>
    </>
  );
}
