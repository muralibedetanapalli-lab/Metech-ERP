import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { createEmployee, giveLogin } from "@/server/hr/employees";
import { sendWelcome, welcomeEmail } from "@/server/hr/welcome";
import { temporaryPassword, passwordPolicy } from "@/server/auth/password";
import { resetDb } from "./helpers";

describe("welcome email", () => {
  beforeEach(resetDb);

  it("greets the employee with their role and login details", () => {
    const m = welcomeEmail({
      company: "Veloft Private Limited",
      name: "Priya <b>Sharma</b>",
      designation: "Software Engineer",
      department: "Engineering",
      manager: "Asha Rao",
      joinDate: new Date("2026-12-14T00:00:00Z"),
      loginEmail: "priya@veloft.in",
      password: "Abc123xyz!42",
      url: "https://one.veloft.in/login",
    });
    expect(m.subject).toBe("Welcome to Veloft Private Limited, Priya!");
    for (const s of ["Software Engineer", "Engineering", "Asha Rao", "14 December 2026", "priya@veloft.in", "Abc123xyz!42", "https://one.veloft.in/login"]) {
      expect(m.text).toContain(s);
      expect(m.html).toContain(s);
    }
    expect(m.html).not.toContain("<b>Sharma</b>"); // escaped
    expect(m.text).toContain("set your own password");

    const linked = welcomeEmail({ company: "Veloft", name: "Ravi", loginEmail: "r@v.in", password: null, url: "https://x/login" });
    expect(linked.text).toContain("use your existing password");
    expect(linked.html).not.toContain("Temporary password");
  });

  it("creates logins that must change their password and records the welcome email", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const e = await createEmployee({ code: "E1", name: "Priya Sharma", email: "priya@veloft.in", joinDate: "2026-12-14", basic: 1 });
    const pw = temporaryPassword();
    expect(passwordPolicy.test(pw)).toBe(true);
    const r = await giveLogin(e.id, "priya@veloft.in", pw);
    expect(r.user.mustChangePassword).toBe(true);
    const sent = await sendWelcome(e.id, pw);
    expect(sent).toEqual({ sent: true, mock: true }); // no SMTP in tests: logged, not sent
    expect(info).toHaveBeenCalledWith(expect.stringContaining("to=priya@veloft.in"));
    expect(info.mock.calls.flat().join(" ")).not.toContain(pw); // the password is never logged
    expect((await db.employee.findUniqueOrThrow({ where: { id: e.id } })).welcomeSentAt).toBeInstanceOf(Date);
    info.mockRestore();
  });
});
