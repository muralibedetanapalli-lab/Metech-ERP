import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { createInvoice } from "@/server/accounting/documents";
import { gstr1ForMonth } from "@/server/accounting/gstr1";
import { trialBalance } from "@/server/accounting/reports";
import { resetDb } from "./helpers";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("non-GST bills (Bill of Supply)", () => {
  beforeEach(resetDb);

  it("charges no GST, uses its own series, and is reported as an exempt supply", async () => {
    const shop = await db.party.create({ data: { kind: "ORGANIZATION", name: "Corner Kirana", stateCode: "36", isCustomer: true } });
    const line = { description: "Billing app setup", hsnSac: "998314", quantity: 1, rate: 2_000_00, discount: 0, taxRateBps: 1800 };
    const taxed = await createInvoice({ kind: "SALES", partyId: shop.id, date: d("2026-12-05"), placeOfSupply: "36", lines: [line] });
    const bos = await createInvoice({ kind: "SALES", partyId: shop.id, date: d("2026-12-06"), placeOfSupply: "36", nonGst: true, lines: [line] });
    expect(taxed).toMatchObject({ nonGst: false, total: 2_360_00 });
    expect(bos).toMatchObject({ nonGst: true, cgst: 0, sgst: 0, igst: 0, total: 2_000_00 });
    expect(bos.number).toMatch(/^BOS\//);
    expect((await db.invoiceLine.findFirstOrThrow({ where: { invoiceId: bos.id } })).taxRateBps).toBe(0);

    // A credit note against it carries no GST either, whatever the lines say.
    const cn = await createInvoice({ kind: "SALES", docType: "CREDIT_NOTE", originalInvoiceId: bos.id, noteReason: "discount", partyId: shop.id, date: d("2026-12-07"), placeOfSupply: "36", lines: [{ ...line, rate: 500_00 }] });
    expect(cn).toMatchObject({ nonGst: true, cgst: 0, total: 500_00 });

    await expect(createInvoice({ kind: "PURCHASE", partyId: shop.id, date: d("2026-12-06"), placeOfSupply: "36", nonGst: true, lines: [line] })).rejects.toThrow(/sales bills/);
    expect((await trialBalance(new Date("2026-12-31T23:59:59Z"))).balanced).toBe(true);

    const g = await gstr1ForMonth("2026-12");
    expect(g.json.nil).toEqual({ inv: [{ sply_ty: "INTRAB2C", expt_amt: 1500, nil_amt: 0, ngsup_amt: 0 }] });
    expect((g.json.b2cs as { txval: number }[]).reduce((s, r) => s + r.txval, 0)).toBe(2000);
    const inv = (g.json.doc_issue as { doc_det: { doc_num: number; docs: { from: string }[] }[] }).doc_det.find((x) => x.doc_num === 1)!;
    expect(inv.docs.map((x) => x.from.split("/")[0]).sort()).toEqual(["BOS", "MS"]);
  });
});
