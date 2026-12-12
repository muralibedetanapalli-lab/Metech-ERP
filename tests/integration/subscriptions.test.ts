import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { createInvoice, voidInvoice } from "@/server/accounting/documents";
import { renew, setRenewalDates } from "@/server/erp/renewals";
import { linePeriods } from "@/server/erp/subscriptions";
import { resetDb } from "./helpers";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const day = (x: Date) => x.toISOString().slice(0, 10);

async function setup() {
  const customer = await db.party.create({ data: { kind: "ORGANIZATION", name: "Acme Retail", stateCode: "36", isCustomer: true } });
  const yearly = await db.item.create({ data: { sku: "CRM-1Y", name: "CRM licence", kind: "SERVICE", trackStock: false, salePrice: 12_000_00, tenureValue: 1, tenureUnit: "YEAR", hsnSac: "997331" } });
  const oneOff = await db.item.create({ data: { sku: "SETUP", name: "Setup", kind: "SERVICE", trackStock: false, salePrice: 5_000_00 } });
  const sell = (date: string, itemId: string, rate = 12_000_00) =>
    createInvoice({ kind: "SALES", partyId: customer.id, date: d(date), placeOfSupply: "36", lines: [{ itemId, description: "x", quantity: 1, rate, discount: 0, taxRateBps: 1800 }] });
  return { customer, yearly, oneOff, sell };
}

describe("subscriptions from sales invoices", () => {
  beforeEach(resetDb);

  it("starts a customer subscription when a service with a tenure is sold, and extends it on the next sale", async () => {
    const { customer, yearly, oneOff, sell } = await setup();
    await sell("2026-12-10", oneOff.id, 5_000_00);
    expect(await db.renewal.count()).toBe(0);

    const first = await sell("2026-12-10", yearly.id);
    const subs = await db.renewal.findMany();
    expect(subs).toHaveLength(1);
    expect(subs[0]).toMatchObject({ direction: "BILL", customerId: customer.id, itemId: yearly.id, sourceInvoiceId: first.id, cycleMonths: 12, amount: 12_000_00, status: "ACTIVE" });
    expect(day(subs[0].startDate)).toBe("2026-12-10");
    expect(day(subs[0].renewalDate)).toBe("2027-12-10");

    // Renewed early: the new term runs on from the end of the current one, not from the invoice date.
    const second = await sell("2027-11-25", yearly.id, 13_000_00);
    let r = await db.renewal.findUniqueOrThrow({ where: { id: subs[0].id }, include: { history: true } });
    expect(day(r.renewalDate)).toBe("2028-12-10");
    expect(r.amount).toBe(13_000_00);
    expect(r.history).toHaveLength(2);
    await expect(renew(r.id, { paidOn: d("2027-12-01"), amount: 0, bookExpense: false })).rejects.toThrow(/sales invoice/);

    // The first invoice can't be voided while a later term sits on top of it.
    await expect(voidInvoice(first.id, "mistake")).rejects.toThrow(/later invoice/);
    await voidInvoice(second.id, "mistake");
    r = await db.renewal.findUniqueOrThrow({ where: { id: subs[0].id }, include: { history: true } });
    expect(day(r.renewalDate)).toBe("2027-12-10");
    expect(r.history).toHaveLength(1);

    // Voiding the invoice that started it removes the subscription.
    await voidInvoice(first.id, "mistake");
    expect(await db.renewal.count()).toBe(0);
  });

  it("restarts from the invoice date when the subscription had lapsed", async () => {
    const { yearly, sell } = await setup();
    await sell("2025-01-15", yearly.id);
    await sell("2026-12-10", yearly.id);
    const r = await db.renewal.findFirstOrThrow();
    expect(day(r.renewalDate)).toBe("2027-12-10");
  });

  it("uses the service period on the invoice line as the subscription term, and rejects half or backwards periods", async () => {
    const { customer, yearly } = await setup();
    const line = (periodFrom: string | null, periodTo: string | null) => ({ itemId: yearly.id, description: "CRM licence", quantity: 1, rate: 12_000_00, discount: 0, taxRateBps: 1800, periodFrom: periodFrom && d(periodFrom), periodTo: periodTo && d(periodTo) });
    const inv = (l: ReturnType<typeof line>) => createInvoice({ kind: "SALES", partyId: customer.id, date: d("2026-12-12"), placeOfSupply: "36", lines: [l] });
    await expect(inv(line("2027-01-01", null))).rejects.toThrow(/both the from and to/);
    await expect(inv(line("2027-01-01", "2026-12-31"))).rejects.toThrow(/ends before/);

    const first = await inv(line("2027-01-01", "2027-12-31"));
    const saved = await db.invoiceLine.findFirstOrThrow({ where: { invoiceId: first.id } });
    expect([day(saved.periodFrom!), day(saved.periodTo!)]).toEqual(["2027-01-01", "2027-12-31"]);
    const sub = await db.renewal.findFirstOrThrow();
    expect([day(sub.startDate), day(sub.renewalDate)]).toEqual(["2027-01-01", "2028-01-01"]);
    const [term] = await db.renewalEvent.findMany();
    expect([day(term.periodFrom!), day(term.periodTo!)]).toEqual(["2027-01-01", "2028-01-01"]);
  });

  it("lets the subscription dates be corrected, keeping the latest term in step", async () => {
    const { yearly, sell } = await setup();
    await sell("2026-12-10", yearly.id);
    const sub = await db.renewal.findFirstOrThrow();
    await expect(setRenewalDates(sub.id, d("2026-12-10"), d("2026-12-01"))).rejects.toThrow(/after the start date/);
    await expect(setRenewalDates(sub.id, d("2026-01-01"), d("2026-12-05"))).rejects.toThrow(/latest term/);
    const after = await setRenewalDates(sub.id, d("2026-12-01"), d("2027-12-01"));
    expect([day(after.startDate), day(after.renewalDate)]).toEqual(["2026-12-01", "2027-12-01"]);
    const [term] = await db.renewalEvent.findMany({ where: { renewalId: sub.id } });
    expect(day(term.periodTo!)).toBe("2027-12-01");
  });

  it("prints the subscription term on lines that have no dates of their own", async () => {
    const { oneOff, yearly, sell } = await setup();
    const inv = await sell("2026-12-10", yearly.id);
    const setupInv = await sell("2026-12-10", oneOff.id, 5_000_00);
    const lines = await db.invoiceLine.findMany({ where: { invoiceId: { in: [inv.id, setupInv.id] } } });
    const p = await linePeriods(db, inv.id, lines.filter((l) => l.invoiceId === inv.id));
    const [line] = lines.filter((l) => l.invoiceId === inv.id);
    expect([day(p.get(line.id)!.from), day(p.get(line.id)!.to)]).toEqual(["2026-12-10", "2027-12-09"]);
    expect((await linePeriods(db, setupInv.id, lines.filter((l) => l.invoiceId === setupInv.id))).size).toBe(0);
  });
});
