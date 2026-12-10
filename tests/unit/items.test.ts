import { describe, expect, it } from "vitest";
import { itemLineText, parseTenure, tenureLabel } from "@/lib/items";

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
});
