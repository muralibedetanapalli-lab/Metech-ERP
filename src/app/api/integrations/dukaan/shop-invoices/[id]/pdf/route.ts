import { NextResponse, type NextRequest } from "next/server";
import { dukaanKeyOk, invoiceBelongsToShop } from "@/server/dukaan/shop-invoices";
import { invoicePdf } from "@/server/accounting/invoice-pdf";

/** PDF of an invoice issued to a Dukaan shop; Dukaan Express passes it on to the shop owner. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!dukaanKeyOk(req.headers.get("authorization"))) return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Invalid API key" } }, { status: 401 });
  const { id } = await ctx.params;
  const shopId = req.nextUrl.searchParams.get("shopId")?.trim();
  if (!shopId || !(await invoiceBelongsToShop(id, shopId, req.nextUrl.searchParams.get("ownerId")?.trim() || null))) {
    return NextResponse.json({ error: { code: "NOT_FOUND", message: "Invoice not found" } }, { status: 404 });
  }
  const { bytes, filename } = await invoicePdf(id);
  return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store" } });
}
