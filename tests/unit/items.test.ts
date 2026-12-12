import { describe, expect, it } from "vitest";
import { itemLineText, parseTenure, periodEndIso, periodText, tenureLabel } from "@/lib/items";

describe("service tenure", () => {
  it("labels tenures", () => {
    expect(tenureLabel(1, "YEAR")).toBe("1 year");
    expect(tenureLabel(6, "MONTH")).toBe("6 months");
    expect(tenureLabel(null, "YEAR")).toBeNull();
    expect(itemLineText({ name: "CRM licence", tenureValue: 1, tenureUnit: "YEAR" })).toBe("CRM licence (1 year)");
    expect(itemLineText({ name: "Laptop" })).toBe("Laptop");
  });

  it("only services have a tenure, within limits", () => {
    expect(parseTenure("SERVICE", "1", "YEAR")).toEqual({ tenureValue: 1, tenureUnit: "YEAR" });
    expect(parseTenure("SERVICE", "3", "MONTH")).toEqual({ tenureValue: 3, tenureUnit: "MONTH" });
    expect(parseTenure("SERVICE", "5", "ONE_TIME")).toEqual({ tenureValue: null, tenureUnit: null });
    expect(parseTenure("GOODS", "1", "YEAR")).toEqual({ tenureValue: null, tenureUnit: null });
    expect(() => parseTenure("SERVICE", "0", "MONTH")).toThrow(/1 to 120/);
    expect(() => parseTenure("SERVICE", "11", "YEAR")).toThrow(/1 to 10/);
    expect(() => parseTenure("SERVICE", "1.5", "YEAR")).toThrow();
  });

  it("works out a service period's last day and prints it", () => {
    expect(periodEndIso("2026-12-01", 1, "YEAR")).toBe("2027-11-30");
    expect(periodEndIso("2026-01-31", 1, "MONTH")).toBe("2026-02-27");
    expect(periodEndIso("2026-12-12", 6, "MONTH")).toBe("2027-06-11");
    expect(periodEndIso("2026-12-01", null, null)).toBe("");
    expect(periodText(new Date("2026-12-01T00:00:00Z"), "2027-11-30")).toBe("01 Dec 2026 to 30 Nov 2027");
    expect(periodText(null, null)).toBeNull();
  });
});
