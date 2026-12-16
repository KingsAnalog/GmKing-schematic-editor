import { describe, expect, it } from "vitest";
import { formatAnalysisTex } from "../../../src/schematic/analysis/analysisTex";
import { summarizeTransfer } from "../../../src/schematic/analysis/transferSummary";

function summary(expression: string) {
  const result = summarizeTransfer(expression, formatAnalysisTex);
  expect(result, expression).toBeDefined();
  return result!;
}

describe("transfer summary readability", () => {
  it("does not render a constant unity denominator", () => {
    for (const [expression, compact] of [
      ["s*R1*C1", "s\\,R_{1}\\,C_{1}"],
      ["s", "s"],
      ["1+s", "1 + s"],
      ["2+2*s", "2 + 2\\,s"]
    ] as const) {
      const display = summary(expression);
      expect(display.compactTex, expression).toBe(compact);
      expect(display.expandedTex, expression).toBe(compact);
    }
  });

  it("groups repeated quadratic factors and omits a unity gain prefix", () => {
    expect(summary("1/(1+2*s+s^2)").compactTex).toBe("\\frac{1}{\\left(1 + s\\right)^{2}}");
    expect(summary("(1+s*R1*C1)^2/(1+s*R1*C1)").compactTex).toBe("1 + s\\,R_{1}\\,C_{1}");
    expect(summary("(s^3+3*s^2+3*s+1)/(s+1)").compactTex).toBe("\\left(1 + s\\right)^{2}");
  });

  it("keeps exact numeric cancellation results compact", () => {
    expect(summary("(2+2*s)/(1+s)").compactTex).toBe("2");
    expect(summary("(2+2*s)/(4+4*s)").compactTex).toBe("\\frac{1}{2}");
    expect(summary("(s+1)*(s+2)/((s+1)*(s+3))").compactTex).toBe("\\frac{2 + s}{3 + s}");
  });

  it("factors rational quadratics only when both coefficients match exactly", () => {
    const result = summary("1/(1+3*s+2*s^2)");
    expect(result.compactTex).toBe("\\frac{1}{\\left(1 + s\\right)\\left(1 + 2\\,s\\right)}");
    expect(result.denominator.coefficients).toEqual(["1", "3", "2"]);
    expect(summary("1/(1+3*s+s^2)").compactTex).toBe("\\frac{1}{1 + 3\\,s + s^{2}}");
  });

  it("cancels the shared multiplicity of a symbolic factor", () => {
    const result = summary("(s^3+3*R*s^2+3*R^2*s+R^3)*(s+X)/((s+R)^2*(s+Y))");
    expect(result.numerator.coefficients).toEqual(["R*X", "R+X", "1"]);
    expect(result.denominator.coefficients).toEqual(["Y", "1"]);
    expect(summary("(s^3+3*R*s^2+3*R^2*s+R^3)/(s+R)").denominator.coefficients).toEqual(["1"]);
  });

  it("refuses reserved names before simplifying a fraction", () => {
    expect(summarizeTransfer("(A+B)*(C+D)/((A+B)*(C+E))", formatAnalysisTex)).toBeUndefined();
    expect(summary("(A+B)*(C+D)/((A+B)*(C+E1))").denominator.coefficients).toEqual(["C+E1"]);
  });

  it("orders a scalar gain before resistance factors", () => {
    expect(formatAnalysisTex("A*RB")).toBe("A\\,R_{B}");
  });
});
