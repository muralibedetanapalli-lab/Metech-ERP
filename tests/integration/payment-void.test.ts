import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { createInvoice, recordPayment, voidInvoice, voidPayment } from "@/server/accounting/documents";
import { trialBalance } from "@/server/accounting/reports";
import { acc, resetDb } from "./helpers";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("voiding a receipt (integration)", () => {
  beforeEach(resetDb);

  it("reverses the entry, makes the invoice due again and then lets the invoice be voided", async () => {
    const customer = await db.party.create({ data: { kind: "ORGANIZATION", name: "Acme", stateCode: "36", isCustomer: true } });
    const bank = await acc("BANK");
    const inv = await createInvoice({ kind: "SALES", partyId: customer.id, date: d("2026-12-01"), placeOfSupply: "36", lines: [{ description: "Work", quantity: 1, rate: 1000_00, taxRateBps: 0 }] });
    const rv = await recordPayment({ kind: "RECEIPT", date: d("2026-12-02"), partyId: customer.id, amount: 1000_00, bankAccountId: bank.id, allocations: [{ invoiceId: inv.id, amount: 1000_00 }] });
    expect((await db.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("PAID");
    await expect(voidInvoice(inv.id, "x")).rejects.toThrow(/payments/);

    const v = await voidPayment(rv.id, "Entered by mistake");
    expect(v).toMatchObject({ voided: true, number: rv.number });
    expect(v.voidReason).toContain(inv.number);
    expect((await db.journalEntry.findUniqueOrThrow({ where: { id: rv.journalEntryId! } })).voided).toBe(true);
    expect(await db.invoice.findUniqueOrThrow({ where: { id: inv.id } })).toMatchObject({ amountPaid: 0, status: "POSTED" });
    expect(await db.paymentAllocation.count()).toBe(0);
    expect((await trialBalance(d("2027-03-31"))).balanced).toBe(true);

    await voidPayment(rv.id, "again"); // no-op
    await voidInvoice(inv.id, "Cancelled");
    expect((await db.invoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("VOID");
  });
});
