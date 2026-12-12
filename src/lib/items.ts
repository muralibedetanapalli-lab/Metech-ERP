import { addMonths } from "@/lib/renewals";

/** Tenure of a service sold for a period, e.g. a software subscription. */
export const TENURE_UNITS = { YEAR: "Year(s)", MONTH: "Month(s)" } as const;
export type TenureUnit = keyof typeof TENURE_UNITS;

/** "1 year", "6 months"; null when the item has no tenure. */
export function tenureLabel(value: number | null | undefined, unit: string | null | undefined): string | null {
  if (!value || (unit !== "YEAR" && unit !== "MONTH")) return null;
  const word = unit === "YEAR" ? "year" : "month";
  return `${value} ${word}${value === 1 ? "" : "s"}`;
}

/** Invoice line text for an item: services with a tenure say for how long, e.g. "CRM licence (1 year)". */
export const itemLineText = (i: { name: string; tenureValue?: number | null; tenureUnit?: string | null }) => {
  const t = tenureLabel(i.tenureValue, i.tenureUnit);
  return t ? `${i.name} (${t})` : i.name;
};

/** Last day (inclusive) of a service period that starts on `fromIso` and lasts the item's tenure, e.g. 2026-12-01 + 1 year → 2027-11-30. */
export function periodEndIso(fromIso: string, tenureValue: number | null | undefined, tenureUnit: string | null | undefined): string {
  const months = !tenureValue ? 0 : tenureUnit === "YEAR" ? tenureValue * 12 : tenureUnit === "MONTH" ? tenureValue : 0;
  if (!months || !/^\d{4}-\d{2}-\d{2}$/.test(fromIso)) return "";
  const end = addMonths(new Date(`${fromIso}T00:00:00.000Z`), months);
  return new Date(end.getTime() - 86_400_000).toISOString().slice(0, 10);
}

/** "01 Dec 2026 to 30 Nov 2027" for a line's service period. */
export function periodText(from: Date | string | null | undefined, to: Date | string | null | undefined): string | null {
  if (!from || !to) return null;
  const f = (d: Date | string) => new Date(typeof d === "string" ? `${d.slice(0, 10)}T00:00:00.000Z` : d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
  return `${f(from)} to ${f(to)}`;
}

/** Read and check the tenure fields of the item form. */
export function parseTenure(kind: string, value: string | null, unit: string | null): { tenureValue: number | null; tenureUnit: TenureUnit | null } {
  if (kind !== "SERVICE" || !unit || unit === "ONE_TIME") return { tenureValue: null, tenureUnit: null };
  if (unit !== "YEAR" && unit !== "MONTH") throw new Error("Choose years or months for the tenure");
  const n = Number(value ?? "1");
  if (!Number.isInteger(n) || n < 1 || n > (unit === "YEAR" ? 10 : 120)) throw new Error(unit === "YEAR" ? "Tenure must be 1 to 10 years" : "Tenure must be 1 to 120 months");
  return { tenureValue: n, tenureUnit: unit };
}
