import { NextResponse, type NextRequest } from "next/server";
import { dukaanKeyOk, shopInvoices } from "@/server/dukaan/shop-invoices";

/** Invoices issued to a Dukaan shop, for the shop owner's view in Dukaan Express. See server/dukaan/shop-invoices.ts. */
export async function GET(req: NextRequest) {
  if (!dukaanKeyOk(req.headers.get("authorization"))) return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Invalid API key" } }, { status: 401 });
  const shopId = req.nextUrl.searchParams.get("shopId")?.trim();
  if (!shopId) return NextResponse.json({ error: { code: "BAD_REQUEST", message: "shopId is required" } }, { status: 400 });
  const items = await shopInvoices(shopId, req.nextUrl.searchParams.get("ownerId")?.trim() || null);
  return NextResponse.json({ data: { items } }, { headers: { "Cache-Control": "no-store" } });
}
