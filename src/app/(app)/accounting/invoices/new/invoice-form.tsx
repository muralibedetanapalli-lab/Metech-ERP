"use client";

import { itemLineText, periodEndIso } from "@/lib/items";
import { centreOptions } from "@/lib/cost-centres";
import { useState } from "react";
import { FileDown, Plus, Trash2 } from "lucide-react";
import { ActionForm, Field, NativeSelect, SelectField, SubmitButton } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GST_RATES_BPS, GST_STATES, computeInvoiceTotals } from "@/lib/gst";
import { formatINR, parseRupees } from "@/lib/money";
import { docLabel, type DocType } from "@/lib/doc-types";
import { saveInvoice } from "../../actions";

interface Line {
  itemId: string;
  description: string;
  hsnSac: string;
  quantity: string;
  rate: string; // rupees as typed
  discount: string;
  taxRateBps: number;
  accountId: string;
  /** Service period (YYYY-MM-DD, both days included); shown when `period` is on. */
  period: boolean;
  periodFrom: string;
  periodTo: string;
}

/** An invoice a credit / debit note can refer to, with its lines for copying. */
export interface SourceInvoice {
  id: string;
  number: string;
  partyId: string;
  date: string;
  placeOfSupply: string;
  total: number;
  /** A Bill of Supply: notes against it carry no GST either. */
  nonGst?: boolean;
  lines: { itemId: string | null; description: string; hsnSac: string | null; quantity: number; rate: number; discount: number; taxRateBps: number; accountId: string; periodFrom: string; periodTo: string }[];
}

const blank = (): Line => ({ itemId: "", description: "", hsnSac: "", quantity: "1", rate: "", discount: "", taxRateBps: 1800, accountId: "", period: false, periodFrom: "", periodTo: "" });
const fromSource = (s: SourceInvoice): Line[] =>
  s.lines.map((l) => ({
    itemId: l.itemId ?? "",
    description: l.description,
    hsnSac: l.hsnSac ?? "",
    quantity: String(l.quantity),
    rate: String(l.rate / 100),
    discount: l.discount ? String(l.discount / 100) : "",
    taxRateBps: l.taxRateBps,
    accountId: l.accountId,
    period: !!l.periodFrom,
    periodFrom: l.periodFrom,
    periodTo: l.periodTo,
  }));
type FormItem = { id: string; name: string; kind?: string; hsnSac: string | null; salePrice: number; purchasePrice: number; taxRateBps: number; tenureValue?: number | null; tenureUnit?: string | null };

const safeRupees = (s: string) => {
  try {
    return parseRupees(s);
  } catch {
    return 0;
  }
};

export function InvoiceForm({
  kind,
  parties,
  accounts,
  items,
  costCentres,
  companyState,
  today,
  defaultPartyId,
  docType = "INVOICE",
  sourceInvoices = [],
  defaultSourceId,
  defaultItemId,
  defaultNonGst = false,
  defaultPeriodFrom,
}: {
  kind: "SALES" | "PURCHASE";
  docType?: DocType;
  sourceInvoices?: SourceInvoice[];
  defaultSourceId?: string;
  /** Start with one line for this item (e.g. billing the next term of a subscription). */
  defaultItemId?: string;
  /** Start as a non-GST bill (e.g. the company has no GSTIN). */
  defaultNonGst?: boolean;
  /** First day of the service period for the default item's line (e.g. the day a subscription is due again). */
  defaultPeriodFrom?: string;
  parties: { id: string; name: string; stateCode: string | null; gstin: string | null }[];
  accounts: { id: string; code: string; name: string }[];
  items: { id: string; sku: string; name: string; kind?: string; hsnSac: string | null; salePrice: number; purchasePrice: number; taxRateBps: number; tenureValue?: number | null; tenureUnit?: string | null }[];
  costCentres: { id: string; code: string; name: string; kind: string }[];
  companyState: string;
  today: string;
  defaultPartyId?: string;
}) {
  const [partyId, setPartyId] = useState(defaultPartyId ?? "");
  const party = parties.find((p) => p.id === partyId);
  const initialSource = sourceInvoices.find((s) => s.id === defaultSourceId);
  const [sourceId, setSourceId] = useState(initialSource?.id ?? "");
  const [pos, setPos] = useState(initialSource?.placeOfSupply ?? party?.stateCode ?? companyState);
  const sales = kind === "SALES";
  // Line fields for an item. A service with a tenure gets a period starting on `from` for one tenure.
  const itemFields = (it: FormItem, from: string): Partial<Line> => {
    const to = periodEndIso(from, it.tenureValue, it.tenureUnit);
    return {
      itemId: it.id,
      description: itemLineText(it),
      hsnSac: it.hsnSac ?? "",
      rate: String((sales ? it.salePrice : it.purchasePrice) / 100),
      taxRateBps: it.taxRateBps,
      ...(to ? { period: true, periodFrom: from, periodTo: to } : {}),
    };
  };
  const [lines, setLines] = useState<Line[]>(() => {
    if (initialSource) return fromSource(initialSource);
    const it = items.find((x) => x.id === defaultItemId);
    return [it ? { ...blank(), ...itemFields(it, defaultPeriodFrom ?? today) } : blank()];
  });
  const note = docType !== "INVOICE";
  const [billOfSupply, setBillOfSupply] = useState(sales && !note && defaultNonGst);
  // Notes follow the bill they adjust.
  const nonGst = sales && (note ? !!sourceInvoices.find((s) => s.id === sourceId)?.nonGst : billOfSupply);
  const partySources = sourceInvoices.filter((s) => s.partyId === partyId);
  const pickSource = (id: string) => {
    setSourceId(id);
    const s = sourceInvoices.find((x) => x.id === id);
    if (s) {
      setPos(s.placeOfSupply);
      setLines(fromSource(s));
    }
  };
  // Sales: supplier = us, place of supply = customer state. Purchases: supplier = vendor, place of supply = us.
  const supplierState = sales ? companyState : (party?.stateCode ?? companyState);
  const placeOfSupply = sales ? pos : companyState;

  const parsed = lines.map((l) => ({ quantity: Number(l.quantity) || 0, rate: safeRupees(l.rate), discount: safeRupees(l.discount), taxRateBps: nonGst ? 0 : l.taxRateBps }));
  const totals = computeInvoiceTotals(parsed, supplierState, placeOfSupply);

  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const pickItem = (i: number, itemId: string) => {
    const it = items.find((x) => x.id === itemId);
    set(i, it ? itemFields(it, lines[i]?.periodFrom || today) : { itemId: "" });
  };
  const hasTenure = (itemId: string) => {
    const it = items.find((x) => x.id === itemId);
    return !!it && !!periodEndIso("2000-01-01", it.tenureValue, it.tenureUnit);
  };
  // Changing the start of a subscription's period moves its end by the item's tenure.
  const setPeriodFrom = (i: number, from: string) => {
    const it = items.find((x) => x.id === lines[i]?.itemId);
    const to = it ? periodEndIso(from, it.tenureValue, it.tenureUnit) : "";
    set(i, to ? { periodFrom: from, periodTo: to } : { periodFrom: from });
  };

  const payload = JSON.stringify({
    kind,
    docType,
    originalInvoiceId: note && sourceId ? sourceId : null,
    partyId,
    placeOfSupply,
    nonGst,
    lines: lines
      .filter((l) => l.description.trim())
      .map((l) => ({
        itemId: l.itemId || null,
        description: l.description,
        hsnSac: l.hsnSac || null,
        quantity: Number(l.quantity) || 0,
        rate: safeRupees(l.rate),
        discount: safeRupees(l.discount),
        taxRateBps: l.taxRateBps,
        accountId: l.accountId || null,
        periodFrom: l.period && l.periodFrom ? l.periodFrom : null,
        periodTo: l.period && l.periodTo ? l.periodTo : null,
      })),
  });

  return (
    <ActionForm action={saveInvoice} resetOnSuccess={false} className="grid gap-4">
      <input type="hidden" name="payload" value={payload} />
      <div className="grid gap-3 rounded-xl border bg-card p-4 md:grid-cols-4">
        <SelectField
          label={sales ? "Customer" : "Vendor"}
          name="partyId"
          value={partyId}
          onChange={(e) => {
            setPartyId(e.target.value);
            setSourceId("");
            const p = parties.find((x) => x.id === e.target.value);
            if (p?.stateCode) setPos(p.stateCode);
          }}
          placeholder="Choose…"
          options={parties.map((p) => ({ value: p.id, label: p.gstin ? `${p.name} (${p.gstin})` : p.name }))}
          className="md:col-span-2"
          required
        />
        <DateInputs today={today} note={note} />
        {note && (
          <>
            <SelectField
              label={`Against ${sales ? "invoice" : "bill"} (optional)`}
              name="originalInvoiceId"
              value={sourceId}
              onChange={(e) => pickSource(e.target.value)}
              placeholder={partyId ? (partySources.length ? "Choose… (copies its lines)" : "No invoices for this party") : "Choose the party first"}
              options={partySources.map((s) => ({ value: s.id, label: `${s.number} · ${s.date} · ${formatINR(s.total)}` }))}
              className="md:col-span-2"
            />
            <Field label="Reason" name="noteReason" placeholder={docType === "CREDIT_NOTE" ? "e.g. goods returned, discount" : "e.g. rate difference, extra charges"} required className="md:col-span-2" />
          </>
        )}
        {sales ? (
          <SelectField label="Place of supply" name="pos" value={pos} onChange={(e) => setPos(e.target.value)} options={Object.entries(GST_STATES).sort(([a], [b]) => a.localeCompare(b)).map(([v, l]) => ({ value: v, label: `${v} · ${l}` }))} />
        ) : (
          <Field label={note ? "Vendor's note no." : "Supplier bill no."} name="vendorRef" />
        )}
        <SelectField label="Project / cost centre" name="costCentreId" placeholder="—" options={centreOptions(costCentres, { common: kind === "PURCHASE" })} />
        <div className="grid gap-1 text-xs text-muted-foreground md:col-span-2 md:self-end">
          {sales && !note && (
            <label className="flex items-center gap-2 text-sm font-medium text-foreground">
              <input type="checkbox" checked={billOfSupply} onChange={(e) => setBillOfSupply(e.target.checked)} />
              Non-GST bill (Bill of Supply)
            </label>
          )}
          {nonGst
            ? note
              ? "Against a Bill of Supply: no GST on this note."
              : "No GST is charged. It is numbered in its own Bill of Supply series and reported as an exempt / non-GST supply."
            : totals.interState
              ? "Inter-state supply: IGST applies."
              : "Intra-state supply: CGST + SGST apply."}
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[1180px] text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="p-2">Item</th>
              <th className="p-2">Description</th>
              <th className="p-2">HSN/SAC</th>
              <th className="p-2 w-20">Qty</th>
              <th className="p-2 w-28">Rate (₹)</th>
              <th className="p-2 w-24">Disc. (₹)</th>
              <th className="p-2 w-24">GST</th>
              <th className="p-2">Account</th>
              <th className="p-2 text-right">Amount</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className="border-t align-top">
                <td className="p-1.5">
                  <NativeSelect value={l.itemId} onChange={(e) => pickItem(i, e.target.value)} className="w-36">
                    <option value="">—</option>
                    {items.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.name}
                      </option>
                    ))}
                  </NativeSelect>
                </td>
                <td className="min-w-72 p-1.5">
                  <Input value={l.description} onChange={(e) => set(i, { description: e.target.value })} placeholder="Description" />
                  {l.period ? (
                    <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                      <label className="grid gap-1">
                        <span className="font-medium">Start date</span>
                        <Input type="date" value={l.periodFrom} onChange={(e) => setPeriodFrom(i, e.target.value)} className="h-8" required />
                      </label>
                      <label className="grid gap-1">
                        <span className="font-medium">End date</span>
                        <Input type="date" value={l.periodTo} min={l.periodFrom || undefined} onChange={(e) => set(i, { periodTo: e.target.value })} className="h-8" required />
                      </label>
                      {hasTenure(l.itemId) ? (
                        <span className="col-span-2 text-muted-foreground">The subscription runs from the start date; the end date follows its tenure.</span>
                      ) : (
                        <button type="button" className="col-span-2 justify-self-start text-muted-foreground hover:text-foreground hover:underline" onClick={() => set(i, { period: false, periodFrom: "", periodTo: "" })}>
                          Remove dates
                        </button>
                      )}
                    </div>
                  ) : (
                    <button type="button" className="mt-1 text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={() => set(i, { period: true, periodFrom: today, periodTo: "" })}>
                      + Start and end date
                    </button>
                  )}
                </td>
                <td className="p-1.5">
                  <Input value={l.hsnSac} onChange={(e) => set(i, { hsnSac: e.target.value })} className="w-24" />
                </td>
                <td className="p-1.5">
                  <Input value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} inputMode="decimal" />
                </td>
                <td className="p-1.5">
                  <Input value={l.rate} onChange={(e) => set(i, { rate: e.target.value })} inputMode="decimal" />
                </td>
                <td className="p-1.5">
                  <Input value={l.discount} onChange={(e) => set(i, { discount: e.target.value })} inputMode="decimal" />
                </td>
                <td className="p-1.5">
                  {nonGst ? (
                    <span className="block px-2 py-2 text-muted-foreground">No GST</span>
                  ) : (
                    <NativeSelect value={l.taxRateBps} onChange={(e) => set(i, { taxRateBps: Number(e.target.value) })}>
                      {GST_RATES_BPS.map((r) => (
                        <option key={r} value={r}>
                          {r / 100}%
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </td>
                <td className="p-1.5">
                  <NativeSelect value={l.accountId} onChange={(e) => set(i, { accountId: e.target.value })} className="w-44">
                    <option value="">Default ({sales ? "Sales" : "Purchases"})</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} · {a.name}
                      </option>
                    ))}
                  </NativeSelect>
                </td>
                <td className="p-2 text-right tabular-nums">{formatINR(totals.lines[i]?.amount ?? 0)}</td>
                <td className="p-1.5">
                  <Button type="button" size="icon-sm" variant="ghost" onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : ls))} aria-label="Remove line">
                    <Trash2 />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="border-t p-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setLines((ls) => [...ls, blank()])}>
            <Plus /> Add line
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid w-full max-w-md gap-1.5">
          <Label htmlFor="notes">Notes / terms</Label>
          <textarea id="notes" name="notesText" className="min-h-20 rounded-md border border-input bg-transparent px-3 py-2 text-sm" />
        </div>
        <dl className="grid min-w-64 grid-cols-2 gap-x-6 gap-y-1 rounded-xl border bg-card p-4 text-sm">
          <dt className="text-muted-foreground">{nonGst ? "Amount" : "Taxable"}</dt>
          <dd className="text-right tabular-nums">{formatINR(totals.taxableAmount)}</dd>
          {nonGst ? null : totals.interState ? (
            <>
              <dt className="text-muted-foreground">IGST</dt>
              <dd className="text-right tabular-nums">{formatINR(totals.igst)}</dd>
            </>
          ) : (
            <>
              <dt className="text-muted-foreground">CGST</dt>
              <dd className="text-right tabular-nums">{formatINR(totals.cgst)}</dd>
              <dt className="text-muted-foreground">SGST</dt>
              <dd className="text-right tabular-nums">{formatINR(totals.sgst)}</dd>
            </>
          )}
          <dt className="font-semibold">Total</dt>
          <dd className="text-right font-semibold tabular-nums">{formatINR(totals.total)}</dd>
        </dl>
      </div>
      <div className="flex flex-wrap gap-2">
        <SubmitButton>Post {note ? docLabel(kind, docType, true).toLowerCase() : sales ? (nonGst ? "bill of supply" : "invoice") : "bill"}</SubmitButton>
        {sales && (
          // Posts, then downloads the PDF straight away. It can still be downloaded later from the invoice.
          <SubmitButton variant="outline" name="then" value="download">
            <FileDown /> Post &amp; download PDF
          </SubmitButton>
        )}
      </div>
    </ActionForm>
  );
}

function DateInputs({ today, note }: { today: string; note: boolean }) {
  return (
    <>
      <Field label="Date" name="date" type="date" defaultValue={today} required />
      {note ? <span className="hidden md:block" /> : <Field label="Due date" name="dueDate" type="date" />}
    </>
  );
}
