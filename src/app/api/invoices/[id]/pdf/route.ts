import { NextResponse } from "next/server";
import { db } from "@/server/db";
import { getStaffUser } from "@/server/auth/session";
import { canView } from "@/lib/permissions";
import { invoicePdf } from "@/server/accounting/invoice-pdf";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getStaffUser();
  if (!user) return NextResponse.json({ error: { message: "Sign in" } }, { status: 401 });
  const { id } = await ctx.params;
  const inv = await db.invoice.findUnique({ where: { id }, select: { kind: true } });
  if (!inv) return NextResponse.json({ error: { message: "Not found" } }, { status: 404 });
  if (!canView(user, inv.kind === "SALES" ? "acc.sales" : "acc.purchase")) return NextResponse.json({ error: { message: "Your access role does not include these invoices" } }, { status: 403 });
  const { bytes, filename } = await invoicePdf(id);
  return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `${new URL(req.url).searchParams.has("download") ? "attachment" : "inline"}; filename="${filename}"` } });
}
