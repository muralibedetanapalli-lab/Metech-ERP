import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/server/errors";
import { addMonths } from "@/lib/renewals";

type Tx = Prisma.TransactionClient;

/** Months in an item's tenure, or 0 when it is not a subscription. */
export const tenureMonths = (i: { kind: string; tenureValue: number | null; tenureUnit: string | null }) =>
  i.kind !== "SERVICE" || !i.tenureValue ? 0 : i.tenureUnit === "YEAR" ? i.tenureValue * 12 : i.tenureUnit === "MONTH" ? i.tenureValue : 0;

/**
 * A posted sales invoice that sells a subscription service (an item with a tenure) opens or extends the customer's
 * subscription, which is tracked as a renewal (direction BILL) so it shows up when it is due again.
 * - First sale to this customer: a new renewal running from the invoice date for one tenure.
 * - Already subscribed: the term runs on from the current end date (or from the invoice date if it had lapsed).
 * When the invoice line gives a service period, that period is the term instead (it is due again the day after it ends).
 * Each term is kept as a renewal event pointing at the invoice, so voiding the invoice can undo it.
 */
export async function subscriptionsFromInvoice(tx: Tx, invoiceId: string) {
  const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { lines: { include: { item: true } }, party: true } });
  if (inv.kind !== "SALES" || inv.docType !== "INVOICE") return [];
  const done: string[] = [];
  const seen = new Set<string>();
  for (const l of inv.lines) {
    const item = l.item;
    if (!item || seen.has(item.id)) continue;
    const months = tenureMonths(item);
    if (!months) continue;
    seen.add(item.id);
    const amount = inv.lines.filter((x) => x.itemId === item.id).reduce((s, x) => s + x.taxable, 0);
    // A service period on the line sets the term: from its first day to the day after its last (the next due date).
    const given = l.periodFrom && l.periodTo ? { from: l.periodFrom, to: new Date(l.periodTo.getTime() + 86_400_000) } : null;
    const existing = await tx.renewal.findFirst({
      where: { direction: "BILL", customerId: inv.partyId, itemId: item.id, status: "ACTIVE" },
      orderBy: { renewalDate: "desc" },
    });
    if (existing) {
      const periodFrom = given?.from ?? (existing.renewalDate.getTime() >= inv.date.getTime() ? existing.renewalDate : inv.date);
      const periodTo = given?.to ?? addMonths(periodFrom, months);
      await tx.renewalEvent.create({
        data: { renewalId: existing.id, paidOn: inv.date, periodFrom, periodTo, amount, gstAmount: 0, invoiceId: inv.id, prevRenewalDate: existing.renewalDate, note: `Billed on ${inv.number}` },
      });
      await tx.renewal.update({ where: { id: existing.id }, data: { renewalDate: periodTo, amount, gstRateBps: l.taxRateBps, cycleMonths: months } });
      done.push(existing.id);
    } else {
      const periodFrom = given?.from ?? inv.date;
      const periodTo = given?.to ?? addMonths(periodFrom, months);
      const r = await tx.renewal.create({
        data: {
          direction: "BILL",
          name: `${item.name} · ${inv.party.name}`.slice(0, 200),
          category: "SOFTWARE",
          customerId: inv.partyId,
          itemId: item.id,
          sourceInvoiceId: inv.id,
          costCentreId: inv.costCentreId ?? null,
          startDate: periodFrom,
          renewalDate: periodTo,
          cycleMonths: months,
          amount,
          gstRateBps: l.taxRateBps,
          reference: inv.number,
        },
      });
      await tx.renewalEvent.create({ data: { renewalId: r.id, paidOn: inv.date, periodFrom, periodTo, amount, gstAmount: 0, invoiceId: inv.id, note: `Billed on ${inv.number}` } });
      done.push(r.id);
    }
  }
  return done;
}

/**
 * Undo what a sales invoice did to subscriptions when it is voided: a subscription it started is removed (if no
 * later invoice extended it), and a term it added is taken back off the end date.
 */
export async function undoSubscriptionsForInvoice(tx: Tx, invoiceId: string, number: string) {
  const events = await tx.renewalEvent.findMany({ where: { invoiceId }, include: { renewal: { include: { history: { orderBy: { periodTo: "desc" } } } } } });
  for (const e of events) {
    const r = e.renewal;
    const latest = r.history[0];
    if (latest && latest.id !== e.id)
      throw new AppError(409, "LATER_TERM", `Void the later invoice for "${r.name}" first: ${number} is not its latest term`);
    if (r.sourceInvoiceId === invoiceId && r.history.length === 1) {
      await tx.renewal.delete({ where: { id: r.id } });
    } else {
      await tx.renewalEvent.delete({ where: { id: e.id } });
      await tx.renewal.update({ where: { id: r.id }, data: { renewalDate: e.prevRenewalDate ?? e.periodFrom } });
    }
  }
}

/**
 * Service period to print for each line of an invoice. Lines without their own dates (e.g. invoices from before
 * lines could carry them) show the subscription term the invoice billed for that item: its first day to the day
 * before it is due again.
 */
export async function linePeriods<L extends { id: string; itemId: string | null; periodFrom: Date | null; periodTo: Date | null }>(
  tx: Pick<Tx, "renewalEvent">,
  invoiceId: string,
  lines: L[],
): Promise<Map<string, { from: Date; to: Date }>> {
  const out = new Map<string, { from: Date; to: Date }>();
  const missing = lines.filter((l) => !(l.periodFrom && l.periodTo) && l.itemId);
  const terms = missing.length
    ? await tx.renewalEvent.findMany({ where: { invoiceId, renewal: { itemId: { in: missing.map((l) => l.itemId!) } } }, select: { periodFrom: true, periodTo: true, renewal: { select: { itemId: true } } } })
    : [];
  for (const l of lines) {
    if (l.periodFrom && l.periodTo) {
      out.set(l.id, { from: l.periodFrom, to: l.periodTo });
      continue;
    }
    const t = terms.find((x) => x.renewal.itemId === l.itemId && x.periodFrom && x.periodTo);
    if (t) out.set(l.id, { from: t.periodFrom!, to: new Date(t.periodTo!.getTime() - 86_400_000) });
  }
  return out;
}
