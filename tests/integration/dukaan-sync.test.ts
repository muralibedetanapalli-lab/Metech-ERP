import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { runDukaanSync, type Fetcher } from "@/server/dukaan/sync";
import { accountSums, naturalBalance, trialBalance } from "@/server/accounting/reports";
import type { DukaanEvent, DukaanParty } from "@/server/dukaan/contract";
import { resetDb } from "./helpers";

const party = (p: Partial<DukaanParty> & Pick<DukaanParty, "type" | "id" | "name">): DukaanParty => ({
  email: null,
  phone: null,
  gstin: null,
  address: null,
  city: "Hyderabad",
  state: "Telangana",
  pincode: "500001",
  active: true,
  links: {},
  extra: {},
  adminPath: null,
  updatedAt: "2026-11-20T10:00:00Z",
  ...p,
});

const PARTIES: DukaanParty[] = [
  party({ type: "SHOP", id: "shop1", name: "Sri Sai Kirana", phone: "9000000001", links: { ownerId: "own1", dealerId: "dl1" }, extra: { deliveryMode: "RIDER" }, adminPath: "/admin/shops/shop1" }),
  party({ type: "SHOP_OWNER", id: "own1", name: "Ravi Kumar", phone: "9000000002" }),
  party({ type: "DEALER", id: "dl1", name: "Hyd Dealer" }),
  party({ type: "RIDER", id: "rd1", name: "Rider One" }),
  party({ type: "CUSTOMER", id: "cu1", name: "Priya" }),
];

const EVENTS: DukaanEvent[] = [
  {
    id: "order.delivered:o1",
    type: "order.delivered",
    occurredAt: "2026-11-20T08:00:00Z",
    data: { orderId: "o1", orderNumber: "DX-1001", shopId: "shop1", customerId: "cu1", paymentMethod: "UPI", deliveryMode: "RIDER", riderId: "rd1", total: 57_000, subtotal: 54_000, couponDiscount: 0, deliveryFee: 3_000, taxAmount: 0, commissionAmount: 5_400, shopEarning: 48_600, riderFee: 2_500, codAmount: 0, dealerId: "dl1", dealerAmount: 1_080 },
  },
  {
    id: "order.delivered:o2",
    type: "order.delivered",
    occurredAt: "2026-11-20T09:00:00Z",
    data: { orderId: "o2", orderNumber: "DX-1002", shopId: "shop1", customerId: "cu1", paymentMethod: "COD", deliveryMode: "RIDER", riderId: "rd1", total: 57_000, subtotal: 54_000, couponDiscount: 0, deliveryFee: 3_000, taxAmount: 0, commissionAmount: 5_400, shopEarning: 48_600, riderFee: 2_500, codAmount: 57_000, dealerId: null, dealerAmount: 0 },
  },
  { id: "refund.processed:rf0", type: "refund.processed", occurredAt: "2026-11-20T09:30:00Z", data: { refundId: "rf0", orderId: "o9", orderNumber: "DX-1009", customerId: "cu1", amount: 10_000, paymentMethod: "UPI", orderDelivered: false } },
  { id: "shop_settlement.paid:st1", type: "shop_settlement.paid", occurredAt: "2026-11-21T06:00:00Z", data: { settlementId: "st1", shopId: "shop1", amount: 97_200, orderCount: 2, reference: "UTR1", method: "IMPS" } },
  { id: "dealer_payout.paid:dp1", type: "dealer_payout.paid", occurredAt: "2026-11-21T06:00:00Z", data: { payoutId: "dp1", dealerId: "dl1", amount: 1_080, orderCount: 1, reference: null, method: "UPI" } },
];

/** A fake Dukaan server: serves the arrays in pages of `pageSize`, cursor = index. */
function fakeDukaan(parties: DukaanParty[], events: DukaanEvent[], pageSize = 2): Fetcher & { calls: string[] } {
  const calls: string[] = [];
  const f = (async (path: string) => {
    calls.push(path);
    const url = new URL(path, "http://dukaan.test");
    const list = url.pathname.endsWith("/parties") ? parties : events;
    const start = Number(url.searchParams.get("after") ?? 0);
    const items = list.slice(start, start + pageSize);
    return { items, nextCursor: String(start + items.length), hasMore: start + items.length < list.length };
  }) as Fetcher & { calls: string[] };
  f.calls = calls;
  return f;
}

const balance = async (code: string) => {
  const a = (await accountSums({})).find((s) => s.code === code)!;
  return naturalBalance(a);
};

describe("Dukaan sync (integration)", () => {
  beforeEach(resetDb);

  it("creates CRM contacts, posts each money event once and keeps the books balanced", async () => {
    const r = await runDukaanSync("TEST", fakeDukaan(PARTIES, EVENTS));
    expect(r).toMatchObject({ ok: true, parties: 5, events: 5, posted: 4, skipped: 1 });

    const shop = await db.party.findUniqueOrThrow({ where: { extSource_extType_extId: { extSource: "DUKAAN", extType: "SHOP", extId: "shop1" } } });
    expect(shop).toMatchObject({ kind: "ORGANIZATION", name: "Sri Sai Kirana", stateCode: "36", isCustomer: true, isVendor: true });
    expect(shop.tags).toEqual(expect.arrayContaining(["dukaan", "dukaan-shop"]));
    const owner = await db.party.findUniqueOrThrow({ where: { extSource_extType_extId: { extSource: "DUKAAN", extType: "SHOP_OWNER", extId: "own1" } } });
    expect(owner.orgId).toBe(shop.id);

    expect((await trialBalance(new Date("2027-01-01"))).balanced).toBe(true);
    expect(await balance("1400")).toBe(57_000); // online collection in Cashfree clearing
    expect(await balance("2300")).toBe(0); // 2 × 48,600 earned − 97,200 settled
    expect(await balance("2310")).toBe(-57_000 + 2 * 2_500); // rider holds COD cash: owes Veloft 52,000
    expect(await balance("2320")).toBe(0); // dealer share accrued and paid
    expect(await balance("4100")).toBe(10_800); // commission
    expect(await balance("4110")).toBe(1_000); // 2 × (3,000 fee − 2,500 rider)

    // Cursors were saved, so a second run asks only for what comes after them and posts nothing new.
    const again = await runDukaanSync("TEST", fakeDukaan(PARTIES, EVENTS));
    expect(again).toMatchObject({ ok: true, parties: 0, events: 0, posted: 0 });
    expect(await db.journalEntry.count({ where: { source: "DUKAAN" } })).toBe(4);
  });

  it("is idempotent when Dukaan re-sends events, and keeps CRM edits on re-sync", async () => {
    await runDukaanSync("TEST", fakeDukaan(PARTIES, EVENTS));
    const shop = await db.party.findFirstOrThrow({ where: { extType: "SHOP" } });
    await db.party.update({ where: { id: shop.id }, data: { tags: [...shop.tags, "key-account"], notes: "Prefers WhatsApp" } });
    await db.syncCursor.deleteMany();
    const renamed = PARTIES.map((p) => (p.id === "shop1" ? { ...p, name: "Sri Sai Super Market" } : p));
    const r = await runDukaanSync("TEST", fakeDukaan(renamed, EVENTS));
    expect(r).toMatchObject({ ok: true, posted: 0, skipped: 5 });
    const after = await db.party.findUniqueOrThrow({ where: { id: shop.id } });
    expect(after).toMatchObject({ name: "Sri Sai Super Market", notes: "Prefers WhatsApp" });
    expect(after.tags).toContain("key-account");
  });

  it("creates placeholder parties for events that arrive before their records and records failures", async () => {
    const r = await runDukaanSync("TEST", fakeDukaan([], [EVENTS[3]]));
    expect(r.posted).toBe(1);
    expect(await db.party.count({ where: { extType: "SHOP", extId: "shop1" } })).toBe(1);

    const failing: Fetcher = async () => {
      throw new Error("Dukaan API 401: Invalid API key");
    };
    const bad = await runDukaanSync("TEST", failing);
    expect(bad).toMatchObject({ ok: false, error: expect.stringContaining("401") });
    expect((await db.syncRun.findFirstOrThrow({ where: { id: bad.runId } })).finishedAt).not.toBeNull();
  });
});

describe("Dukaan Partner plans → CRM subscriptions", () => {
  beforeEach(resetDb);

  const shop = party({ type: "SHOP", id: "shopP", name: "Plan Test Cafe", phone: "9000000009", state: "Telangana" });
  const free: DukaanEvent = { id: "plan.free_started:shopP", type: "plan.free_started", occurredAt: "2026-12-01T05:00:00Z", data: { shopId: "shopP", shopName: "Plan Test Cafe", plan: "FREE", startedOn: "2026-12-01T05:00:00Z" } };
  const paid: DukaanEvent = {
    id: "plan.purchased:pp1",
    type: "plan.purchased",
    occurredAt: "2026-12-16T09:00:00Z",
    data: {
      purchaseId: "pp1",
      shopId: "shopP",
      shopName: "Plan Test Cafe",
      plan: "STANDARD",
      baseAmount: 6000_00,
      gstAmount: 1080_00,
      gstRateBps: 1800,
      total: 7080_00,
      periodFrom: "2026-12-16T09:00:00Z",
      periodTo: "2027-12-16T09:00:00Z",
      gatewayOrderId: "PLAN_abc",
      gatewayPaymentId: "cf_777",
    },
  };

  it("adds the organization with a Free subscription, then a paid Standard year: GST invoice, receipt, subscription", async () => {
    const r1 = await runDukaanSync("TEST", fakeDukaan([shop], [free]));
    expect(r1).toMatchObject({ ok: true, posted: 1 });
    const org = await db.party.findFirstOrThrow({ where: { extSource: "DUKAAN", extType: "SHOP", extId: "shopP" } });
    expect(org).toMatchObject({ kind: "ORGANIZATION", name: "Plan Test Cafe" });
    const freeSub = await db.renewal.findFirstOrThrow({ where: { customerId: org.id, direction: "BILL" }, include: { item: true } });
    expect(freeSub).toMatchObject({ status: "ACTIVE", amount: 0, cycleMonths: 0 });
    expect(freeSub.item?.sku).toBe("DUKAAN-FREE");

    const r2 = await runDukaanSync("TEST", fakeDukaan([shop], [free, paid]));
    expect(r2).toMatchObject({ ok: true, posted: 1 }); // the Free event is not applied twice
    const inv = await db.invoice.findFirstOrThrow({ where: { partyId: org.id, kind: "SALES" }, include: { lines: true } });
    expect(inv).toMatchObject({ status: "PAID", total: 7080_00, amountPaid: 7080_00 });
    expect(inv.lines[0]).toMatchObject({ taxable: 6000_00, taxRateBps: 1800 });
    const subs = await db.renewal.findMany({ where: { customerId: org.id, direction: "BILL" }, include: { item: true }, orderBy: { createdAt: "asc" } });
    expect(subs.map((s) => [s.item?.sku, s.status])).toEqual([
      ["DUKAAN-FREE", "CANCELLED"],
      ["DUKAAN-STANDARD", "ACTIVE"],
    ]);
    expect(subs[1].renewalDate.toISOString().slice(0, 10)).toBe("2027-12-16");
    expect(subs[1].amount).toBe(6000_00);

    // Running again changes nothing.
    await runDukaanSync("TEST", fakeDukaan([shop], [free, paid]));
    expect(await db.invoice.count({ where: { partyId: org.id } })).toBe(1);
    expect(await db.payment.count({ where: { partyId: org.id } })).toBe(1);

    // Money-back guarantee: credit note, money back, nothing left owing, and Free again.
    const refunded: DukaanEvent = {
      id: "plan.refunded:pr1",
      type: "plan.refunded",
      occurredAt: "2026-12-20T09:00:00Z",
      data: { refundId: "pr1", purchaseId: "pp1", shopId: "shopP", shopName: "Plan Test Cafe", plan: "STANDARD", baseAmount: 6000_00, gstRateBps: 1800, total: 7080_00, gatewayRefundId: "cfr_1", planAfter: "FREE", planAfterUntil: null },
    };
    expect(await runDukaanSync("TEST", fakeDukaan([shop], [free, paid, refunded]))).toMatchObject({ ok: true, posted: 1 });
    await runDukaanSync("TEST", fakeDukaan([shop], [free, paid, refunded]));
    const note = await db.invoice.findFirstOrThrow({ where: { partyId: org.id, docType: "CREDIT_NOTE" } });
    expect(note).toMatchObject({ originalInvoiceId: inv.id, total: 7080_00, taxableAmount: 6000_00, status: "PAID" });
    const lines = await db.journalLine.findMany({ where: { partyId: org.id, account: { systemKey: "RECEIVABLE" } } });
    expect(lines.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
    expect(await db.payment.count({ where: { partyId: org.id } })).toBe(2);
    const after = await db.renewal.findMany({ where: { customerId: org.id, direction: "BILL" }, include: { item: true }, orderBy: { createdAt: "asc" } });
    expect(after.map((x) => [x.item?.sku, x.status])).toEqual([
      ["DUKAAN-FREE", "ACTIVE"],
      ["DUKAAN-STANDARD", "CANCELLED"],
    ]);
  });
});
