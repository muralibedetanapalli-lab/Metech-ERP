import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { docLabel, type DocType } from "@/lib/doc-types";
import { linePeriods } from "@/server/erp/subscriptions";

/**
 * Sales documents Veloft issued to a Dukaan shop, for its owner to see in Dukaan Express.
 * Dukaan asks live (server to server, "Authorization: Bearer <DUKAAN_API_KEY>", the same shared key as the
 * Dukaan feeds), so a receipt posted here shows the invoice as paid straight away.
 *
 *   GET /api/integrations/dukaan/shop-invoices?shopId=<shop id>&ownerId=<shop owner id>
 *   GET /api/integrations/dukaan/shop-invoices/<invoice id>/pdf?shopId=…&ownerId=…
 *
 * A document belongs to the shop when it was issued to the CRM party synced from that shop or from its owner.
 */

const digest = (s: string) => createHash("sha256").update(s).digest();

export function dukaanKeyOk(authorization: string | null): boolean {
  const key = env().DUKAAN_API_KEY;
  const token = authorization?.replace(/^Bearer\s+/i, "") ?? "";
  return !!key && !!token && timingSafeEqual(digest(token), digest(key));
}

async function partyIds(shopId: string, ownerId: string | null) {
  const parties = await db.party.findMany({
    where: { extSource: "DUKAAN", OR: [{ extType: "SHOP", extId: shopId }, ...(ownerId ? [{ extType: "SHOP_OWNER", extId: ownerId }] : [])] },
    select: { id: true },
  });
  return parties.map((p) => p.id);
}

export type ShopInvoiceStatus = "UNPAID" | "PARTIAL" | "PAID" | "CANCELLED";

export interface ShopInvoice {
  id: string;
  number: string;
  /** "Tax invoice", "Bill of supply", "Credit note"… */
  label: string;
  docType: DocType;
  date: string;
  dueDate: string | null;
  total: number;
  amountPaid: number;
  balance: number;
  status: ShopInvoiceStatus;
  /** Day of the latest receipt against it, when paid or part paid. */
  paidOn: string | null;
  lines: { description: string; periodFrom: string | null; periodTo: string | null; amount: number }[];
}

const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

export async function shopInvoices(shopId: string, ownerId: string | null): Promise<ShopInvoice[]> {
  const ids = await partyIds(shopId, ownerId);
  if (!ids.length) return [];
  const invoices = await db.invoice.findMany({
    where: { kind: "SALES", partyId: { in: ids } },
    include: {
      lines: { orderBy: { sortOrder: "asc" }, select: { id: true, itemId: true, description: true, periodFrom: true, periodTo: true, amount: true } },
      allocations: { include: { payment: { select: { date: true, voided: true } } } },
    },
    orderBy: [{ date: "desc" }, { number: "desc" }],
    take: 200,
  });
  const periods = new Map(await Promise.all(invoices.map(async (i) => [i.id, await linePeriods(db, i.id, i.lines)] as const)));
  return invoices.map((i) => {
    const docType = i.docType as DocType;
    const status: ShopInvoiceStatus = i.status === "VOID" ? "CANCELLED" : i.amountPaid >= i.total && i.total > 0 ? "PAID" : i.amountPaid > 0 ? "PARTIAL" : "UNPAID";
    const paid = i.allocations.filter((a) => !a.payment.voided).map((a) => a.payment.date.getTime());
    return {
      id: i.id,
      number: i.number,
      label: docLabel("SALES", docType, false, i.nonGst),
      docType,
      date: day(i.date)!,
      dueDate: day(i.dueDate),
      total: i.total,
      amountPaid: i.amountPaid,
      balance: Math.max(0, i.total - i.amountPaid),
      status,
      paidOn: paid.length && status !== "UNPAID" ? day(new Date(Math.max(...paid))) : null,
      lines: i.lines.map((l) => {
        const p = periods.get(i.id)?.get(l.id);
        return { description: l.description, periodFrom: day(p?.from), periodTo: day(p?.to), amount: l.amount };
      }),
    };
  });
}

/** True when the invoice was issued to this shop (or its owner). */
export async function invoiceBelongsToShop(invoiceId: string, shopId: string, ownerId: string | null) {
  const ids = await partyIds(shopId, ownerId);
  if (!ids.length) return false;
  return (await db.invoice.count({ where: { id: invoiceId, kind: "SALES", partyId: { in: ids } } })) > 0;
}
