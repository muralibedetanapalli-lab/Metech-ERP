import "server-only";
import { subscriptionsFromInvoice, undoSubscriptionsForInvoice } from "@/server/erp/subscriptions";
import { z } from "zod";
import { db, type Tx } from "@/server/db";
import { AppError } from "@/server/errors";
import { computeInvoiceTotals } from "@/lib/gst";
import { nextNumber, postEntry, voidEntry, type LineInput } from "./ledger";
import { systemAccountId } from "./coa";
import { docLabel, docPrefix, docSign } from "@/lib/doc-types";

/** Run inside the caller's transaction when given one (e.g. a project sync), else in a new one. */
const withTx = <T>(tx: Tx | undefined, fn: (tx: Tx) => Promise<T>) => (tx ? fn(tx) : db.$transaction(fn));

// ───────────────────────────── Sales & purchase invoices ─────────────────────────────

export const zInvoiceInput = z.object({
  kind: z.enum(["SALES", "PURCHASE"]),
  docType: z.enum(["INVOICE", "CREDIT_NOTE", "DEBIT_NOTE"]).default("INVOICE"),
  /** Credit / debit notes: the invoice being adjusted (optional, same party and kind). */
  originalInvoiceId: z.string().optional().nullable(),
  noteReason: z.string().trim().max(200).optional().nullable(),
  partyId: z.string().min(1, "Choose a customer or vendor"),
  date: z.coerce.date(),
  dueDate: z.coerce.date().optional().nullable(),
  placeOfSupply: z.string().regex(/^\d{2}$/, "Place of supply must be a 2-digit GST state code"),
  vendorRef: z.string().trim().max(60).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  costCentreId: z.string().optional().nullable(),
  /** Sales only: a non-GST bill (Bill of Supply). No GST is charged on any line; it has its own number series. */
  nonGst: z.boolean().default(false),
  lines: z
    .array(
      z.object({
        itemId: z.string().optional().nullable(),
        description: z.string().trim().min(1, "Line description is required").max(300),
        hsnSac: z.string().trim().max(10).optional().nullable(),
        quantity: z.number().positive(),
        rate: z.number().int().min(0),
        discount: z.number().int().min(0).default(0),
        taxRateBps: z.number().int().min(0).max(2800),
        accountId: z.string().optional().nullable(),
        /** Service period covered by the line (both days included). */
        periodFrom: z.coerce.date().optional().nullable(),
        periodTo: z.coerce.date().optional().nullable(),
      }),
    )
    .min(1, "Add at least one line"),
});
export type InvoiceInput = z.input<typeof zInvoiceInput>;

/**
 * Create and post an invoice, credit note or debit note. GST is split CGST+SGST (same state) or IGST (other state).
 * A credit note posts the invoice entry reversed; when it names an original invoice, it is applied to that
 * invoice's balance straight away (up to what is still due) and any rest stays as open credit for the party.
 */
export async function createInvoice(raw: InvoiceInput, userId?: string, opts: { tx?: Tx; number?: string } = {}) {
  const input = zInvoiceInput.parse(raw);
  return withTx(opts.tx, async (tx) => {
    // Notes follow the bill they adjust: a note against a Bill of Supply carries no GST either.
    const againstNonGst = input.originalInvoiceId ? (await tx.invoice.findUnique({ where: { id: input.originalInvoiceId }, select: { nonGst: true } }))?.nonGst : false;
    if (input.kind === "PURCHASE" && input.nonGst) throw new AppError(400, "NON_GST_PURCHASE", "Non-GST applies to sales bills; for a supplier who charged no GST, use 0% on the lines");
    if (input.docType !== "INVOICE" && input.originalInvoiceId) input.nonGst = !!againstNonGst;
    if (input.nonGst) input.lines = input.lines.map((l) => ({ ...l, taxRateBps: 0 }));
    for (const l of input.lines) {
      if (!l.periodFrom !== !l.periodTo) throw new AppError(400, "PERIOD", `Give both the from and to dates of the service period for "${l.description}"`);
      if (l.periodFrom && l.periodTo && l.periodTo < l.periodFrom) throw new AppError(400, "PERIOD", `The service period of "${l.description}" ends before it starts`);
    }
    const company = await tx.companySettings.upsert({ where: { id: "company" }, create: {}, update: {} });
    const party = await tx.party.findUniqueOrThrow({ where: { id: input.partyId } });
    const sales = input.kind === "SALES";
    // Purchases: the supplier is the other party, so compare their state with ours (place of supply).
    const supplierState = sales ? company.stateCode : (party.stateCode ?? company.stateCode);
    const totals = computeInvoiceTotals(input.lines, supplierState, input.placeOfSupply);
    const label = docLabel(input.kind, input.docType, true);
    if (totals.total <= 0) throw new AppError(400, "ZERO_INVOICE", `${label} total must be more than zero`);
    const note = input.docType !== "INVOICE";
    if (!note && (input.originalInvoiceId || input.noteReason)) throw new AppError(400, "NOT_A_NOTE", "Only credit and debit notes refer to an original invoice");
    if (note && !input.noteReason) throw new AppError(400, "NOTE_REASON", "Give a reason for the note (e.g. goods returned, discount, rate difference)");
    const original = input.originalInvoiceId ? await tx.invoice.findUniqueOrThrow({ where: { id: input.originalInvoiceId } }) : null;
    if (original) {
      if (original.partyId !== party.id) throw new AppError(400, "WRONG_PARTY", `Invoice ${original.number} belongs to another party`);
      if (original.kind !== input.kind || original.docType !== "INVOICE") throw new AppError(400, "WRONG_KIND", `${original.number} is not a ${input.kind === "SALES" ? "sales invoice" : "purchase bill"}`);
      if (original.status === "VOID") throw new AppError(400, "VOID_INVOICE", `Invoice ${original.number} is void`);
      if (input.date < original.date) throw new AppError(400, "NOTE_BEFORE_INVOICE", `The note cannot be dated before invoice ${original.number}`);
    }

    const defaultAccount = await systemAccountId(tx, sales ? "SALES" : "PURCHASES");
    // A project app that issues its own GST invoices keeps its own numbers (its own series).
    if (opts.number && (await tx.invoice.findUnique({ where: { kind_number: { kind: input.kind, number: opts.number } }, select: { id: true } })))
      throw new AppError(409, "DUPLICATE_NUMBER", `Number ${opts.number} is already used`);
    const number = opts.number ?? (await nextNumber(tx, docPrefix(input.kind, input.docType, company.invoicePrefix, input.nonGst, company.billOfSupplyPrefix), input.date));
    const invoice = await tx.invoice.create({
      data: {
        kind: input.kind,
        docType: input.docType,
        originalInvoiceId: original?.id ?? null,
        noteReason: note ? input.noteReason : null,
        costCentreId: input.costCentreId || null,
        nonGst: input.nonGst,
        number,
        partyId: party.id,
        date: input.date,
        dueDate: input.dueDate ?? null,
        placeOfSupply: input.placeOfSupply,
        status: "POSTED",
        taxableAmount: totals.taxableAmount,
        cgst: totals.cgst,
        sgst: totals.sgst,
        igst: totals.igst,
        total: totals.total,
        vendorRef: input.vendorRef ?? null,
        notes: input.notes ?? null,
        lines: {
          create: input.lines.map((l, i) => ({
            itemId: l.itemId || null,
            description: l.description,
            hsnSac: l.hsnSac || null,
            quantity: l.quantity,
            rate: l.rate,
            discount: l.discount,
            taxRateBps: l.taxRateBps,
            accountId: l.accountId || defaultAccount,
            sortOrder: i,
            periodFrom: l.periodFrom ?? null,
            periodTo: l.periodTo ?? null,
            ...totals.lines[i],
          })),
        },
      },
      include: { lines: true },
    });

    // Sales:    Dr Receivable total | Cr income (taxable per line) | Cr Output GST
    // Purchase: Dr expense (taxable per line) | Dr Input GST | Cr Payable total
    // Credit notes post the same lines with the opposite sign.
    const sign = (sales ? -1 : 1) * docSign(input.docType);
    const lines: LineInput[] = [
      { key: sales ? "RECEIVABLE" : "PAYABLE", amount: -sign * totals.total, partyId: party.id },
      ...invoice.lines.map((l) => ({ accountId: l.accountId, amount: sign * l.taxable, partyId: party.id, costCentreId: input.costCentreId ?? null, memo: l.description })),
      { key: sales ? "OUTPUT_CGST" : "INPUT_CGST", amount: sign * totals.cgst },
      { key: sales ? "OUTPUT_SGST" : "INPUT_SGST", amount: sign * totals.sgst },
      { key: sales ? "OUTPUT_IGST" : "INPUT_IGST", amount: sign * totals.igst },
    ];
    const { entry } = await postEntry(tx, {
      date: input.date,
      narration: `${note ? `${sales ? "Sales" : "Purchase"} ${label.toLowerCase()}` : sales ? "Sales invoice" : "Purchase bill"} ${number} — ${party.name}${original ? ` (against ${original.number})` : ""}`,
      source: sales ? "SALES_INVOICE" : "PURCHASE_INVOICE",
      sourceRef: `invoice:${invoice.id}`,
      createdById: userId,
      lines,
    });
    await tx.invoice.update({ where: { id: invoice.id }, data: { journalEntryId: entry.id } });

    // Stock for tracked items: purchases add, sales remove; credit notes are returns, so the other way round.
    for (const l of invoice.lines) {
      if (!l.itemId) continue;
      const item = await tx.item.findUnique({ where: { id: l.itemId } });
      if (!item?.trackStock) continue;
      const qty = (sales ? -l.quantity : l.quantity) * docSign(input.docType);
      const reason = input.docType === "CREDIT_NOTE" ? (sales ? "SALES_RETURN" : "PURCHASE_RETURN") : sales ? "SALE" : "PURCHASE";
      await tx.item.update({ where: { id: item.id }, data: { stock: { increment: qty } } });
      await tx.stockMovement.create({ data: { itemId: item.id, date: input.date, quantity: qty, reason, reference: number } });
    }
    // A credit note against an invoice settles that invoice first.
    if (original && input.docType === "CREDIT_NOTE") {
      const apply = Math.min(original.total - original.amountPaid, totals.total);
      if (apply > 0) {
        const paid = original.amountPaid + apply;
        await tx.invoice.update({ where: { id: original.id }, data: { amountPaid: paid, status: paid >= original.total ? "PAID" : "PARTIAL" } });
        await tx.invoice.update({ where: { id: invoice.id }, data: { amountPaid: apply, status: apply >= totals.total ? "PAID" : "PARTIAL" } });
      }
    }
    // Subscription services (items with a tenure) start or extend the customer's subscription renewal.
    if (sales && input.docType === "INVOICE") await subscriptionsFromInvoice(tx, invoice.id);
    if (sales && !party.isCustomer) await tx.party.update({ where: { id: party.id }, data: { isCustomer: true } });
    if (!sales && !party.isVendor) await tx.party.update({ where: { id: party.id }, data: { isVendor: true } });
    return invoice;
  });
}

export async function voidInvoice(invoiceId: string, reason: string, txIn?: Tx) {
  return withTx(txIn, async (tx) => {
    const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { allocations: true, lines: true, adjustments: { where: { status: { not: "VOID" } } } } });
    if (inv.status === "VOID") return inv;
    if (inv.allocations.length) throw new AppError(409, "HAS_PAYMENTS", "Void the payments against this invoice first");
    if (inv.adjustments.length) throw new AppError(409, "HAS_NOTES", `Void the credit / debit notes against this invoice first (${inv.adjustments.map((n) => n.number).join(", ")})`);
    if (inv.kind === "SALES" && inv.docType === "INVOICE") await undoSubscriptionsForInvoice(tx, inv.id, inv.number);
    if (inv.journalEntryId) await voidEntry(tx, inv.journalEntryId, reason);
    for (const l of inv.lines) {
      if (!l.itemId) continue;
      const item = await tx.item.findUnique({ where: { id: l.itemId } });
      if (!item?.trackStock) continue;
      const qty = (inv.kind === "SALES" ? l.quantity : -l.quantity) * docSign(inv.docType);
      await tx.item.update({ where: { id: item.id }, data: { stock: { increment: qty } } });
      await tx.stockMovement.create({ data: { itemId: item.id, quantity: qty, reason: "ADJUSTMENT", reference: `Void ${inv.number}` } });
    }
    // Undo a credit note's application to its original invoice.
    if (inv.docType === "CREDIT_NOTE" && inv.originalInvoiceId && inv.amountPaid > 0) {
      const orig = await tx.invoice.findUniqueOrThrow({ where: { id: inv.originalInvoiceId } });
      const paid = Math.max(0, orig.amountPaid - inv.amountPaid);
      await tx.invoice.update({ where: { id: orig.id }, data: { amountPaid: paid, status: paid <= 0 ? "POSTED" : paid >= orig.total ? "PAID" : "PARTIAL" } });
    }
    return tx.invoice.update({ where: { id: inv.id }, data: { status: "VOID" } });
  });
}

// ───────────────────────────── Receipts & payments ─────────────────────────────

export const zPaymentInput = z.object({
  kind: z.enum(["RECEIPT", "PAYMENT"]),
  date: z.coerce.date(),
  partyId: z.string().optional().nullable(),
  amount: z.number().int().positive("Amount must be more than zero"),
  bankAccountId: z.string().min(1, "Choose a bank or cash account"),
  /** Counter account when not settling a party balance (e.g. capital introduced, bank charges). */
  counterAccountId: z.string().optional().nullable(),
  mode: z.string().default("BANK"),
  reference: z.string().trim().max(80).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  allocations: z.array(z.object({ invoiceId: z.string(), amount: z.number().int().positive() })).default([]),
});
export type PaymentInput = z.input<typeof zPaymentInput>;

/**
 * Receipt: Dr bank / Cr receivable (party). Payment: Dr payable (party) / Cr bank.
 * Allocations mark invoices PARTIAL or PAID; any unallocated amount stays on the party as an advance.
 */
export async function recordPayment(raw: PaymentInput, userId?: string, txIn?: Tx) {
  const input = zPaymentInput.parse(raw);
  return withTx(txIn, async (tx) => {
    const receipt = input.kind === "RECEIPT";
    if (!input.partyId && !input.counterAccountId) throw new AppError(400, "NO_COUNTERPARTY", "Choose a party or a counter account");
    const allocated = input.allocations.reduce((s, a) => s + a.amount, 0);
    if (allocated > input.amount) throw new AppError(400, "OVER_ALLOCATED", "Allocated more than the payment amount");
    for (const a of input.allocations) {
      const inv = await tx.invoice.findUniqueOrThrow({ where: { id: a.invoiceId } });
      if (inv.partyId !== input.partyId) throw new AppError(400, "WRONG_PARTY", `Invoice ${inv.number} belongs to another party`);
      if (inv.kind !== (receipt ? "SALES" : "PURCHASE")) throw new AppError(400, "WRONG_KIND", `Invoice ${inv.number} cannot be settled by this ${receipt ? "receipt" : "payment"}`);
      if (inv.status === "VOID") throw new AppError(400, "VOID_INVOICE", `Invoice ${inv.number} is void`);
      if (inv.docType === "CREDIT_NOTE") throw new AppError(400, "CREDIT_NOTE", `${inv.number} is a credit note; it reduces what is due and cannot take a ${receipt ? "receipt" : "payment"}`);
      if (a.amount > inv.total - inv.amountPaid) throw new AppError(400, "OVERPAID", `Only ${(inv.total - inv.amountPaid) / 100} is due on ${inv.number}`);
    }
    const number = await nextNumber(tx, receipt ? "RV" : "PV", input.date);
    const party = input.partyId ? await tx.party.findUniqueOrThrow({ where: { id: input.partyId } }) : null;
    const sign = receipt ? 1 : -1;
    const counter: LineInput = input.counterAccountId
      ? { accountId: input.counterAccountId, amount: -sign * input.amount, partyId: party?.id ?? null }
      : { key: receipt ? "RECEIVABLE" : "PAYABLE", amount: -sign * input.amount, partyId: party!.id };
    const { entry } = await postEntry(tx, {
      date: input.date,
      narration: `${receipt ? "Receipt" : "Payment"} ${number}${party ? ` — ${party.name}` : ""}${input.reference ? ` (${input.reference})` : ""}`,
      source: receipt ? "RECEIPT" : "PAYMENT",
      sourceRef: `payment:${number}`,
      createdById: userId,
      lines: [{ accountId: input.bankAccountId, amount: sign * input.amount, memo: input.reference ?? null }, counter],
    });
    const payment = await tx.payment.create({
      data: {
        kind: input.kind,
        number,
        date: input.date,
        partyId: party?.id ?? null,
        amount: input.amount,
        bankAccountId: input.bankAccountId,
        mode: input.mode,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
        journalEntryId: entry.id,
        allocations: { create: input.allocations },
      },
    });
    for (const a of input.allocations) {
      const inv = await tx.invoice.update({ where: { id: a.invoiceId }, data: { amountPaid: { increment: a.amount } } });
      await tx.invoice.update({ where: { id: inv.id }, data: { status: inv.amountPaid >= inv.total ? "PAID" : "PARTIAL" } });
    }
    return payment;
  });
}

/**
 * Void a receipt or payment: its journal entry is voided and every invoice it settled gets that amount back as due.
 * The allocations are removed (the invoices can then be voided too); the number stays used.
 */
export async function voidPayment(paymentId: string, reason: string, txIn?: Tx) {
  return withTx(txIn, async (tx) => {
    const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { allocations: true } });
    if (p.voided) return p;
    if (p.journalEntryId) await voidEntry(tx, p.journalEntryId, reason);
    for (const a of p.allocations) {
      const inv = await tx.invoice.findUniqueOrThrow({ where: { id: a.invoiceId } });
      const paid = Math.max(0, inv.amountPaid - a.amount);
      await tx.invoice.update({ where: { id: inv.id }, data: { amountPaid: paid, ...(inv.status === "VOID" ? {} : { status: paid <= 0 ? "POSTED" : paid >= inv.total ? "PAID" : "PARTIAL" }) } });
    }
    await tx.paymentAllocation.deleteMany({ where: { paymentId: p.id } });
    const note = p.allocations.length ? ` Settled before: ${(await tx.invoice.findMany({ where: { id: { in: p.allocations.map((a) => a.invoiceId) } }, select: { number: true } })).map((i) => i.number).join(", ")}.` : "";
    return tx.payment.update({ where: { id: p.id }, data: { voided: true, voidReason: `${reason.slice(0, 250)}${note}`.slice(0, 500) } });
  });
}

// ───────────────────────────── Expenses ─────────────────────────────

export const zExpenseInput = z.object({
  date: z.coerce.date(),
  accountId: z.string().min(1, "Choose an expense account"),
  paidFromId: z.string().min(1, "Choose the bank or cash account it was paid from"),
  partyId: z.string().optional().nullable(),
  costCentreId: z.string().optional().nullable(),
  amount: z.number().int().positive(),
  gstRateBps: z.number().int().min(0).max(2800).default(0),
  interState: z.boolean().default(false),
  description: z.string().trim().min(1).max(300),
  reference: z.string().trim().max(80).optional().nullable(),
});
export type ExpenseInput = z.input<typeof zExpenseInput>;

type ParsedExpense = z.output<typeof zExpenseInput>;

const expenseGst = (input: ParsedExpense) => Math.round((input.amount * input.gstRateBps) / 10_000);

/** Dr expense (+ input GST) / Cr bank or cash, for one expense row. */
async function postExpenseEntry(tx: Tx, expenseId: string, input: ParsedExpense, userId?: string) {
  const gst = expenseGst(input);
  const half = Math.floor(gst / 2);
  const { entry } = await postEntry(tx, {
    date: input.date,
    narration: `Expense — ${input.description}`,
    source: "EXPENSE",
    sourceRef: `expense:${expenseId}`,
    createdById: userId,
    lines: [
      { accountId: input.accountId, amount: input.amount, partyId: input.partyId || null, costCentreId: input.costCentreId || null, memo: input.description },
      ...(input.interState ? [{ key: "INPUT_IGST" as const, amount: gst }] : [{ key: "INPUT_CGST" as const, amount: half }, { key: "INPUT_SGST" as const, amount: gst - half }]),
      { accountId: input.paidFromId, amount: -(input.amount + gst), memo: input.reference ?? null },
    ],
  });
  return entry;
}

const expenseData = (input: ParsedExpense) => ({
  ...input,
  partyId: input.partyId || null,
  costCentreId: input.costCentreId || null,
  gstAmount: expenseGst(input),
  reference: input.reference ?? null,
});

/** Dr expense (+ input GST) / Cr bank or cash. */
export async function recordExpense(raw: ExpenseInput, userId?: string, txIn?: Tx) {
  const input = zExpenseInput.parse(raw);
  return withTx(txIn, async (tx) => {
    const expense = await tx.expense.create({ data: expenseData(input) });
    const entry = await postExpenseEntry(tx, expense.id, input, userId);
    return tx.expense.update({ where: { id: expense.id }, data: { journalEntryId: entry.id } });
  });
}

/**
 * Change an expense. Its old journal entry is voided (kept for the audit trail) and a corrected one is posted.
 * Expenses that came from a project app's feed must be changed in that app; a renewal linked to the expense
 * gets the new amount.
 */
export async function updateExpense(id: string, raw: ExpenseInput, userId?: string, txIn?: Tx) {
  const input = zExpenseInput.parse(raw);
  return withTx(txIn, async (tx) => {
    const current = await tx.expense.findUnique({ where: { id } });
    if (!current) throw new AppError(404, "NOT_FOUND", "Expense not found");
    const synced = await tx.syncEvent.findFirst({ where: { result: `expense:${id}` }, select: { projectId: true } });
    if (synced) throw new AppError(409, "SYNCED", "This expense came from a project app's feed; change it in that app");
    if (current.journalEntryId) {
      await voidEntry(tx, current.journalEntryId, "Expense edited");
      // Free the expense's source reference for the corrected entry; the voided one keeps a dated copy.
      await tx.journalEntry.update({ where: { id: current.journalEntryId }, data: { sourceRef: `expense:${id}:edited:${Date.now()}` } });
    }
    const entry = await postExpenseEntry(tx, id, input, userId);
    const expense = await tx.expense.update({ where: { id }, data: { ...expenseData(input), journalEntryId: entry.id } });
    await tx.renewalEvent.updateMany({ where: { expenseId: id }, data: { amount: expense.amount, gstAmount: expense.gstAmount } });
    return expense;
  });
}

/**
 * Delete an expense: its journal entry is voided (kept for the audit trail) and the expense row removed.
 * When it paid a renewal term, either undo that term too (`undoRenewal`: only the latest term; the renewal date
 * goes back to where the term started) or keep the term and just drop the link to the expense.
 */
export async function deleteExpense(id: string, opts: { reason: string; undoRenewal?: boolean }, txIn?: Tx) {
  return withTx(txIn, async (tx) => {
    const e = await tx.expense.findUniqueOrThrow({ where: { id } });
    if (await tx.syncEvent.findFirst({ where: { result: `expense:${id}` }, select: { eventId: true } })) {
      throw new AppError(409, "SYNCED", "This expense came from a project app's feed; remove it in that app");
    }
    const terms = await tx.renewalEvent.findMany({ where: { expenseId: id }, include: { renewal: { include: { history: { orderBy: { periodTo: "desc" }, take: 1 } } } } });
    for (const t of terms) {
      if (opts.undoRenewal) {
        if (t.renewal.history[0]?.id !== t.id) throw new AppError(409, "LATER_TERM", `"${t.renewal.name}" has a later renewal; undo that one first`);
        await tx.renewalEvent.delete({ where: { id: t.id } });
        await tx.renewal.update({ where: { id: t.renewalId }, data: { renewalDate: t.periodFrom } });
      } else {
        await tx.renewalEvent.update({ where: { id: t.id }, data: { expenseId: null } });
      }
    }
    if (e.journalEntryId) await voidEntry(tx, e.journalEntryId, `Expense deleted: ${opts.reason}`);
    await tx.expense.delete({ where: { id } });
    return e;
  });
}
