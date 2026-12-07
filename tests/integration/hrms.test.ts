import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { checkIn, checkOut, markAttendance, monthRegister } from "@/server/hr/attendance";
import { applyLeave, cancelLeave, decideLeave, leaveBalances } from "@/server/hr/leave";
import { createEmployee, giveLogin, removeLogin, updateEmployee } from "@/server/hr/employees";
import { runPayroll } from "@/server/erp/payroll";
import { can } from "@/lib/permissions";
import { resetDb } from "./helpers";

async function setup() {
  const dept = await db.department.create({ data: { name: "Engineering", code: "ENG" } });
  const lead = await createEmployee({ code: "e1", name: "Asha Rao", departmentId: dept.id, joinDate: "2025-01-01", basic: 30_000_00, hra: 12_000_00, otherAllow: 0, pfApplicable: true });
  const dev = await createEmployee({ code: "E2", name: "Ravi Kumar", departmentId: dept.id, managerId: lead.id, joinDate: "2026-11-16", basic: 20_000_00, hra: 0, pfApplicable: false });
  const cl = await db.leaveType.create({ data: { code: "CL", name: "Casual leave", daysPerYear: 2, paid: true } });
  const lop = await db.leaveType.create({ data: { code: "LOP", name: "Loss of pay", daysPerYear: null, paid: false } });
  return { dept, lead, dev, cl, lop };
}

describe("HRMS (integration)", () => {
  beforeEach(resetDb);

  it("manages employees, departments, reporting lines and logins", async () => {
    const { lead, dev } = await setup();
    expect(lead.code).toBe("E1");
    expect(lead.monthlyCtc).toBe(42_000_00);
    await expect(updateEmployee(lead.id, { code: "E1", name: "Asha Rao", joinDate: "2025-01-01", basic: 30_000_00, managerId: dev.id })).rejects.toThrow(/reports/);

    await expect(giveLogin(dev.id, "ravi@veloft.in", "short")).rejects.toThrow();
    const r = await giveLogin(dev.id, "Ravi@Veloft.in", "Ravi@12345");
    expect(r).toMatchObject({ linked: false, user: { role: "EMPLOYEE", email: "ravi@veloft.in" } });
    expect((await db.employee.findUniqueOrThrow({ where: { id: dev.id } })).userId).toBe(r.user.id);
    await removeLogin(dev.id);
    expect(await db.user.findUniqueOrThrow({ where: { id: r.user.id } })).toMatchObject({ active: false });

    // An existing staff login is linked, keeping its role.
    const staff = await db.user.create({ data: { name: "Asha", email: "asha@veloft.in", role: "ACCOUNTANT", passwordHash: "x" } });
    expect(await giveLogin(lead.id, "asha@veloft.in", null)).toMatchObject({ linked: true });
    expect((await db.user.findUniqueOrThrow({ where: { id: staff.id } })).role).toBe("ACCOUNTANT");

    expect(can("HR", "hr.write")).toBe(true);
    expect(can("ACCOUNTANT", "hr.read")).toBe(true);
    expect(can("SALES", "hr.read")).toBe(false);
    expect(can("EMPLOYEE", "hr.read")).toBe(false);
  });

  it("checks employees in and out, and lets HR correct a day", async () => {
    const { dev } = await setup();
    await checkIn(dev.id, new Date("2026-11-09T09:50:00+05:30"));
    await expect(checkIn(dev.id, new Date("2026-11-09T10:00:00+05:30"))).rejects.toThrow(/already/);
    const half = await checkOut(dev.id, new Date("2026-11-09T14:00:00+05:30"));
    expect(half.status).toBe("HALF_DAY");
    await checkIn(dev.id, new Date("2026-11-10T09:20:00+05:30"));
    const full = await checkOut(dev.id, new Date("2026-11-10T18:00:00+05:30"));
    expect(full.status).toBe("PRESENT");
    await expect(checkOut(dev.id, new Date("2026-11-11T18:00:00+05:30"))).rejects.toThrow(/Check in first/);

    const fixed = await markAttendance({ employeeId: dev.id, date: "2026-11-09", status: "PRESENT", checkIn: "09:30", checkOut: "18:30", note: "Client visit" });
    expect(fixed).toMatchObject({ status: "PRESENT", source: "HR", note: "Client visit" });
    await expect(markAttendance({ employeeId: dev.id, date: "2099-01-01", status: "PRESENT" })).rejects.toThrow(/future/);
    await markAttendance({ employeeId: dev.id, date: "2026-11-10", status: "CLEAR" });
    expect(await db.attendance.count({ where: { employeeId: dev.id } })).toBe(1);
  });

  it("applies, approves and cancels leave against the yearly allowance", async () => {
    const { dev, cl } = await setup();
    await db.holiday.create({ data: { date: new Date("2026-12-25T00:00:00Z"), name: "Christmas" } });
    await expect(applyLeave(dev.id, { leaveTypeId: cl.id, fromDate: "2026-12-27", reason: "Trip" })).rejects.toThrow(/weekly offs or holidays/);
    const a = await applyLeave(dev.id, { leaveTypeId: cl.id, fromDate: "2026-12-24", toDate: "2026-12-26", reason: "Family function" });
    expect(a.halfDays).toBe(4); // 24 and 26 (25 is a holiday)
    await expect(applyLeave(dev.id, { leaveTypeId: cl.id, fromDate: "2026-12-26", halfDay: true, reason: "Again" })).rejects.toThrow(/already have leave/);
    await expect(applyLeave(dev.id, { leaveTypeId: cl.id, fromDate: "2026-12-29", halfDay: true, reason: "More" })).rejects.toThrow(/Only 0 days/);
    expect((await leaveBalances(dev.id, 2026)).find((b) => b.leaveType.code === "CL")).toMatchObject({ allowance: 4, pending: 4, available: 0 });

    await expect(decideLeave(a.id, false, null)).rejects.toThrow(/reason/);
    await decideLeave(a.id, true, null);
    await expect(decideLeave(a.id, true, null)).rejects.toThrow(/already/);
    expect((await leaveBalances(dev.id, 2026)).find((b) => b.leaveType.code === "CL")).toMatchObject({ taken: 4, pending: 0 });
    await expect(cancelLeave(a.id, { employeeId: dev.id }, "2026-12-24")).rejects.toThrow(/started/);
    await cancelLeave(a.id, { employeeId: dev.id }, "2026-12-20");
    expect((await db.leaveRequest.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("CANCELLED");
  });

  it("charges loss of pay in payroll from attendance and unpaid leave", async () => {
    const { lead, dev, lop } = await setup();
    // Asha: one unpaid day (Mon 2 Nov) and one absence (Tue 3 Nov): 4 half days of 30 days.
    const l = await applyLeave(lead.id, { leaveTypeId: lop.id, fromDate: "2026-11-02", reason: "Personal" });
    await decideLeave(l.id, true, "ok");
    await markAttendance({ employeeId: lead.id, date: "2026-11-03", status: "ABSENT" });
    // Ravi joined on 16 Nov: 15 of 30 days unpaid.
    const reg = await monthRegister("2026-11");
    expect(reg.rows.find((r) => r.employee.id === lead.id)?.summary.lopHalfDays).toBe(4);
    expect(reg.rows.find((r) => r.employee.id === dev.id)?.summary.lopHalfDays).toBe(30);

    const run = await runPayroll("2026-11");
    expect(run.count).toBe(2);
    const asha = await db.payslip.findFirstOrThrow({ where: { employeeId: lead.id } });
    expect(asha).toMatchObject({ lopHalfDays: 4, monthDays: 30, gross: 39_200_00 }); // 42,000 × 28/30
    expect(asha.pfEmployee).toBe(1_800_00); // 12% of 15,000 ceiling (paid basic 28,000)
    const ravi = await db.payslip.findFirstOrThrow({ where: { employeeId: dev.id } });
    expect(ravi).toMatchObject({ lopHalfDays: 30, gross: 10_000_00, pfEmployee: 0 });
  });
});
