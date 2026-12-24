import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { createInvoice, recordPayment, voidPayment } from "@/server/accounting/documents";
import { shopReceipts } from "@/server/dukaan/shop-receipts";
import { acc, resetDb } from "./helpers";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("receipts from a Dukaan shop, for referral commission (integration)", () => {
  beforeEach(resetDb);

  async function setup() {
    const party = await db.party.create({ data: { kind: "ORGANIZATION", name: "Ganesh Stores", stateCode: "36", isCustomer: true, extSource: "DUKAAN", extType: "SHOP", extId: "shop_1" } });
    const bank = await acc("BANK");
    const bill = (lines: { description: string; rate: number; itemId?: string }[], extra: object = {}) =>
      createInvoice({ kind: "SALES", partyId: party.id, date: d("2026-12-01"), placeOfSupply: "36", lines: lines.map((l) => ({ ...l, quantity: 1, taxRateBps: 1800 })), ...extra });
    const pay = (invoiceId: string, amount: number, date: string) => recordPayment({ kind: "RECEIPT", date: d(date), partyId: party.id, amount, bankAccountId: bank.id, allocations: [{ invoiceId, amount }] });
    return { bill, pay };
  }

  it("lists each instalment before GST, and voided receipts by id", async () => {
    const { bill, pay } = await setup();
    const inv = await bill([{ description: "Custom setup", rate: 50000_00 }]);
    const one = await pay(inv.id, 23600_00, "2026-12-05");
    const two = await pay(inv.id, 35400_00, "2027-01-05");
    let r = await shopReceipts("shop_1", null);
    expect(r.items).toMatchObject([
      { id: `${one.id}:${inv.id}`, date: "2026-12-05", amount: 23600_00, net: 20000_00, description: "Custom setup" },
      { id: `${two.id}:${inv.id}`, amount: 35400_00, net: 30000_00 },
    ]);
    await voidPayment(two.id, "bounced");
    r = await shopReceipts("shop_1", null);
    expect(r.items).toHaveLength(1);
    expect(r.voidedPaymentIds).toEqual([two.id]);
    expect(await shopReceipts("nope", null)).toEqual({ items: [], voidedPaymentIds: [] });
  });

  it("takes refunds by credit note from the latest receipt, but not a credit against money still due", async () => {
    const { bill, pay } = await setup();
    const inv = await bill([{ description: "Custom", rate: 10000_00 }]);
    await pay(inv.id, 5900_00, "2026-12-05");
    // ₹2,360 still due is credited: nothing received is given back.
    await bill([{ description: "Discount", rate: 2000_00 }], { docType: "CREDIT_NOTE", noteReason: "Agreed", originalInvoiceId: inv.id });
    expect((await shopReceipts("shop_1", null)).items.map((i) => i.net)).toEqual([5000_00]);
    await pay(inv.id, 3540_00, "2026-12-10");
    await bill([{ description: "Refund", rate: 1000_00 }], { docType: "CREDIT_NOTE", noteReason: "Agreed", originalInvoiceId: inv.id });
    expect((await shopReceipts("shop_1", null)).items.map((i) => i.net)).toEqual([5000_00, 2000_00]);
  });

  it("leaves out yearly Standard and Pro plans", async () => {
    const { bill, pay } = await setup();
    const item = await db.item.create({ data: { sku: "DUKAAN-PRO", name: "Pro", kind: "SERVICE", unit: "nos", trackStock: false } });
    const plan = await bill([{ description: "Pro", rate: 12000_00, itemId: item.id }]);
    await pay(plan.id, 14160_00, "2026-12-05");
    const mixed = await bill([{ description: "Pro", rate: 12000_00, itemId: item.id }, { description: "Custom reports", rate: 8000_00 }]);
    await pay(mixed.id, 23600_00, "2026-12-06");
    expect((await shopReceipts("shop_1", null)).items).toMatchObject([{ net: 8000_00, description: "Custom reports" }]);
  });
});
