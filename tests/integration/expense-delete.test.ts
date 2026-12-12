import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { deleteExpense } from "@/server/accounting/documents";
import { createRenewal, renew } from "@/server/erp/renewals";
import { trialBalance } from "@/server/accounting/reports";
import { acc, resetDb } from "./helpers";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const day = (x: Date) => x.toISOString().slice(0, 10);

async function renewedDomain() {
  const bank = await acc("BANK");
  const r = await createRenewal({ name: "veloft.in", category: "DOMAIN", startDate: d("2025-06-26"), renewalDate: d("2027-06-26"), cycleMonths: 12, amount: 899_00 });
  await renew(r.id, { paidOn: d("2026-12-12"), amount: 899_00, gstRateBps: 1800, bookExpense: true, paidFromId: bank.id });
  const term = await db.renewalEvent.findFirstOrThrow({ where: { renewalId: r.id } });
  return { r, term, expense: await db.expense.findUniqueOrThrow({ where: { id: term.expenseId! } }) };
}

describe("deleting an expense (integration)", () => {
  beforeEach(resetDb);

  it("voids its entry, removes it and undoes the renewal term it paid", async () => {
    const { r, expense } = await renewedDomain();
    expect(day((await db.renewal.findUniqueOrThrow({ where: { id: r.id } })).renewalDate)).toBe("2028-06-26");
    await deleteExpense(expense.id, { reason: "Recorded by mistake", undoRenewal: true });
    expect(await db.expense.count()).toBe(0);
    expect((await db.journalEntry.findUniqueOrThrow({ where: { id: expense.journalEntryId! } })).voided).toBe(true);
    expect(await db.renewalEvent.count()).toBe(0);
    expect(day((await db.renewal.findUniqueOrThrow({ where: { id: r.id } })).renewalDate)).toBe("2027-06-26");
    expect((await trialBalance(d("2027-03-31"))).balanced).toBe(true);
  });

  it("can keep the renewal term and only remove the expense", async () => {
    const { r, term, expense } = await renewedDomain();
    await deleteExpense(expense.id, { reason: "Paid personally" });
    expect(await db.renewalEvent.findUniqueOrThrow({ where: { id: term.id } })).toMatchObject({ expenseId: null });
    expect(day((await db.renewal.findUniqueOrThrow({ where: { id: r.id } })).renewalDate)).toBe("2028-06-26");
  });
});
