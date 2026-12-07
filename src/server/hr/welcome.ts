import "server-only";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { escapeHtml, sendEmail, type EmailResult } from "@/server/email";

export interface WelcomeDetails {
  company: string;
  name: string;
  designation?: string | null;
  department?: string | null;
  manager?: string | null;
  joinDate?: Date | null;
  loginEmail: string;
  /** Temporary password; null when the employee signs in with an existing login. */
  password: string | null;
  url: string;
}

const fmtDay = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** The welcome email: a warm greeting, the role, login details and what to do first. */
export function welcomeEmail(d: WelcomeDetails) {
  const first = d.name.trim().split(/\s+/)[0] || d.name;
  const subject = `Welcome to ${d.company}, ${first}!`;
  const role = [d.designation, d.department && `${d.department} team`].filter(Boolean).join(", ");
  const facts: [string, string][] = [
    ...(d.designation ? [["Role", d.designation] as [string, string]] : []),
    ...(d.department ? [["Department", d.department] as [string, string]] : []),
    ...(d.manager ? [["Reporting to", d.manager] as [string, string]] : []),
    ...(d.joinDate ? [["Joining date", fmtDay(d.joinDate)] as [string, string]] : []),
  ];
  const steps = [
    d.password ? "Sign in with the details above and set a password only you know" : "Sign in with your existing password",
    "Check in when you start work and check out when you leave",
    "Apply for leave and see your leave balance",
    "Find your payslips every month",
  ];

  const text = [
    `Dear ${first},`,
    "",
    `Welcome to ${d.company}! We're delighted to have you on board${role ? ` as ${role}` : ""}. Everyone here is looking forward to working with you.`,
    "",
    ...(facts.length ? [...facts.map(([k, v]) => `${k}: ${v}`), ""] : []),
    "Your Veloft One login",
    `Sign in at: ${d.url}`,
    `Email: ${d.loginEmail}`,
    ...(d.password ? [`Temporary password: ${d.password}`, "You'll be asked to set your own password the first time you sign in."] : ["Password: use your existing password."]),
    "",
    "In Veloft One you can:",
    ...steps.map((s, i) => `${i + 1}. ${s}`),
    "",
    "Keep your password private: nobody from the company will ever ask you for it. If you have any questions, just reply to this email or talk to HR.",
    "",
    "Wishing you a wonderful start,",
    `Team ${d.company}`,
  ].join("\n");

  const e = escapeHtml;
  const row = ([k, v]: [string, string]) =>
    `<tr><td style="padding:6px 0;color:#6b7280;font-size:14px;width:130px">${e(k)}</td><td style="padding:6px 0;font-size:14px;font-weight:bold;color:#111827">${e(v)}</td></tr>`;
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#eef2f7;font-family:Arial,Helvetica,sans-serif;color:#1f2937">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden">
  <tr><td style="background:#1e2a4a;padding:22px 28px">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td style="width:36px;height:36px;background:#4f7cff;border-radius:8px;color:#ffffff;font-weight:bold;font-size:18px;text-align:center">V</td>
      <td style="padding-left:10px;color:#ffffff"><div style="font-size:16px;font-weight:bold">Veloft One</div><div style="font-size:12px;color:#c7d2fe">${e(d.company)}</div></td>
    </tr></table>
  </td></tr>
  <tr><td style="padding:30px 28px 8px">
    <div style="font-size:24px;font-weight:bold;color:#111827">Welcome aboard, ${e(first)}! 🎉</div>
    <p style="font-size:15px;line-height:1.6;color:#374151;margin:14px 0 0">
      We're delighted to have you join <b>${e(d.company)}</b>${role ? ` as <b>${e(role)}</b>` : ""}. Everyone here is looking forward to working with you, and we hope this is the start of a great journey together.
    </p>
  </td></tr>
  ${
    facts.length
      ? `<tr><td style="padding:18px 28px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb;padding:8px 0">${facts.map(row).join("")}</table></td></tr>`
      : ""
  }
  <tr><td style="padding:22px 28px 0">
    <div style="background:#f0f4ff;border:1px solid #dbe4ff;border-radius:12px;padding:18px 20px">
      <div style="font-size:13px;font-weight:bold;letter-spacing:.5px;text-transform:uppercase;color:#3b5bdb">Your login</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px">
        ${row(["Email", d.loginEmail])}
        ${d.password ? `<tr><td style="padding:6px 0;color:#6b7280;font-size:14px;width:130px">Temporary password</td><td style="padding:6px 0"><span style="font-family:Consolas,Menlo,monospace;font-size:16px;font-weight:bold;background:#ffffff;border:1px dashed #94a3b8;border-radius:6px;padding:4px 10px;color:#111827">${e(d.password)}</span></td></tr>` : row(["Password", "Your existing password"])}
      </table>
      <div style="margin-top:16px"><a href="${e(d.url)}" style="display:inline-block;background:#3b5bdb;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:11px 22px;border-radius:8px">Sign in to Veloft One</a></div>
      ${d.password ? `<div style="margin-top:10px;font-size:12px;color:#6b7280">You'll be asked to set your own password the first time you sign in.</div>` : ""}
    </div>
  </td></tr>
  <tr><td style="padding:22px 28px 0">
    <div style="font-size:15px;font-weight:bold;color:#111827">Getting started</div>
    <ol style="margin:8px 0 0;padding-left:20px;font-size:14px;line-height:1.8;color:#374151">${steps.map((s) => `<li>${e(s)}</li>`).join("")}</ol>
  </td></tr>
  <tr><td style="padding:22px 28px 28px">
    <p style="font-size:14px;line-height:1.6;color:#374151;margin:0">If you have any questions, just reply to this email or talk to HR. We're glad you're here!</p>
    <p style="font-size:14px;line-height:1.6;color:#374151;margin:14px 0 0">Wishing you a wonderful start,<br><b>Team ${e(d.company)}</b></p>
  </td></tr>
  <tr><td style="background:#f9fafb;padding:14px 28px;font-size:12px;color:#9ca3af;line-height:1.5">Keep your password private: nobody from ${e(d.company)} will ever ask you for it. This email was sent because you've joined ${e(d.company)}.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

/** Send the welcome email to an employee who has a login. Never throws; records when it was sent. */
export async function sendWelcome(employeeId: string, password: string | null): Promise<EmailResult> {
  const e = await db.employee.findUniqueOrThrow({
    where: { id: employeeId },
    include: { user: { select: { email: true } }, department: { select: { name: true } }, manager: { select: { name: true } } },
  });
  if (!e.user) return { sent: false, error: "This employee has no login" };
  const company = await db.companySettings.findUnique({ where: { id: "company" }, select: { name: true } });
  const mail = welcomeEmail({
    company: company?.name ?? "Veloft Private Limited",
    name: e.name,
    designation: e.designation,
    department: e.department?.name,
    manager: e.manager?.name,
    joinDate: e.joinDate,
    loginEmail: e.user.email,
    password,
    url: `${env().APP_URL.replace(/\/$/, "")}/login`,
  });
  // Send to the work email if there is one, else the login email.
  const r = await sendEmail({ to: e.email ?? e.user.email, ...mail });
  if (r.sent) await db.employee.update({ where: { id: employeeId }, data: { welcomeSentAt: new Date() } });
  return r;
}
