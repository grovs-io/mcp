import { describe, it, expect } from "vitest";
import { num, delta, table, val } from "../tools/format-helpers.js";

describe("num", () => {
  it("formats integers with thousands separators", () => expect(num(1234567)).toBe("1,234,567"));
  it("treats null as zero", () => expect(num(null)).toBe("0"));
});

describe("delta", () => {
  it("is empty without a previous value", () => expect(delta(10, null)).toBe(""));
  it("shows a signed percentage", () => expect(delta(120, 100)).toBe("+20.0%"));
  it("shows a drop", () => expect(delta(50, 100)).toBe("-50.0%"));
  it("says new when the previous value was zero", () => expect(delta(5, 0)).toBe("new"));
  it("says 0% when both are zero", () => expect(delta(0, 0)).toBe("0%"));
});

describe("table", () => {
  it("builds a markdown table and escapes pipes and newlines", () => {
    expect(table(["A", "B"], [["x|y", "line1\nline2"]])).toEqual([
      "| A | B |",
      "|---|---|",
      "| x\\|y | line1 line2 |",
    ]);
  });
  it("prints missing cells with val()", () => {
    expect(table(["A"], [[null]])[2]).toBe(`| ${val(null)} |`);
  });
});
