import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requirePage } from "@/server/auth/session";
import { GST_RATES_BPS } from "@/lib/gst";
import { TENURE_UNITS } from "@/lib/items";
import { PageHeader, Panel, Pill } from "@/components/page";
import { ActionForm, Field, SelectField, SubmitButton } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { updateItem } from "../../actions";

export const metadata = { title: "Edit item" };

const rupees = (paise: number) => (paise ? String(paise / 100) : "");

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePage("erp.items.edit");
  const { id } = await params;
  const item = await db.item.findUnique({ where: { id } });
  if (!item) notFound();
  const service = item.kind === "SERVICE";
  return (
    <>
      <PageHeader
        title={item.name}
        description={
          <>
            {item.sku} · {service ? "Service" : "Goods"} {!item.active && <Pill>inactive</Pill>}
          </>
        }
        actions={
          <Button variant="outline" asChild>
            <Link href="/erp/items">Back to items</Link>
          </Button>
        }
      />
      <Panel title="Edit item" className="max-w-3xl">
        <ActionForm action={updateItem} resetOnSuccess={false} className="grid gap-3 sm:grid-cols-4">
          <input type="hidden" name="id" value={item.id} />
          <Field label="SKU" name="sku" required defaultValue={item.sku} />
          <Field label="Name" name="name" required defaultValue={item.name} className="sm:col-span-3" />
          <Field label="HSN / SAC" name="hsnSac" defaultValue={item.hsnSac ?? ""} />
          <Field label="Unit" name="unit" defaultValue={item.unit} />
          <Field label="Sale price (₹)" name="salePrice" inputMode="decimal" defaultValue={rupees(item.salePrice)} />
          <Field label="Purchase price (₹)" name="purchasePrice" inputMode="decimal" defaultValue={rupees(item.purchasePrice)} />
          <SelectField label="GST" name="taxRateBps" defaultValue={String(item.taxRateBps)} options={GST_RATES_BPS.map((r) => ({ value: String(r), label: `${r / 100}%` }))} />
          {service ? (
            <>
              <Field label="Tenure" name="tenureValue" type="number" min={1} max={120} defaultValue={String(item.tenureValue ?? 1)} hint="How long one sale lasts" />
              <SelectField
                label="Tenure in"
                name="tenureUnit"
                defaultValue={item.tenureUnit ?? "ONE_TIME"}
                options={[...Object.entries(TENURE_UNITS).map(([value, label]) => ({ value, label })), { value: "ONE_TIME", label: "One-time (no tenure)" }]}
              />
            </>
          ) : (
            <Field label="Reorder level" name="reorderLevel" inputMode="decimal" defaultValue={String(item.reorderLevel)} hint={`In stock: ${item.stock} ${item.unit} (change it with a stock adjustment)`} />
          )}
          <label className="flex items-center gap-2 self-end pb-2 text-sm sm:col-span-4">
            <input type="checkbox" name="active" defaultChecked={item.active} className="size-4" />
            Active: offer this item on new invoices
          </label>
          <p className="text-xs text-muted-foreground sm:col-span-4">Changes apply to new invoices only; invoices already posted keep their prices and tax.</p>
          <div>
            <SubmitButton>Save changes</SubmitButton>
          </div>
        </ActionForm>
      </Panel>
    </>
  );
}
