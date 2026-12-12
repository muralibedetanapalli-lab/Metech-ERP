import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { createInvoice, recordPayment, voidPayment } from "@/server/accounting/documents";
import { invoiceBelongsToShop, shopInvoices } from "@/server/dukaan/shop-invoices";
import { acc, resetDb } from "./helpers";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("invoices shown to a Dukaan shop owner (integration)", () => {
  beforeEach(resetDb);

  it("lists the shop's and its owner's invoices, and shows them paid as soon as a receipt is posted", async () => {
    const shop = await db.party.create({ data: { kind: "ORGANIZATION", name: "Ganesh Stores", stateCode: "36", isCustomer: true, extSource: "DUKAAN", extType: "SHOP", extId: "shop_1" } });
    const owner = await db.party.create({ data: { kind: "PERSON", name: "Ganesh", stateCode: "36", isCustomer: true, extSource: "DUKAAN", extType: "SHOP_OWNER", extId: "owner_1" } });
    const other = await db.party.create({ data: { kind: "ORGANIZATION", name: "Other", stateCode: "36", isCustomer: true, extSource: "DUKAAN", extType: "SHOP", extId: "shop_2" } });
    const bill = (partyId: string, date: string) =>
      createInvoice({ kind: "SALES", partyId, date: d(date), placeOfSupply: "36", lines: [{ description: "Dukaan billing (1 year)", quantity: 1, rate: 1000_00, taxRateBps: 1800, periodFrom: d(date), periodTo: d("2027-12-31") }] });
    const a = await bill(shop.id, "2026-12-01");
    await bill(owner.id, "2026-12-02");
    const x = await bill(other.id, "2026-12-03");

    let list = await shopInvoices("shop_1", "owner_1");
    expect(list.map((i) => i.id)).toHaveLength(2);
    const first = list.find((i) => i.id === a.id)!;
    expect(first).toMatchObject({ status: "UNPAID", total: 1180_00, balance: 1180_00, label: "Invoice", paidOn: null });
    expect(first.lines[0]).toMatchObject({ periodFrom: "2026-12-01", periodTo: "2027-12-31" });
    expect(await shopInvoices("shop_1", null)).toHaveLength(1);
    expect(await shopInvoices("nope", null)).toEqual([]);
    expect(await invoiceBelongsToShop(x.id, "shop_1", "owner_1")).toBe(false);
    expect(await invoiceBelongsToShop(a.id, "shop_1", null)).toBe(true);

    const bank = await acc("BANK");
    const rv = await recordPayment({ kind: "RECEIPT", date: d("2026-12-05"), partyId: shop.id, amount: 1180_00, bankAccountId: bank.id, allocations: [{ invoiceId: a.id, amount: 1180_00 }] });
    list = await shopInvoices("shop_1", "owner_1");
    expect(list.find((i) => i.id === a.id)).toMatchObject({ status: "PAID", balance: 0, paidOn: "2026-12-05" });

    await voidPayment(rv.id, "wrong");
    expect((await shopInvoices("shop_1", "owner_1")).find((i) => i.id === a.id)).toMatchObject({ status: "UNPAID", paidOn: null });
  });
});
