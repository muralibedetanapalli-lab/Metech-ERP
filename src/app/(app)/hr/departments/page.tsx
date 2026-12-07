import Link from "next/link";
import { db } from "@/server/db";
import { requireArea } from "@/server/auth/session";
import { can } from "@/lib/permissions";
import { Empty, Money, PageHeader, Panel, Pill } from "@/components/page";
import { ActionForm, Field, SelectField, SubmitButton } from "@/components/forms";
import { deleteDepartmentAction, saveDepartmentAction } from "../actions";

export const metadata = { title: "Departments" };

export default async function DepartmentsPage() {
  const user = await requireArea("hr.departments");
  const [departments, employees] = await Promise.all([
    db.department.findMany({
      include: { head: { select: { id: true, name: true } }, employees: { where: { active: true }, select: { id: true, name: true, designation: true, monthlyCtc: true }, orderBy: { name: "asc" } } },
      orderBy: [{ active: "desc" }, { name: "asc" }],
    }),
    db.employee.findMany({ where: { active: true }, select: { id: true, name: true, code: true, departmentId: true }, orderBy: { name: "asc" } }),
  ]);
  const unassigned = employees.filter((e) => !e.departmentId);
  const writable = can(user, "hr.departments.edit");
  const heads = employees.map((e) => ({ value: e.id, label: `${e.name} (${e.code})` }));
  return (
    <>
      <PageHeader title="Departments" description="Teams, their heads and who is in each. Move people between departments from their employee page." />
      {departments.length === 0 ? (
        <Empty>No departments yet.</Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {departments.map((d) => (
            <Panel
              key={d.id}
              title={
                <span className="flex items-center gap-2">
                  {d.name}
                  {d.code && <span className="text-xs font-normal text-muted-foreground">{d.code}</span>}
                  {!d.active && <Pill tone="red">inactive</Pill>}
                </span>
              }
            >
              <div className="grid gap-3 text-sm">
                {d.description && <p className="text-muted-foreground">{d.description}</p>}
                <div className="flex justify-between">
                  <span>
                    Head:{" "}
                    {d.head ? (
                      <Link href={`/hr/employees/${d.head.id}`} className="text-primary hover:underline">
                        {d.head.name}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </span>
                  <span className="text-muted-foreground">
                    {d.employees.length} people · <Money value={d.employees.reduce((s, e) => s + e.monthlyCtc, 0)} />
                    /mo
                  </span>
                </div>
                {d.employees.length > 0 && (
                  <ul className="grid gap-0.5">
                    {d.employees.map((e) => (
                      <li key={e.id}>
                        <Link href={`/hr/employees/${e.id}`} className="hover:underline">
                          {e.name}
                        </Link>
                        {e.designation && <span className="text-xs text-muted-foreground"> · {e.designation}</span>}
                      </li>
                    ))}
                  </ul>
                )}
                {writable && (
                  <details className="border-t pt-2">
                    <summary className="cursor-pointer text-xs text-primary">Edit</summary>
                    <ActionForm key={`${d.name}|${d.headId}|${d.active}`} action={saveDepartmentAction} resetOnSuccess={false} className="mt-2 grid gap-2">
                      <input type="hidden" name="id" value={d.id} />
                      <Field label="Name" name="name" required defaultValue={d.name} />
                      <Field label="Code" name="code" defaultValue={d.code ?? ""} />
                      <SelectField label="Head" name="headId" defaultValue={d.headId ?? ""} placeholder="—" options={heads} />
                      <Field label="Description" name="description" defaultValue={d.description ?? ""} />
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" name="active" defaultChecked={d.active} /> Active
                      </label>
                      <div>
                        <SubmitButton size="sm">Save</SubmitButton>
                      </div>
                    </ActionForm>
                    {d.employees.length === 0 && (
                      <ActionForm action={deleteDepartmentAction} className="mt-2">
                        <input type="hidden" name="id" value={d.id} />
                        <SubmitButton size="sm" variant="destructive">
                          Delete
                        </SubmitButton>
                      </ActionForm>
                    )}
                  </details>
                )}
              </div>
            </Panel>
          ))}
        </div>
      )}
      {unassigned.length > 0 && (
        <p className="mt-4 text-sm text-muted-foreground">
          Not in a department:{" "}
          {unassigned.map((e, i) => (
            <span key={e.id}>
              {i > 0 && ", "}
              <Link href={`/hr/employees/${e.id}`} className="text-primary hover:underline">
                {e.name}
              </Link>
            </span>
          ))}
        </p>
      )}
      {writable && (
        <Panel title="New department" className="mt-6">
          <ActionForm action={saveDepartmentAction} className="grid gap-3 md:grid-cols-4">
            <Field label="Name" name="name" required placeholder="Engineering" />
            <Field label="Code" name="code" placeholder="ENG" />
            <SelectField label="Head" name="headId" placeholder="—" options={heads} />
            <Field label="Description" name="description" />
            <div>
              <SubmitButton>Add department</SubmitButton>
            </div>
          </ActionForm>
        </Panel>
      )}
    </>
  );
}
