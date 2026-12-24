import { NextResponse, type NextRequest } from "next/server";
import { dukaanKeyOk } from "@/server/dukaan/shop-invoices";
import { shopReceipts } from "@/server/dukaan/shop-receipts";

/** Money received from a Dukaan shop, for referral commission on custom deals. See server/dukaan/shop-receipts.ts. */
export async function GET(req: NextRequest) {
  if (!dukaanKeyOk(req.headers.get("authorization"))) return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Invalid API key" } }, { status: 401 });
  const shopId = req.nextUrl.searchParams.get("shopId")?.trim();
  if (!shopId) return NextResponse.json({ error: { code: "BAD_REQUEST", message: "shopId is required" } }, { status: 400 });
  return NextResponse.json({ data: await shopReceipts(shopId, req.nextUrl.searchParams.get("ownerId")?.trim() || null) }, { headers: { "Cache-Control": "no-store" } });
}
