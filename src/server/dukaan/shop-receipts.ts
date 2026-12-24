import "server-only";
import { db } from "@/server/db";
import { PLAN_SKUS } from "./plans";

/**
 * Money received from a Dukaan shop, for Dukaan's Refer & Earn commission on custom deals (a % of what was collected).
 *
 *   GET /api/integrations/dukaan/shop-receipts?shopId=<shop id>&ownerId=<shop owner id>
 *
 * One item per receipt and invoice, so each instalment is its own item with a stable id. `net` is what counts:
 * before GST, without yearly Dukaan plans (they earn a fixed reward instead), and less any refund given by credit
 * note, taken from the latest receipts first. Receipts voided here are listed by id, so Dukaan can undo them.
 */
export interface ShopReceipt {
  id: string; // <payment id>:<invoice id>
  paymentId: string;
  number: string; // receipt number
  date: string; // YYYY-MM-DD
  invoiceNumber: string;
  description: string;
  amount: number; // received against this invoice, with GST
  net: number;
}

export async function shopReceipts(shopId: string, ownerId: string | null): Promise<{ items: ShopReceipt[]; voidedPaymentIds: string[] }> {
  const parties = await db.party.findMany({
    where: { extSource: "DUKAAN", OR: [{ extType: "SHOP", extId: shopId }, ...(ownerId ? [{ extType: "SHOP_OWNER", extId: ownerId }] : [])] },
    select: { id: true },
  });
  const partyId = { in: parties.map((p) => p.id) };
  if (!parties.length) return { items: [], voidedPaymentIds: [] };
  const [invoices, voided] = await Promise.all([
    db.invoice.findMany({
      where: { kind: "SALES", partyId, docType: { not: "CREDIT_NOTE" }, status: { not: "VOID" }, total: { gt: 0 }, allocations: { some: { payment: { voided: false } } } },
      include: {
        lines: { orderBy: { sortOrder: "asc" }, select: { description: true, taxable: true, item: { select: { sku: true } } } },
        allocations: { where: { payment: { voided: false, kind: "RECEIPT" } }, include: { payment: { select: { id: true, number: true, date: true, createdAt: true } } } },
        adjustments: { where: { docType: "CREDIT_NOTE", status: { not: "VOID" } }, select: { total: true, amountPaid: true } },
      },
    }),
    db.payment.findMany({ where: { partyId, kind: "RECEIPT", voided: true }, select: { id: true } }),
  ]);
  const items: ShopReceipt[] = [];
  for (const i of invoices) {
    const custom = i.lines.filter((l) => !l.item?.sku || !PLAN_SKUS.includes(l.item.sku));
    const taxable = custom.reduce((s, l) => s + l.taxable, 0);
    if (taxable <= 0) continue;
    // A credit note first reduces what is still due; only the rest gives back money already received.
    let refund = i.adjustments.reduce((s, c) => s + Math.max(0, c.total - c.amountPaid), 0);
    const latestFirst = [...i.allocations].sort((a, b) => b.payment.date.getTime() - a.payment.date.getTime() || b.payment.createdAt.getTime() - a.payment.createdAt.getTime());
    for (const a of latestFirst) {
      const back = Math.min(refund, a.amount);
      refund -= back;
      items.push({
        id: `${a.paymentId}:${i.id}`,
        paymentId: a.paymentId,
        number: a.payment.number,
        date: a.payment.date.toISOString().slice(0, 10),
        invoiceNumber: i.number,
        description: custom.map((l) => l.description).join(", ").slice(0, 200),
        amount: a.amount,
        net: Math.round(((a.amount - back) * taxable) / i.total),
      });
    }
  }
  items.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
  return { items, voidedPaymentIds: voided.map((p) => p.id) };
}
