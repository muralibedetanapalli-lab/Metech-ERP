import { NextResponse, type NextRequest } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "@/server/env";
import { dukaanConfigured, runDukaanSync } from "@/server/dukaan/sync";

export const runtime = "nodejs";
export const maxDuration = 120;

const digest = (s: string) => createHash("sha256").update(s).digest();

/**
 * Dukaan asks for a sync now (a new organization signed up, a plan was paid) instead of waiting for the 6-hourly job.
 * POST with "Authorization: Bearer <DUKAAN_API_KEY>" (the same shared key the ERP uses to read Dukaan's feeds).
 * If a sync is already running, waits for it and runs once more, so the change that triggered this call is picked up.
 */
export async function POST(req: NextRequest) {
  const key = env().DUKAAN_API_KEY;
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!key || !dukaanConfigured() || !timingSafeEqual(digest(token), digest(key))) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Invalid token" } }, { status: 401 });
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const r = await runDukaanSync("PUSH");
      return NextResponse.json({ data: { ok: r.ok, parties: r.parties, events: r.events, posted: r.posted, error: r.error ?? null } }, { status: r.ok ? 200 : 502 });
    } catch (e) {
      if (!(e instanceof Error) || !/already running/i.test(e.message)) throw e;
      await new Promise((res) => setTimeout(res, 5_000));
    }
  }
  return NextResponse.json({ data: { ok: false, queued: true, message: "A sync is still running; the next scheduled sync will pick this up" } }, { status: 202 });
}
