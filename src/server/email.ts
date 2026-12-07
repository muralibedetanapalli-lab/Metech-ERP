import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { env } from "@/server/env";

/**
 * Outgoing email over SMTP (Gmail app password, Brevo, Zoho, SES SMTP…). With no SMTP configured it runs in
 * mock mode: the message is logged on the server (without its body) instead of sent.
 */
let transporter: Transporter | null = null;
function transport() {
  if (transporter) return transporter;
  const e = env();
  transporter = nodemailer.createTransport({
    host: e.SMTP_HOST,
    port: e.SMTP_PORT,
    secure: e.SMTP_PORT === 465,
    auth: { user: e.SMTP_USER, pass: e.SMTP_PASS },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return transporter;
}

export const emailConfigured = () => {
  const e = env();
  return Boolean(e.SMTP_HOST && e.SMTP_USER && e.SMTP_PASS);
};

export type EmailResult = { sent: true; mock: boolean } | { sent: false; error: string };

/** Send an email. Never throws: the result says whether it went out. */
export async function sendEmail(msg: { to: string; subject: string; text: string; html?: string }): Promise<EmailResult> {
  if (!emailConfigured()) {
    console.info(`[email:mock] to=${msg.to} subject="${msg.subject}"`);
    return { sent: true, mock: true };
  }
  const e = env();
  try {
    await transport().sendMail({ from: e.EMAIL_FROM ?? e.SMTP_USER, ...msg });
    return { sent: true, mock: false };
  } catch (err) {
    console.error("[email] send failed", err instanceof Error ? err.message : err);
    return { sent: false, error: "The email server didn't accept the message" };
  }
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
