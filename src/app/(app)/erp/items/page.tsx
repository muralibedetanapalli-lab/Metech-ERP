import Link from "next/link";
import { db } from "@/server/db";
import { requireArea } from "@/server/auth/session";
import { can } from "@/lib/permissions";
import { GST_RATES_BPS } from "@/lib/gst";
import { Empty, Money, PageHeader, Panel, Pill, T, td, tdNum } from "@/components/page";
import { ActionForm, Field, NativeSelect, SelectField, SubmitButton } from "@/components/forms";
import { Input } from "@/components/ui/input";
import { adjustStock, saveItem } from "../actions";
import { TENURE_UNITS, tenureLabel } from "@/lib/items";

// The form shows stock fields for goods and the tenure for services, switching with the Type select (no script).
const SERVICE = "[&:has(select[name=kind]_option[value=SERVICE]:checked)_.goods-only]:hidden [&:not(:has(select[name=kind]_option[value=SERVICE]:checked))_.service-only]:hidden";

export const metadata = { title: "Items & inventory" };

export default async function ItemsPage() {
  const user = await requireArea("erp.items");
  const writable = can(user, "erp.items.edit");
  const items = await db.item.findMany({ orderBy: { name: "asc" } });
  const stockValue = items.reduce((s, i) => s + (i.trackStock ? Math.round(i.stock * i.purchasePrice) : 0), 0);
  return (
    <>
      <PageHeader title="Items & inventory" description={<>Goods and services used on invoices. Purchase bills add stock, sales invoices reduce it. Stock value at cost: <Money value={stockValue} /></>} />
      {writable && (
        <div className="mb-6 grid gap-4 lg:grid-cols-3">
          <Panel title="New item" className="lg:col-span-2">
            <ActionForm action={saveItem} className={`grid gap-3 sm:grid-cols-4 ${SERVICE}`}>
              <Field label="SKU" name="sku" required />
              <Field label="Name" name="name" required className="sm:col-span-2" />
              <SelectField label="Type" name="kind" options={[{ value: "GOODS", label: "Goods (stocked)" }, { value: "SERVICE", label: "Service" }]} />
              <Field label="HSN / SAC" name="hsnSac" />
              <Field label="Unit" name="unit" defaultValue="nos" />
              <Field label="Sale price (₹)" name="salePrice" inputMode="decimal" />
              <Field label="Purchase price (₹)" name="purchasePrice" inputMode="decimal" />
              <SelectField label="GST" name="taxRateBps" defaultValue="1800" options={GST_RATES_BPS.map((r) => ({ value: String(r), label: `${r / 100}%` }))} />
              <Field label="Opening stock" name="openingStock" inputMode="decimal" className="goods-only" />
              <Field label="Reorder level" name="reorderLevel" inputMode="decimal" className="goods-only" />
              <Field label="Tenure" name="tenureValue" type="number" min={1} max={120} defaultValue="1" className="service-only" hint="How long one sale lasts, e.g. 1 year" />
              <SelectField
                label="Tenure in"
                name="tenureUnit"
                defaultValue="YEAR"
                className="service-only"
                options={[...Object.entries(TENURE_UNITS).map(([value, label]) => ({ value, label })), { value: "ONE_TIME", label: "One-time (no tenure)" }]}
              />
              <div className="self-end">
                <SubmitButton>Add item</SubmitButton>
              </div>
            </ActionForm>
          </Panel>
          <Panel title="Stock adjustment">
            <ActionForm action={adjustStock} className="grid gap-3">
              <NativeSelect name="itemId" required>
                {items.filter((i) => i.trackStock).map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </NativeSelect>
              <Input name="quantity" inputMode="decimal" placeholder="+10 or -2" required />
              <Input name="reference" placeholder="Reason / reference" />
              <SubmitButton variant="outline">Adjust</SubmitButton>
            </ActionForm>
          </Panel>
        </div>
      )}
      {items.length === 0 ? (
        <Empty>No items yet.</Empty>
      ) : (
        <T head={["SKU", "Name", "HSN/SAC", "GST", <span key="s" className="block text-right">Sale price</span>, <span key="p" className="block text-right">Cost</span>, <span key="q" className="block text-right">Stock</span>]}>
          {items.map((i) => (
            <tr key={i.id}>
              <td className={td}>{i.sku}</td>
              <td className={td}>
                {writable ? (
                  <Link href={`/erp/items/${i.id}`} className="text-primary hover:underline">
                    {i.name}
                  </Link>
                ) : (
                  i.name
                )}{" "}
                {i.kind === "SERVICE" && <Pill>service</Pill>}
                {!i.active && <Pill>inactive</Pill>}
                {tenureLabel(i.tenureValue, i.tenureUnit) && <div className="text-xs text-muted-foreground">Tenure: {tenureLabel(i.tenureValue, i.tenureUnit)}</div>}
              </td>
              <td className={td}>{i.hsnSac ?? "—"}</td>
              <td className={td}>{i.taxRateBps / 100}%</td>
              <td className={tdNum}>
                <Money value={i.salePrice} />
                {tenureLabel(i.tenureValue, i.tenureUnit) && <span className="text-xs text-muted-foreground"> / {tenureLabel(i.tenureValue, i.tenureUnit)}</span>}
              </td>
              <td className={tdNum}>
                <Money value={i.purchasePrice} />
              </td>
              <td className={tdNum}>
                {i.trackStock ? (
                  <span className={i.stock <= i.reorderLevel ? "font-semibold text-destructive" : ""}>
                    {i.stock} {i.unit}
                  </span>
                ) : (
                  "—"
                )}
              </td>
            </tr>
          ))}
        </T>
      )}
    </>
  );
}
