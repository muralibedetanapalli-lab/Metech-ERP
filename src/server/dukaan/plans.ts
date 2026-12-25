import "server-only";
import type { Tx } from "@/server/db";
import { systemAccountId } from "@/server/accounting/coa";
import { createInvoice, recordPayment } from "@/server/accounting/documents";
import { istDay } from "./mapping";
import type { DukaanEvent } from "./contract";

/**
 * Dukaan Partner plans in Veloft One:
 * - plan.free_started: the organization gets a ₹0 "Dukaan Partner Free" subscription (a BILL renewal, no invoice).
 * - plan.purchased: a GST sales invoice for "Dukaan Partner <plan> (1 year)" with the paid term as its service
 *   period (posting it opens or extends the subscription), settled by a receipt into Cashfree clearing. Any other
 *   active Dukaan plan subscription of that organization (Free, or Standard on an upgrade) is ended.
 * - plan.refunded: a credit note against that invoice and the money paid back from Cashfree clearing. The refunded
 *   plan's subscription ends (or gets the end date that is left), and Free opens again when nothing else is paid.
 * Applied once per event id (the caller records it in SyncEvent).
 */
export type PlanEvent = Extract<DukaanEvent, { type: "plan.free_started" | "plan.purchased" | "plan.refunded" }>;
export const isPlanEvent = (e: DukaanEvent): e is PlanEvent => e.type === "plan.free_started" || e.type === "plan.purchased" || e.type === "plan.refunded";

const PLAN_ITEMS = {
  FREE: { sku: "DUKAAN-FREE", name: "Dukaan Partner Free plan", salePrice: 0, taxRateBps: 0, tenureValue: null, tenureUnit: null },
  STANDARD: { sku: "DUKAAN-STANDARD", name: "Dukaan Partner Standard plan (1 year)", salePrice: 6000_00, taxRateBps: 1800, tenureValue: 1, tenureUnit: "YEAR" },
  PRO: { sku: "DUKAAN-PRO", name: "Dukaan Partner Pro plan (1 year)", salePrice: 12000_00, taxRateBps: 1800, tenureValue: 1, tenureUnit: "YEAR" },
} as const;
export const PLAN_SKUS: string[] = Object.values(PLAN_ITEMS).map((i) => i.sku);
/** A Free subscription has no end; it shows this far-off date until a paid plan replaces it. */
const NO_END = new Date("2099-12-31T00:00:00.000Z");
const DAY = 86_400_000;

/** The subscription item for a plan; created the first time it's needed (price and tax can then be edited in Items). */
async function planItem(tx: Tx, plan: keyof typeof PLAN_ITEMS) {
  const d = PLAN_ITEMS[plan];
  const found = await tx.item.findUnique({ where: { sku: d.sku } });
  if (found) return found;
  return tx.item.create({ data: { ...d, kind: "SERVICE", unit: "nos", trackStock: false } });
}

/** The CRM organization for a Dukaan shop (a placeholder until the parties feed fills it in). */
async function shopParty(tx: Tx, shopId: string, name: string) {
  const key = { extSource_extType_extId: { extSource: "DUKAAN", extType: "SHOP", extId: shopId } };
  return (
    (await tx.party.findUnique({ where: key })) ??
    tx.party.create({ data: { kind: "ORGANIZATION", name: name || `Shop ${shopId.slice(-6)}`, isCustomer: true, extSource: "DUKAAN", extType: "SHOP", extId: shopId, tags: ["dukaan", "dukaan-shop"] } })
  );
}

/** End the organization's other active Dukaan plan subscriptions (Free → paid, Standard → Pro). */
async function endOtherPlans(tx: Tx, customerId: string, keepItemId: string, why: string) {
  const items = await tx.item.findMany({ where: { sku: { in: PLAN_SKUS }, id: { not: keepItemId } }, select: { id: true } });
  if (!items.length) return;
  const others = await tx.renewal.findMany({ where: { direction: "BILL", customerId, status: "ACTIVE", itemId: { in: items.map((i) => i.id) } } });
  for (const r of others) {
    await tx.renewal.update({ where: { id: r.id }, data: { status: "CANCELLED", notes: [r.notes, why].filter(Boolean).join("\n") } });
  }
}

async function refundPlan(tx: Tx, e: Extract<DukaanEvent, { type: "plan.refunded" }>, projectId: string): Promise<string> {
  const d = e.data;
  const party = await shopParty(tx, d.shopId, d.shopName);
  const item = await planItem(tx, d.plan);
  const company = await tx.companySettings.upsert({ where: { id: "company" }, create: {}, update: {} });
  const date = istDay(e.occurredAt);
  const name = d.plan === "PRO" ? "Pro" : "Standard";
  const bought = await tx.syncEvent.findUnique({ where: { projectId_eventId: { projectId, eventId: `plan.purchased:${d.purchaseId}` } }, select: { result: true } });
  const invoiceId = bought?.result?.startsWith("invoice:") ? bought.result.slice(8) : null;
  const original = invoiceId ? await tx.invoice.findUnique({ where: { id: invoiceId } }) : null;
  const linked = original && original.status !== "VOID" ? original : null;
  const note = await createInvoice(
    {
      kind: "SALES",
      docType: "CREDIT_NOTE",
      originalInvoiceId: linked?.id ?? null,
      noteReason: "Money-back guarantee: plan refunded",
      partyId: party.id,
      date: linked && linked.date > date ? linked.date : date,
      placeOfSupply: linked?.placeOfSupply ?? party.stateCode ?? company.stateCode,
      costCentreId: projectId,
      notes: `Refund through Cashfree${d.gatewayRefundId ? ` (${d.gatewayRefundId})` : ""}.`,
      lines: [{ itemId: item.id, description: `Refund: Dukaan Partner ${name} plan, 1 year`, hsnSac: item.hsnSac, quantity: 1, rate: d.baseAmount, taxRateBps: d.gstRateBps }],
    },
    undefined,
    { tx },
  );
  // The credit note leaves money owed to the shop; paying it back clears it.
  await recordPayment(
    {
      kind: "PAYMENT",
      date,
      partyId: party.id,
      amount: d.total,
      bankAccountId: await systemAccountId(tx, "CASHFREE_CLEARING"),
      counterAccountId: await systemAccountId(tx, "RECEIVABLE"),
      mode: "CASHFREE",
      reference: d.gatewayRefundId,
      notes: `Refund of the Dukaan Partner ${name} plan, credit note ${note.number}`,
    },
    undefined,
    tx,
  );
  await tx.invoice.update({ where: { id: note.id }, data: { amountPaid: note.total, status: "PAID" } });

  const sub = await tx.renewal.findFirst({ where: { direction: "BILL", customerId: party.id, itemId: item.id, status: "ACTIVE" } });
  const why = `Refunded on ${date.toISOString().slice(0, 10)} (${note.number}).`;
  if (sub) {
    const left = d.planAfter === d.plan && d.planAfterUntil ? istDay(d.planAfterUntil) : null;
    await tx.renewal.update({ where: { id: sub.id }, data: { notes: [sub.notes, why].filter(Boolean).join("\n"), ...(left ? { renewalDate: left } : { status: "CANCELLED" }) } });
  }
  if (d.planAfter === "FREE") {
    const free = await planItem(tx, "FREE");
    await tx.renewal.updateMany({ where: { direction: "BILL", customerId: party.id, itemId: free.id, status: "CANCELLED" }, data: { status: "ACTIVE" } });
  }
  return `invoice:${note.id}`;
}

/** Returns what was created, for the sync log. */
export async function applyPlanEvent(tx: Tx, e: PlanEvent, projectId: string): Promise<string> {
  if (e.type === "plan.free_started") {
    const d = e.data;
    const party = await shopParty(tx, d.shopId, d.shopName);
    const item = await planItem(tx, "FREE");
    const existing = await tx.renewal.findFirst({ where: { direction: "BILL", customerId: party.id, itemId: item.id } });
    if (existing) return `renewal:${existing.id}`;
    // Already on a paid plan (events arrive in time order, so this is rare): nothing to add.
    const start = istDay(d.startedOn);
    const r = await tx.renewal.create({
      data: {
        direction: "BILL",
        name: `${item.name} · ${party.name}`.slice(0, 200),
        category: "SOFTWARE",
        provider: "Dukaan Partner",
        reference: d.shopId,
        customerId: party.id,
        itemId: item.id,
        costCentreId: projectId,
        startDate: start,
        renewalDate: NO_END,
        cycleMonths: 0,
        amount: 0,
        gstRateBps: 0,
        remindDays: 0,
        notes: "Signed up on the Free plan. Replaced when they buy Standard or Pro.",
      },
    });
    return `renewal:${r.id}`;
  }

  if (e.type === "plan.refunded") return refundPlan(tx, e, projectId);

  const d = e.data;
  const party = await shopParty(tx, d.shopId, d.shopName);
  const item = await planItem(tx, d.plan);
  const company = await tx.companySettings.upsert({ where: { id: "company" }, create: {}, update: {} });
  const paidOn = istDay(e.occurredAt);
  const from = istDay(d.periodFrom);
  // Dukaan's end is exclusive (the moment the plan ends); the invoice period's last day is the day before.
  const to = d.periodTo ? new Date(istDay(d.periodTo).getTime() - DAY) : null;
  const name = d.plan === "PRO" ? "Pro" : "Standard";
  const inv = await createInvoice(
    {
      kind: "SALES",
      docType: "INVOICE",
      partyId: party.id,
      date: paidOn,
      placeOfSupply: party.stateCode ?? company.stateCode,
      costCentreId: projectId,
      notes: `Dukaan Partner ${name} plan, paid online (Cashfree ${d.gatewayPaymentId ?? d.gatewayOrderId}).`,
      lines: [
        {
          itemId: item.id,
          description: `Dukaan Partner ${name} plan, 1 year`,
          hsnSac: item.hsnSac,
          quantity: 1,
          rate: d.baseAmount,
          taxRateBps: d.gstRateBps,
          periodFrom: from,
          periodTo: to && to >= from ? to : null,
        },
      ],
    },
    undefined,
    { tx },
  );
  // The owner paid through Cashfree: settle the invoice from Cashfree clearing (any rounding difference stays as an advance).
  const fresh = await tx.invoice.findUniqueOrThrow({ where: { id: inv.id }, select: { total: true } });
  await recordPayment(
    {
      kind: "RECEIPT",
      date: paidOn,
      partyId: party.id,
      amount: d.total,
      bankAccountId: await systemAccountId(tx, "CASHFREE_CLEARING"),
      mode: "CASHFREE",
      reference: d.gatewayPaymentId ?? d.gatewayOrderId,
      notes: `Dukaan Partner ${name} plan`,
      allocations: [{ invoiceId: inv.id, amount: Math.min(d.total, fresh.total) }],
    },
    undefined,
    tx,
  );
  await endOtherPlans(tx, party.id, item.id, `Moved to ${name} on ${paidOn.toISOString().slice(0, 10)} (${inv.number}).`);
  return `invoice:${inv.id}`;
}
