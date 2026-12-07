import { redirect } from "next/navigation";

/** Employees and payroll moved to the HRMS module. */
export default function EmployeesMoved() {
  redirect("/hr/employees");
}
