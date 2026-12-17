import { readFileSync } from "node:fs";
import nerdamer from "nerdamer/all";
import { describe, expect, it } from "vitest";
import { analyzeSchematic } from "../../../src/schematic/analysis/analysis";
import { formatAnalysisTex } from "../../../src/schematic/analysis/analysisTex";
import { exactRationalPolynomial } from "../../../src/schematic/analysis/rationalPolynomial";
import { parseSchematicDocumentFile } from "../../../src/schematic/schematicDocumentFile";
import type { AnalysisPolynomial, AnalysisPortSelection } from "../../../src/schematic/types";
import { differentialCases } from "./symbolicDifferentialCases";

interface SymbolicCase {
  name: string;
  numerator: string[];
  denominator: string[];
  smallSignal?: AnalysisPortSelection["smallSignal"];
}

const amplifiers: SymbolicCase[] = (["nmos", "pmos", "npn", "pnp"] as const).flatMap(type => {
  const isBjt = type === "npn" || type === "pnp";
  const ref = isBjt ? "Q1" : "M1";
  const gm = "gm_" + ref;
  const ro = "ro_" + ref;
  const rpi = "rpi_" + ref;
  const feedback = isBjt ? "Cmu" : "Cgd";
  const input = isBjt ? "Cpi" : "Cgs";
  const denLoad = ["R1+" + ro, "R1*" + ro + "*(C1+" + feedback + "_" + ref + ")"];
  const followerGain = isBjt ? "(" + gm + "*" + rpi + "+1)" : gm;
  const followerScale = "R1*" + ro + (isBjt ? "*" + rpi : "");
  const followerDC = "R1*" + ro + "*" + followerGain;
  return [
    {
      name: type + (isBjt ? "-common-emitter" : "-common-source"),
      smallSignal: { [ref]: { [feedback]: "" } },
      numerator: ["-R1*" + ro + "*" + gm, "R1*" + ro + "*" + feedback + "_" + ref],
      denominator: denLoad
    },
    {
      name: type + (isBjt ? "-common-base" : "-common-gate"),
      smallSignal: { [ref]: { [feedback]: "" } },
      numerator: ["R1*(1+" + gm + "*" + ro + ")"],
      denominator: denLoad
    },
    {
      name: type + (isBjt ? "-emitter-follower" : "-source-follower"),
      smallSignal: { [ref]: { [input]: "" } },
      numerator: [followerDC, followerScale + "*" + input + "_" + ref],
      denominator: [
        (isBjt ? "(" + denLoad[0] + ")*" + rpi : denLoad[0]) + "+" + followerDC,
        followerScale + "*(C1+" + input + "_" + ref + ")"
      ]
    }
  ];
});

const seriesRlc = ["1", "R1*C1", "L1*C1"];
const filters: SymbolicCase[] = [
  { name: "rc-low-pass", numerator: ["1"], denominator: ["1", "R1*C1"] },
  { name: "rc-high-pass", numerator: ["0", "R1*C1"], denominator: ["1", "R1*C1"] },
  { name: "rlc-low-pass", numerator: ["1"], denominator: seriesRlc },
  { name: "rlc-band-pass", numerator: ["0", "R1*C1"], denominator: seriesRlc },
  { name: "rlc-notch", numerator: ["1", "0", "L1*C1"], denominator: seriesRlc },
  { name: "sallen-key-low-pass", numerator: ["1"], denominator: ["1", "(R1+R2)*C2", "R1*R2*C1*C2"] }
];

function polynomial(coefficients: string[]) {
  return coefficients.map((term, order) => "(" + term + ")*s^" + order).join("+");
}

function rationalDifference(actual: ReturnType<typeof nerdamer>, expected: ReturnType<typeof nerdamer>) {
  // Clear any nested denominators in each formula before multiplying them;
  // rationalizing an expanded difference can multiply the same factors many times.
  const a = exactRationalPolynomial(actual.toString());
  const e = exactRationalPolynomial(expected.toString());
  const left = "(" + a.numerator + ")*(" + e.denominator + ")";
  const right = "(" + a.denominator + ")*(" + e.numerator + ")";
  return nerdamer("expand((" + left + ")-(" + right + "))").toString();
}

function expectRationalIdentity(actual: ReturnType<typeof nerdamer>, expected: ReturnType<typeof nerdamer>) {
  expect(rationalDifference(actual, expected)).toBe("0");
}

// Map displayed subscripts to single-variable names before passing them to the
// TeX parser, which would otherwise treat a subscript as separate symbols.
const symbols = [
  "R1", "R2", "C1", "C2", "L1", "gm_M1", "ro_M1", "Cgd_M1", "Cgs_M1", "gm_Q1", "ro_Q1", "rpi_Q1",
  "Cmu_Q1", "Cpi_Q1", "RL", "CL", "RT", "RS", "CS", "LL", "gm_M2", "gm_M3", "ro_M3", "CM", "GT", "A", "RI", "RF", "RB", "RG"
];
const letters = "abcdfghjklmnopqrtuvwxyzBCDFGHJKLMNPQRTUVWXYZ";
const variables = Object.fromEntries(symbols.map((name, index) => [name, letters[index]]));
const texNames: Record<string, string> = {
  g_m: "gm", r_o: "ro", "r_\\pi": "rpi", C_gd: "Cgd", "C_\\mu": "Cmu", C_gs: "Cgs", "C_\\pi": "Cpi"
};

function parseDisplayedTex(displayedTex: string) {
  let tex = displayedTex
    .replace(/\bA\b/g, name => variables[name])
    .replace(/([gCr])_\{([^,{}]+),([MQ]\d+)\}/g, (_match, letter, index, ref) => variables[texNames[letter + "_" + index] + "_" + ref])
    .replace(/([RCLG])_\{([A-Z0-9]+)\}/g, (_match, letter, index) => variables[letter + index])
    .replace(/\\(?:left|right)/g, "")
    .replace(/\\,/g, "*");
  // Parse the emitted TeX subset independently. Nerdamer's LaTeX parser
  // fails on some valid products with unary minus and adjacent fractions.
  const fraction = /\\frac\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g;
  for (let next = tex.replace(fraction, "(($1)/($2))"); next !== tex; next = tex.replace(fraction, "(($1)/($2))")) tex = next;
  expect(tex).not.toContain("\\");
  const expression = tex.replaceAll("{", "(").replaceAll("}", ")").replace(/\s/g, "").replace(/\)(?=[(A-Za-z])/g, ")*");
  try {
    return nerdamer(expression);
  } catch {
    throw new Error("Cannot read rendered TeX " + displayedTex + " as " + expression);
  }
}

function parseExpectedExpression(expression: string) {
  return nerdamer(expression.replace(/\b[A-Za-z][A-Za-z0-9_]*/g, name => variables[name] ?? name));
}

function expectDisplayedRoots(actual: AnalysisPolynomial, expected: string[]) {
  if (expected.length === 1) {
    expect(actual.rootsTex).toEqual([]);
  } else if (expected.length === 2) {
    expect(actual.rootsTex).toHaveLength(1);
    const root = actual.rootsTex![0];
    const displayed = parseDisplayedTex(root);
    const [constant, linear] = expected.map(parseExpectedExpression);
    const residual = "expand((" + constant + ")*(" + displayed.denominator() + ")+(" + linear + ")*(" + displayed.numerator() + "))";
    expect(nerdamer(residual).toString(), root).toBe("0");
  } else if (expected[1] === "0") {
    const match = /^\\pm\\frac\{j\}\{\\sqrt\{(.+)\}\}$/.exec(actual.rootsTex?.[0] ?? "");
    expect(match).not.toBeNull();
    expectRationalIdentity(parseDisplayedTex(match![1]), parseExpectedExpression("(" + expected[2] + ")/(" + expected[0] + ")"));
  } else {
    expect(actual.rootsTex).toEqual(["\\frac{-a_1\\pm\\sqrt{a_1^2-4a_2a_0}}{2a_2}"]);
    const definitions = actual.rootCoefficientsTex?.replace(/^\\begin\{aligned\}|\\end\{aligned\}$/g, "").split("\\\\") ?? [];
    expect(definitions).toHaveLength(3);
    const coefficients = definitions.map((definition, index) => {
      expect(definition).toMatch(new RegExp("^a_" + index + "&="));
      return parseDisplayedTex(definition.slice(5)).toString();
    });
    expectRationalIdentity(nerdamer("(" + polynomial(coefficients) + ")/(" + coefficients[0] + ")"),
      parseExpectedExpression("(" + polynomial(expected) + ")/(" + expected[0] + ")"));
  }
}

describe("symbolic small-signal engineering examples", () => {
  it("orders circuit factors inside fractions and groups without multiplication dots", () => {
    const expression = "-(2*CL*LL*RL*ro_M1*gm_M1*s^2)/(1+s*CS*RS)";
    const tex = formatAnalysisTex(expression);
    expect(tex.startsWith("-\\frac{")).toBe(true);
    expect(tex).toContain("2\\,s^{2}\\,g_{m,M1}\\,r_{o,M1}\\,R_{L}\\,L_{L}\\,C_{L}");
    expect(tex).toContain("s\\,R_{S}\\,C_{S}");
    expectRationalIdentity(parseDisplayedTex(tex), parseExpectedExpression(expression));
  });

  it.each([...amplifiers, ...filters])("$name matches its symbolic transfer and displays the reduced order", example => {
    const file = new URL("../../../../../examples/symbolic-analysis/" + example.name + ".sch.json", import.meta.url);
    const schematic = parseSchematicDocumentFile(readFileSync(file, "utf8"));
    const result = analyzeSchematic(schematic, {
      sourceId: "V1", inputP: "", inputN: "", outputP: "OUT", outputN: "0", smallSignal: example.smallSignal
    }, "transfer");

    expect(result.ok, result.diagnostics.join("\n")).toBe(true);
    const summary = result.transferSummary!;
    expect(summary).toBeDefined();
    expect(summary.numerator.coefficients).toHaveLength(example.numerator.length);
    expect(summary.denominator.coefficients).toHaveLength(example.denominator.length);
    const expectedTransfer = nerdamer("(" + polynomial(example.numerator) + ")/(" + polynomial(example.denominator) + ")");
    expectRationalIdentity(nerdamer(result.transferExpression!), expectedTransfer);
    expectRationalIdentity(nerdamer("(" + polynomial(summary.numerator.coefficients) + ")/(" + polynomial(summary.denominator.coefficients) + ")"),
      expectedTransfer);
    expectRationalIdentity(parseDisplayedTex(summary.compactTex),
      parseExpectedExpression("(" + polynomial(example.numerator) + ")/(" + polynomial(example.denominator) + ")"));
    expectRationalIdentity(parseDisplayedTex(summary.dcTex), parseExpectedExpression("(" + example.numerator[0] + ")/(" + example.denominator[0] + ")"));
    expectDisplayedRoots(summary.numerator, example.numerator);
    expectDisplayedRoots(summary.denominator, example.denominator);
    if (example.name.endsWith("-emitter-follower")) expect(summary.compactTex).toBe(summary.expandedTex);
  });
});

describe("symbolic differential amplifier examples", () => {
  it.each(differentialCases)("$name agrees with its hand-derived differential transfer", example => {
    const file = new URL("../../../../../examples/symbolic-analysis/differential/" + (example.file ?? example.name) + ".sch.json", import.meta.url);
    const schematic = parseSchematicDocumentFile(readFileSync(file, "utf8"));
    const result = analyzeSchematic(schematic, {
      sourceId: "V1", inputP: "", inputN: "", outputP: "OUTP", outputN: example.outputN ?? "OUTN",
      currentOutput: example.currentOutput, smallSignal: example.smallSignal
    }, "transfer");

    expect(result.ok, result.diagnostics.join("\n")).toBe(true);
    expect(result.transferUnit).toBe(example.currentOutput ? "A/V" : "V/V");
    const summary = result.transferSummary!;
    expect(summary).toBeDefined();
    expect(summary.numerator.coefficients).toHaveLength(example.numerator.length);
    expect(summary.denominator.coefficients).toHaveLength(example.denominator.length);
    const expectedTransfer = "(" + polynomial(example.numerator) + ")/(" + polynomial(example.denominator) + ")";
    expectRationalIdentity(nerdamer(result.transferExpression!), nerdamer(expectedTransfer));
    expectRationalIdentity(parseDisplayedTex(summary.compactTex), parseExpectedExpression(expectedTransfer));
    expectRationalIdentity(parseDisplayedTex(summary.dcTex),
      parseExpectedExpression("(" + example.numerator[0] + ")/(" + example.denominator[0] + ")"));
    const high = parseDisplayedTex(summary.highFrequencyTex!);
    const leadingNumerator = parseExpectedExpression(example.numerator.at(-1)!);
    const leadingDenominator = parseExpectedExpression(example.denominator.at(-1)!);
    const order = example.numerator.length - example.denominator.length;
    expectRationalIdentity(nerdamer("(" + high + ")*(" + leadingDenominator + ")"),
      nerdamer("(" + leadingNumerator + ")*s^(" + order + ")"));
    expectDisplayedRoots(summary.numerator, example.numerator);
    if (example.poles) {
      const displayed = summary.denominator.rootsTex?.map(parseDisplayedTex) ?? [];
      expect(displayed).toHaveLength(example.poles.length);
      for (const root of example.poles.map(parseExpectedExpression)) {
        const index = displayed.findIndex(candidate => rationalDifference(candidate, root) === "0");
        expect(index, root.toString()).toBeGreaterThanOrEqual(0);
        displayed.splice(index, 1);
      }
    } else {
      expectDisplayedRoots(summary.denominator, example.denominator);
    }
    // Keep the usual small-signal expressions within a few visible terms.
    expect(summary.compactTex.length).toBeLessThan(500);
  }, 20000);
});
