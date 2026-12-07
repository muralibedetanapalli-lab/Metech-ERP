import { EMPLOYMENT_TYPES } from "@/lib/hr";
import { Field, SelectField, TextareaField } from "@/components/forms";

type Opt = { id: string; name: string; code?: string | null };

export type EmployeeDefaults = Partial<{
  code: string;
  name: string;
  email: string | null;
  phone: string | null;
  designation: string | null;
  departmentId: string | null;
  managerId: string | null;
  employmentType: string;
  joinDate: string;
  exitDate: string;
  dateOfBirth: string;
  gender: string | null;
  address: string | null;
  emergencyContact: string | null;
  pan: string | null;
  bankAccount: string | null;
  bankIfsc: string | null;
  basic: number;
  hra: number;
  otherAllow: number;
  pfApplicable: boolean;
  active: boolean;
}>;

const rupees = (p?: number) => (p ? String(p / 100) : "");

/** Fields shared by "add employee" and the employee's details form. */
export function EmployeeFields({ d = {}, departments, managers, edit = false, salaries = true }: { d?: EmployeeDefaults; departments: Opt[]; managers: Opt[]; edit?: boolean; salaries?: boolean }) {
  return (
    <>
      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground md:col-span-4">Job</div>
      <Field label="Employee code" name="code" required defaultValue={d.code} placeholder="EMP001" />
      <Field label="Full name" name="name" required defaultValue={d.name} />
      <Field label="Designation" name="designation" defaultValue={d.designation ?? ""} placeholder="Software engineer" />
      <SelectField label="Department" name="departmentId" defaultValue={d.departmentId ?? ""} placeholder="—" options={departments.map((x) => ({ value: x.id, label: x.name }))} />
      <SelectField label="Reports to" name="managerId" defaultValue={d.managerId ?? ""} placeholder="—" options={managers.map((x) => ({ value: x.id, label: `${x.name}${x.code ? ` (${x.code})` : ""}` }))} />
      <SelectField label="Employment type" name="employmentType" defaultValue={d.employmentType ?? "FULL_TIME"} options={Object.entries(EMPLOYMENT_TYPES).map(([value, label]) => ({ value, label }))} />
      <Field label="Joining date" name="joinDate" type="date" required defaultValue={d.joinDate} />
      <Field label="Exit date" name="exitDate" type="date" defaultValue={d.exitDate ?? ""} />

      <div className="mt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground md:col-span-4">Personal</div>
      <Field label="Work email" name="email" type="email" defaultValue={d.email ?? ""} />
      <Field label="Phone" name="phone" defaultValue={d.phone ?? ""} />
      <Field label="Date of birth" name="dateOfBirth" type="date" defaultValue={d.dateOfBirth ?? ""} />
      <SelectField label="Gender" name="gender" defaultValue={d.gender ?? ""} placeholder="—" options={["Female", "Male", "Other"].map((g) => ({ value: g, label: g }))} />
      <TextareaField label="Address" name="address" defaultValue={d.address ?? ""} className="md:col-span-2" rows={2} />
      <Field label="Emergency contact" name="emergencyContact" defaultValue={d.emergencyContact ?? ""} placeholder="Name, relation, phone" className="md:col-span-2" />

      {salaries && (
        <>
      <div className="mt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground md:col-span-4">Salary & bank (private)</div>
      <Field label="Basic / month (₹)" name="basic" inputMode="decimal" required defaultValue={rupees(d.basic)} />
      <Field label="HRA / month (₹)" name="hra" inputMode="decimal" defaultValue={rupees(d.hra)} />
      <Field label="Other allowances (₹)" name="otherAllow" inputMode="decimal" defaultValue={rupees(d.otherAllow)} />
      <label className="flex items-center gap-2 self-end pb-2 text-sm">
        <input type="checkbox" name="pfApplicable" defaultChecked={d.pfApplicable ?? true} /> PF applicable
      </label>
      <Field label="PAN" name="pan" defaultValue={d.pan ?? ""} />
      <Field label="Bank account no." name="bankAccount" defaultValue={d.bankAccount ?? ""} />
      <Field label="IFSC" name="bankIfsc" defaultValue={d.bankIfsc ?? ""} />
        </>
      )}
      {edit && (
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" name="active" defaultChecked={d.active ?? true} /> Active
        </label>
      )}
    </>
  );
}
