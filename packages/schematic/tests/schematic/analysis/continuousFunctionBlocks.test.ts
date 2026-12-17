import { describe, expect, it } from "vitest";
import nerdamer from "nerdamer/all";
import { analyzeSchematic } from "../../../src/schematic/analysis/analysis";
import { exactRationalPolynomial } from "../../../src/schematic/analysis/rationalPolynomial";
import { resolveComponentDef } from "../../../src/schematic/catalog";
import { componentPinPoint } from "../../../src/schematic/connectivity";
import { buildStructuralNetlist, printNetlist } from "../../../src/schematic/netlist/index";
import type { NetlistDesign } from "../../../src/schematic/netlist/model";
import type { AnalysisTransferSummary, ComponentInstance, NetLabel } from "../../../src/schematic/types";
import { parseEngineeringValue } from "../../../src/shared/engineeringUnits";
import { executeSchematicPropertyBatchCommand } from "../../../src/schematic/propertyBatchCommands";
import { buildSchematicPropertyPanelInput } from "../../../src/schematic/propertyPanelProjection";
import { fixtureDocument } from "../support/fixtureDocument";
import { fixtureComponent, fixtureWire } from "../support/fixtures";

function labeled(parts: [ComponentInstance, Record<string, string>][]) {
  const netLabels: NetLabel[] = [];
  const wires = parts.flatMap(([part, names]) => resolveComponentDef(part).pins.flatMap(pin => {
    const name = names[pin.id];
    if (!name) return [];
    const start = componentPinPoint(part, pin.id);
    const point = pin.x === 0
      ? { x: start.x, y: start.y + Math.sign(pin.y || 1) * 20 }
      : { x: start.x + Math.sign(pin.x) * 20, y: start.y };
    const id = part.id + "-" + pin.id;
    netLabels.push({ id: "label-" + id, name, attachment: { wireId: id, point } });
    return [fixtureWire(id, [start, point])];
  }));
  return fixtureDocument({ components: parts.map(([part]) => part), wires, netLabels });
}

function equal(expression: string | undefined, expected: string) {
  expect(expression, JSON.stringify(expression)).toBeDefined();
  expect(exactRationalPolynomial("(" + expression + ")-(" + expected + ")").numerator,
    String(expression) + " != " + expected).toBe("0");
}

const ports = { inputP: "IN", inputN: "0", outputP: "OUT", outputN: "0" };

type BlockType = "integrator" | "differentiator" | "filter";
type FilterKind = "lowpass" | "highpass" | "bandpass" | "bandstop";

function makeBlock(type: BlockType, values: Record<string, string>) {
  const ref = type === "integrator" ? "INT1" : type === "differentiator" ? "DIF1" : "FLT1";
  const part = fixtureComponent(type, ref, 200, 100);
  Object.assign(part.values, values);
  const load = fixtureComponent("resistor", "RL", 400, 120);
  load.values.main = "1k";
  const document = labeled([
    [part, { in: "IN", out: "OUT" }],
    [load, { p: "OUT", n: "0" }]
  ]);
  return { part, document };
}

type Complex = { re: number; im: number };
const complex = (re: number, im = 0): Complex => ({ re, im });
const addComplex = (a: Complex, b: Complex): Complex => ({ re: a.re + b.re, im: a.im + b.im });
const subComplex = (a: Complex, b: Complex): Complex => ({ re: a.re - b.re, im: a.im - b.im });
const mulComplex = (a: Complex, b: Complex): Complex => ({
  re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re
});
const divComplex = (a: Complex, b: Complex): Complex => {
  const denominator = b.re * b.re + b.im * b.im;
  return {
    re: (a.re * b.re + a.im * b.im) / denominator,
    im: (a.im * b.re - a.re * b.im) / denominator
  };
};
const absComplex = (a: Complex) => Math.hypot(a.re, a.im);

function coefficientNumber(expression: string) {
  const value = nerdamer(expression);
  if (value.variables().length) throw new Error("Expected a numeric coefficient, got " + expression);
  return Number(value.evaluate().text());
}

function summaryResponse(summary: AnalysisTransferSummary, frequencyHz: number): Complex {
  const numerator = summary.numerator.coefficients.map(coefficientNumber);
  const denominator = summary.denominator.coefficients.map(coefficientNumber);
  const omega = 2 * Math.PI * frequencyHz;
  const evaluate = (coefficients: number[]) => {
    let real = 0;
    let imaginary = 0;
    for (let index = coefficients.length - 1; index >= 0; index -= 1) {
      const nextReal = coefficients[index] - omega * imaginary;
      imaginary = omega * real;
      real = nextReal;
    }
    return { real, imaginary };
  };
  const n = evaluate(numerator);
  const d = evaluate(denominator);
  return divComplex(complex(n.real, n.imaginary), complex(d.real, d.imaginary));
}

function responseAt(type: BlockType, filterKind: FilterKind | undefined, params: Record<string, number>, frequencyHz: number) {
  const s = complex(0, 2 * Math.PI * frequencyHz);
  const gain = params.gain;
  if (type === "integrator") {
    const a = 2 * Math.PI * (params.leak ?? 0);
    return divComplex(complex(gain), addComplex(s, complex(a)));
  }
  if (type === "differentiator") {
    const wh = 2 * Math.PI * params.fh;
    return divComplex(mulComplex(complex(gain * wh), s), addComplex(s, complex(wh)));
  }
  const w0 = 2 * Math.PI * params.f0;
  const a0 = w0 * w0;
  const a1 = w0 / params.q;
  const denominator = addComplex(addComplex(mulComplex(s, s), mulComplex(complex(a1), s)), complex(a0));
  const numerator = filterKind === "lowpass" ? complex(gain * a0)
    : filterKind === "highpass" ? mulComplex(complex(gain), mulComplex(s, s))
      : filterKind === "bandpass" ? mulComplex(complex(gain * a1), s)
        : mulComplex(complex(gain), addComplex(mulComplex(s, s), complex(a0)));
  return divComplex(numerator, denominator);
}

function expectComplexClose(actual: Complex, expected: Complex, tolerance = 1e-7) {
  const scale = Math.max(1, absComplex(expected));
  expect(Math.abs(actual.re - expected.re) / scale, JSON.stringify(actual) + " != " + JSON.stringify(expected))
    .toBeLessThan(tolerance);
  expect(Math.abs(actual.im - expected.im) / scale, JSON.stringify(actual) + " != " + JSON.stringify(expected))
    .toBeLessThan(tolerance);
}

function instanceParams(design: NetlistDesign, componentId: string) {
  const instance = design.instances.find(entry => entry.componentId === componentId && entry.kind === "functionBlock")!;
  const result: Record<string, number> = {};
  for (const [key, raw] of Object.entries(instance.params)) {
    const value = parseEngineeringValue(raw);
    if (value === null) throw new Error("Expected a numeric exported parameter " + key + "=" + raw);
    result[key] = value;
  }
  return { instance, params: result };
}

type ParsedElement =
  | { kind: "c"; p: string; n: string; value: number }
  | { kind: "e" | "g"; p: string; n: string; cp: string; cn: string; value: number };

function parseVolumeExpression(expression: string, params: Record<string, number>) {
  const value = nerdamer(expression.replace(/^\{|\}$/g, ""), params);
  if (value.variables().length) throw new Error("Unexpanded netlist expression " + expression);
  return Number(value.evaluate().text());
}

function evaluateNetlistResponse(design: NetlistDesign, format: "spice" | "spectre", componentId: string, frequencyHz: number) {
  const { instance, params } = instanceParams(design, componentId);
  const lines = printNetlist(design, format).split("\n");
  const start = lines.findIndex(line => format === "spice"
    ? line.startsWith(`.subckt ${instance.master} `)
    : line.startsWith(`subckt ${instance.master} (`));
  expect(start, "missing subcircuit definition").toBeGreaterThanOrEqual(0);
  const end = lines.findIndex((line, index) =>
    index > start && (format === "spice" ? line.startsWith(".ends ") : line.startsWith("ends ")));
  const block = lines.slice(start + 1, end).map(line => line.trim()).filter(Boolean);
  const defaults: Record<string, number> = {};
  if (format === "spice") {
    for (const token of lines[start].split(/\s+/).slice(3)) {
      const [key, raw] = token.split("=");
      if (key && raw !== undefined) defaults[key] = parseEngineeringValue(raw) ?? Number(raw);
    }
  } else {
    const line = block.find(entry => entry.startsWith("parameters "))!;
    for (const token of line.split(/\s+/).slice(1)) {
      const [key, raw] = token.split("=");
      if (key && raw !== undefined) defaults[key] = parseEngineeringValue(raw) ?? Number(raw);
    }
  }
  const allParams = { ...defaults, ...params };
  const elements: ParsedElement[] = [];
  for (const line of block) {
    if (line.startsWith("parameters ")) continue;
    if (format === "spice") {
      const tokens = line.split(/\s+/);
      const kind = tokens[0].split("_")[0].toLowerCase();
      if (kind === "c") {
        elements.push({ kind: "c", p: tokens[1], n: tokens[2], value: parseVolumeExpression(tokens[3], allParams) });
      } else if (kind === "e" || kind === "g") {
        elements.push({
          kind, p: tokens[1], n: tokens[2], cp: tokens[3], cn: tokens[4],
          value: parseVolumeExpression(tokens[5], allParams)
        });
      }
    } else {
      const match = /^(\S+)\s+\(([^)]*)\)\s+(\S+)\s+(\S+)=(.*)$/.exec(line);
      if (!match) continue;
      const [, name, nodeText, , , rawValue] = match;
      const nodes = nodeText.split(/\s+/);
      const kind = name.split("_")[0].toLowerCase();
      const value = parseVolumeExpression(rawValue, allParams);
      if (kind === "c") elements.push({ kind: "c", p: nodes[0], n: nodes[1], value });
      else if (kind === "e" || kind === "g") elements.push({
        kind, p: nodes[0], n: nodes[1], cp: nodes[2], cn: nodes[3], value
      });
    }
  }
  const nodeNames = new Set<string>(["in", "out"]);
  for (const element of elements) {
    nodeNames.add(element.p);
    nodeNames.add(element.n);
    if (element.kind !== "c") {
      nodeNames.add(element.cp);
      nodeNames.add(element.cn);
    }
  }
  nodeNames.delete("0");
  const nodes = [...nodeNames];
  const nodeIndex = new Map(nodes.map((node, index) => [node, index]));
  const branches = elements.filter(element => element.kind === "e");
  const size = nodes.length + branches.length + 1;
  let branchCounter = nodes.length;
  const matrix: Complex[][] = Array.from({ length: size }, () => Array.from({ length: size }, () => complex(0)));
  const rhs: Complex[] = Array.from({ length: size }, () => complex(0));
  const add = (row: number | undefined, column: number | undefined, value: Complex) => {
    if (row === undefined || column === undefined) return;
    matrix[row][column] = addComplex(matrix[row][column], value);
  };
  const node = (name: string) => name === "0" ? undefined : nodeIndex.get(name);
  const omega = 2 * Math.PI * frequencyHz;
  for (const element of elements) {
    if (element.kind === "c") {
      const y = complex(0, omega * element.value);
      const p = node(element.p);
      const n = node(element.n);
      add(p, p, y); add(n, n, y); add(p, n, complex(-y.re, -y.im)); add(n, p, complex(-y.re, -y.im));
    } else if (element.kind === "g") {
      const p = node(element.p);
      const n = node(element.n);
      const cp = node(element.cp);
      const cn = node(element.cn);
      const g = complex(element.value);
      const minus = (value: Complex) => complex(-value.re, -value.im);
      add(p, cp, g); add(p, cn, minus(g)); add(n, cp, minus(g)); add(n, cn, g);
    } else {
      const assigned = branchCounter++;
      const p = node(element.p);
      const n = node(element.n);
      const cp = node(element.cp);
      const cn = node(element.cn);
      const gain = complex(element.value);
      add(p, assigned, complex(1)); add(n, assigned, complex(-1));
      add(assigned, p, complex(1)); add(assigned, n, complex(-1));
      add(assigned, cp, complex(-gain.re, -gain.im)); add(assigned, cn, gain);
    }
  }
  const sourceBranch = branchCounter;
  const inputNode = node("in");
  const outputNode = node("out");
  add(inputNode, sourceBranch, complex(1));
  add(sourceBranch, inputNode, complex(1));
  rhs[sourceBranch] = complex(1);
  // Gaussian elimination in complex arithmetic.
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (absComplex(matrix[row][column]) > absComplex(matrix[pivot][column])) pivot = row;
    }
    if (absComplex(matrix[pivot][column]) < 1e-18) throw new Error("Singular netlist matrix.");
    [matrix[column], matrix[pivot]] = [matrix[pivot], matrix[column]];
    [rhs[column], rhs[pivot]] = [rhs[pivot], rhs[column]];
    const divisor = matrix[column][column];
    for (let col = column; col < size; col += 1) matrix[column][col] = divComplex(matrix[column][col], divisor);
    rhs[column] = divComplex(rhs[column], divisor);
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = matrix[row][column];
      if (absComplex(factor) < 1e-30) continue;
      for (let col = column; col < size; col += 1) {
        matrix[row][col] = subComplex(matrix[row][col], mulComplex(factor, matrix[column][col]));
      }
      rhs[row] = subComplex(rhs[row], mulComplex(factor, rhs[column]));
    }
  }
  return outputNode === undefined ? complex(0) : rhs[outputNode];
}

describe("continuous function blocks", () => {
  it("keeps the ideal integrator's origin pole and optionally adds an explicit leakage pole", () => {
    const ideal = makeBlock("integrator", { gain: "2" });
    const result = analyzeSchematic(ideal.document, ports, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    equal(result.transferExpression, "2/s");
    expect(result.transferSummary?.denominator.coefficients[0]).toBe("0");
    expect(result.transferSummary?.denominator.numericRoots).toEqual([{ real: 0, imaginary: 0 }]);
    expect(result.transferSummary?.dcTex).toContain("infty");
    expectComplexClose(summaryResponse(result.transferSummary!, 1000),
      responseAt("integrator", undefined, { gain: 2, leak: 0 }, 1000));
    const idealDesign = buildStructuralNetlist(ideal.document);
    expect(idealDesign.diagnostics).toContainEqual(expect.objectContaining({
      code: "IDEAL_INTEGRATOR_NO_DC_PATH", severity: "warning", componentId: ideal.part.id
    }));
    expect(printNetlist(idealDesign, "spice")).toContain("leak=0 is an ideal integrator with an origin pole");
    expect(printNetlist(idealDesign, "spectre")).toContain("// leak=0 is an ideal integrator with an origin pole");

    const leaky = makeBlock("integrator", { gain: "2", leak: "1k" });
    const leakResult = analyzeSchematic(leaky.document, ports, "transfer");
    expect(leakResult.ok, leakResult.diagnostics.join(" ")).toBe(true);
    expect(leakResult.transferSummary?.denominator.numericRoots?.[0].real)
      .toBeCloseTo(-2 * Math.PI * 1000, 6);
    expectComplexClose(summaryResponse(leakResult.transferSummary!, 500),
      responseAt("integrator", undefined, { gain: 2, leak: 1000 }, 500));
    expect(buildStructuralNetlist(leaky.document).diagnostics)
      .not.toContainEqual(expect.objectContaining({ code: "IDEAL_INTEGRATOR_NO_DC_PATH" }));
  });

  it("keeps the differentiator's origin zero and its high-frequency gain Kd*wh", () => {
    const block = makeBlock("differentiator", { gain: "2", fh: "1k" });
    const result = analyzeSchematic(block.document, ports, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    expect(result.transferSummary?.numerator.numericRoots).toEqual([{ real: 0, imaginary: 0 }]);
    const numerator = result.transferSummary!.numerator.coefficients.map(coefficientNumber);
    const denominator = result.transferSummary!.denominator.coefficients.map(coefficientNumber);
    expect(numerator.at(-1)! / denominator.at(-1)!).toBeCloseTo(2 * 2 * Math.PI * 1000, 3);
    expectComplexClose(summaryResponse(result.transferSummary!, 1000),
      responseAt("differentiator", undefined, { gain: 2, fh: 1000 }, 1000));
    expectComplexClose(summaryResponse(result.transferSummary!, 10000),
      responseAt("differentiator", undefined, { gain: 2, fh: 1000 }, 10000));
  });

  it.each(["lowpass", "highpass", "bandpass", "bandstop"] as const)(
    "matches the standard second-order %s filter zeros, poles, DC and center-frequency gain",
    filterKind => {
      const block = makeBlock("filter", { filterKind, gain: "2", f0: "1k", q: "0.7071" });
      const result = analyzeSchematic(block.document, ports, "transfer");
      expect(result.ok, result.diagnostics.join(" ")).toBe(true);
      const summary = result.transferSummary!;
      const w0 = 2 * Math.PI * 1000;
      const q = 0.7071;
      const expectedPoleReal = -w0 / (2 * q);
      const expectedPoleImaginary = w0 * Math.sqrt(1 - 1 / (4 * q * q));
      const poles = summary.denominator.numericRoots ?? [];
      expect(poles).toHaveLength(2);
      for (const pole of poles) {
        expect(pole.real).toBeCloseTo(expectedPoleReal, 5);
        expect(Math.abs(pole.imaginary)).toBeCloseTo(expectedPoleImaginary, 5);
      }
      const zeros = summary.numerator.numericRoots ?? [];
      if (filterKind === "lowpass") expect(zeros).toEqual([]);
      if (filterKind === "highpass") expect(zeros).toHaveLength(2);
      if (filterKind === "bandpass") {
        expect(zeros).toHaveLength(1);
        expect(zeros[0]).toMatchObject({ real: 0, imaginary: 0 });
      }
      if (filterKind === "bandstop") {
        expect(zeros).toHaveLength(2);
        expect(zeros[0].real).toBeCloseTo(0, 5);
        expect(Math.abs(zeros[0].imaginary)).toBeCloseTo(w0, 3);
      }
      const dc = summaryResponse(summary, 0);
      const center = summaryResponse(summary, 1000);
      const expectedCenterMagnitude = filterKind === "bandpass" ? 2 : filterKind === "bandstop" ? 0 : 2 * q;
      expect(absComplex(center)).toBeCloseTo(expectedCenterMagnitude, 6);
      const expectedDc = filterKind === "lowpass" || filterKind === "bandstop" ? 2 : 0;
      expect(absComplex(dc)).toBeCloseTo(expectedDc, 6);
      for (const frequency of [100, 1000, 10000]) {
        expectComplexClose(summaryResponse(summary, frequency),
          responseAt("filter", filterKind, { gain: 2, f0: 1000, q }, frequency));
      }
    }
  );

  it("matches the exported SPICE and Spectre subcircuits to the analytic response at representative frequencies", () => {
    const cases: Array<{ type: BlockType; filterKind?: FilterKind; values: Record<string, string> }> = [
      { type: "integrator", values: { gain: "2" } },
      { type: "integrator", values: { gain: "2", leak: "1k" } },
      { type: "differentiator", values: { gain: "2", fh: "1k" } },
      ...(["lowpass", "highpass", "bandpass", "bandstop"] as const).map(filterKind => ({
        type: "filter" as const, filterKind, values: { filterKind, gain: "2", f0: "1k", q: "0.7071" }
      }))
    ];
    for (const testCase of cases) {
      const block = makeBlock(testCase.type, testCase.values);
      const design = buildStructuralNetlist(block.document);
      expect(design.diagnostics.filter(diagnostic => diagnostic.severity === "error")).toEqual([]);
      const { instance, params } = instanceParams(design, block.part.id);
      for (const format of ["spice", "spectre"] as const) {
        expect(printNetlist(design, format)).toContain(
          `${instance.ref} ${format === "spice" ? instance.nodes.join(" ") : "(" + instance.nodes.join(" ") + ")"} ${instance.master}`);
        for (const frequency of [100, 1000, 10000]) {
          expectComplexClose(
            evaluateNetlistResponse(design, format, block.part.id, frequency),
            responseAt(testCase.type, testCase.filterKind, params, frequency),
            1e-6
          );
        }
      }
    }
  });

  it("participates in whole-graph symbolic feedback solving", () => {
    const integrator = fixtureComponent("integrator", "INT1", 260, 120);
    integrator.values.gain = "Ki";
    const input = fixtureComponent("resistor", "R1", 80, 120);
    input.values.main = "R1";
    const feedback = fixtureComponent("resistor", "R2", 300, 240);
    feedback.values.main = "R2";
    const load = fixtureComponent("resistor", "RL", 500, 120);
    load.values.main = "RL";
    const document = labeled([
      [input, { p: "IN", n: "X" }],
      [feedback, { p: "OUT", n: "X" }],
      [integrator, { in: "X", out: "OUT" }],
      [load, { p: "OUT", n: "0" }]
    ]);
    const result = analyzeSchematic(document, ports, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    equal(result.transferExpression, "-(R2*Ki)/(R1*Ki-(R1+R2)*s)");
  });

  it("diagnoses discrete-time function blocks instead of exporting or analyzing them as continuous", () => {
    const discrete = makeBlock("integrator", { gain: "2", timeDomain: "discrete" });
    const result = analyzeSchematic(discrete.document, ports, "transfer");
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join(" ")).toContain("discrete-time integrator");
    const design = buildStructuralNetlist(discrete.document);
    expect(design.diagnostics).toContainEqual(expect.objectContaining({
      code: "UNSUPPORTED_FUNCTION_BLOCK", severity: "error", componentId: discrete.part.id
    }));
    expect(design.instances.some(instance => instance.componentId === discrete.part.id)).toBe(false);
  });

  it("exposes and edits the continuous-time parameters through the shared property path", () => {
    const filter = makeBlock("filter", { filterKind: "lowpass", gain: "2", f0: "1k", q: "0.7071" });
    const input = buildSchematicPropertyPanelInput({
      document: filter.document, hasSelection: true,
      targets: { components: [filter.part], wires: [], junctionPoints: [], netLabels: [], notes: [] }
    });
    expect(input.component?.sourceFields?.map(field => [field.key, field.label, field.unit])).toEqual([
      ["gain", "Gain", ""],
      ["f0", "Natural frequency", "Hz"],
      ["q", "Q", ""]
    ]);
    const result = executeSchematicPropertyBatchCommand(filter.document,
      { selectedIds: [filter.part.id], selectedNoteIds: [] },
      { kind: "component-field", key: "f0", value: "2k" });
    expect(result).toMatchObject({ changed: true });
    expect(filter.part.values.f0).toBe("2k");
    const integrator = makeBlock("integrator", { gain: "2" });
    const integratorInput = buildSchematicPropertyPanelInput({
      document: integrator.document, hasSelection: true,
      targets: { components: [integrator.part], wires: [], junctionPoints: [], netLabels: [], notes: [] }
    });
    expect(integratorInput.component?.sourceFields).toEqual([
      expect.objectContaining({ key: "leak", label: "Leakage pole", unit: "Hz", value: { state: "uniform", value: "0" } })
    ]);
    const differentiator = makeBlock("differentiator", { gain: "2" });
    const differentiatorInput = buildSchematicPropertyPanelInput({
      document: differentiator.document, hasSelection: true,
      targets: { components: [differentiator.part], wires: [], junctionPoints: [], netLabels: [], notes: [] }
    });
    expect(differentiatorInput.component?.sourceFields).toEqual([
      expect.objectContaining({ key: "fh", label: "High-frequency pole", unit: "Hz" })
    ]);
  });
});
