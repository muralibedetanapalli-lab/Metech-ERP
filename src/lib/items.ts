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

/** Read and check the tenure fields of the item form. */
export function parseTenure(kind: string, value: string | null, unit: string | null): { tenureValue: number | null; tenureUnit: TenureUnit | null } {
  if (kind !== "SERVICE" || !unit || unit === "ONE_TIME") return { tenureValue: null, tenureUnit: null };
  if (unit !== "YEAR" && unit !== "MONTH") throw new Error("Choose years or months for the tenure");
  const n = Number(value ?? "1");
  if (!Number.isInteger(n) || n < 1 || n > (unit === "YEAR" ? 10 : 120)) throw new Error(unit === "YEAR" ? "Tenure must be 1 to 10 years" : "Tenure must be 1 to 120 months");
  return { tenureValue: n, tenureUnit: unit };
}
