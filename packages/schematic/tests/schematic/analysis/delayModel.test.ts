import { describe, expect, it } from "vitest";
import { analyzeSchematic } from "../../../src/schematic/analysis/analysis";
import { exactRationalPolynomial } from "../../../src/schematic/analysis/rationalPolynomial";
import { resolveComponentDef } from "../../../src/schematic/catalog";
import { componentPinPoint } from "../../../src/schematic/connectivity";
import { delayAnalysisPlan, delayExactFrequencyResponse, delayPadeNote, delayPadeResponse, delayPadeSetting } from "../../../src/schematic/delayModel";
import { parseAnalysisFrequency } from "../../../src/schematic/analysis/analysisFrequencyOptions";
import { sweepFrequencyResponse } from "../../../src/schematic/analysis/frequencyResponse";
import { buildStructuralNetlist, printNetlist } from "../../../src/schematic/netlist/index";
import { buildSchematicPropertyPanelInput } from "../../../src/schematic/propertyPanelProjection";
import { setFunctionBlockField } from "../../../src/schematic/continuousFunctionBlockModel";
import type { ComponentInstance, NetLabel } from "../../../src/schematic/types";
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

function delayCircuit(values: Record<string, string>) {
  const delay = fixtureComponent("delay", "DLY1", 300, 160);
  Object.assign(delay.values, values);
  const source = fixtureComponent("voltageSource", "V1", 80, 160);
  source.variantId = "dc";
  source.values.main = "0";
  const load = fixtureComponent("resistor", "R1", 520, 160);
  load.values.main = "1k";
  const document = labeled([
    [source, { p: "IN", n: "0" }],
    [delay, { in: "IN", out: "OUT" }],
    [load, { p: "OUT", n: "0" }]
  ]);
  return { document, delay, source };
}

function delayRcCircuit() {
  const source = fixtureComponent("voltageSource", "V1", 80, 160);
  source.variantId = "dc";
  source.values.main = "0";
  const delay = fixtureComponent("delay", "DLY1", 240, 160);
  delay.values.delay = "1n";
  const resistor = fixtureComponent("resistor", "R1", 400, 160);
  resistor.values.main = "1k";
  const capacitor = fixtureComponent("capacitor", "C1", 560, 160);
  capacitor.values.main = "1p";
  const document = labeled([
    [source, { p: "IN", n: "0" }],
    [delay, { in: "IN", out: "MID" }],
    [resistor, { p: "MID", n: "OUT" }],
    [capacitor, { p: "OUT", n: "0" }]
  ]);
  return { document, delay };
}

const selection = { inputP: "", inputN: "", outputP: "OUT", outputN: "0", sourceId: "V1" };

describe("continuous-time delay model", () => {
  it("uses the exact exponential transfer by default", () => {
    const { document } = delayCircuit({ delay: "1n" });
    const plan = delayAnalysisPlan(fixtureComponent("delay", "DLY1", 0, 0));
    expect(plan.padeOrder).toBeNull();
    // The default delay symbol is not a valid numeric or ASCII parameter.
    expect(plan.error).toContain("invalid delay");
    const result = analyzeSchematic(document, selection, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    expect(result.transferExpression).toMatch(/e\^|exp/);
    expect(delayExactFrequencyResponse(1e-9, 1e8)).toMatchObject({ magnitude: 1 });
    expect(delayExactFrequencyResponse(1e-9, 1e8).phaseRadians).toBeCloseTo(-2 * Math.PI * 0.1, 12);
  });

  it("evaluates exact delay frequency response through the analysis entry", () => {
    const { document } = delayCircuit({ delay: "1n" });
    for (const [frequency, phase] of [[1e6, -0.36], [1e7, -3.6], [1e8, -36]] as const) {
      const result = analyzeSchematic(document, selection, "transfer", frequency);
      expect(result.ok, result.diagnostics.join(" ")).toBe(true);
      expect(result.frequencyResponse).toEqual(expect.objectContaining({
        frequencyHz: frequency, magnitude: expect.closeTo(1, 10), phaseDeg: expect.closeTo(phase, 9)
      }));
    }
    const rc = delayRcCircuit();
    const rcResult = analyzeSchematic(rc.document, selection, "transfer", 1e6);
    expect(rcResult.ok, rcResult.diagnostics.join(" ")).toBe(true);
    expect(rcResult.frequencyResponse).toBeDefined();
    const omega = 2 * Math.PI * 1e6;
    expect(rcResult.frequencyResponse!.magnitude).toBeCloseTo(1 / Math.hypot(1, omega * 1e-9), 8);
    expect(rcResult.frequencyResponse!.phaseDeg).toBeCloseTo(
      -360 * 1e6 * 1e-9 - Math.atan(omega * 1e-9) * 180 / Math.PI, 8);
  });

  it("handles T=0 and invalid frequency at the analysis entry", () => {
    const { document } = delayCircuit({ delay: "0" });
    const response = analyzeSchematic(document, selection, "transfer", 1e8);
    expect(response.ok, response.diagnostics.join(" ")).toBe(true);
    expect(response.frequencyResponse).toEqual({
      frequencyHz: 1e8, magnitude: 1, phaseDeg: 0
    });
    expect(() => parseAnalysisFrequency("")).toThrow("positive frequency");
    expect(() => parseAnalysisFrequency("not-a-frequency")).toThrow("positive frequency");
    expect(() => parseAnalysisFrequency("0")).toThrow("positive frequency");
    const invalid = analyzeSchematic(document, selection, "transfer", 0);
    expect(invalid.ok).toBe(false);
    expect(invalid.diagnostics).toEqual(["Enter a positive frequency in Hz."]);
  });

  it("returns unity for T=0", () => {
    const { document, delay } = delayCircuit({ delay: "0" });
    expect(delayAnalysisPlan(delay).transfer).toBe("1");
    const result = analyzeSchematic(document, selection, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    equal(result.transferExpression, "1");
    expect(printNetlist(buildStructuralNetlist(document), "spice")).toContain("delay=0");
  });

  it("uses an explicit Padé approximation and exposes its order", () => {
    const response = delayPadeResponse("T", 2);
    equal(response.transfer, "(1-(s)*(T)/2+(s)^2*(T)^2/12)/(1+(s)*(T)/2+(s)^2*(T)^2/12)");
    const { document, delay } = delayCircuit({ delay: "T", pade: "2" });
    expect(delayPadeSetting(delay)).toEqual({ order: 2 });
    const result = analyzeSchematic(document, selection, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    equal(result.transferExpression, "(1-(s)*(T)/2+(s)^2*(T)^2/12)/(1+(s)*(T)/2+(s)^2*(T)^2/12)");
    expect(result.modelNotes?.join(" ")).toContain("Padé(2)");
    expect(delayPadeNote(delay)).toContain("Padé(2)");

    const numeric = delayCircuit({ delay: "1n", pade: "2" });
    const numericResult = analyzeSchematic(numeric.document, selection, "transfer");
    expect(numericResult.ok, numericResult.diagnostics.join(" ")).toBe(true);
    const zeros = numericResult.transferSummary?.numerator.numericRoots ?? [];
    const poles = numericResult.transferSummary?.denominator.numericRoots ?? [];
    expect(zeros).toHaveLength(2);
    expect(poles).toHaveLength(2);
    for (const root of zeros) {
      expect(Math.abs(root.real - 3e9) / 3e9).toBeLessThan(1e-2);
      expect(Math.abs(Math.abs(root.imaginary) - Math.sqrt(3) * 1e9) / (Math.sqrt(3) * 1e9)).toBeLessThan(1e-2);
    }
    for (const root of poles) {
      expect(Math.abs(root.real + 3e9) / 3e9).toBeLessThan(1e-2);
      expect(Math.abs(Math.abs(root.imaginary) - Math.sqrt(3) * 1e9) / (Math.sqrt(3) * 1e9)).toBeLessThan(1e-2);
    }
  });

  it("keeps normalized Padé numeric roots consistent across time scales", () => {
    const residual = (root: { real: number; imaginary: number }, sign: 1 | -1) => {
      const x = { real: root.real, imaginary: root.imaginary };
      const square = { real: x.real * x.real - x.imaginary * x.imaginary,
        imaginary: 2 * x.real * x.imaginary };
      return Math.hypot(square.real + sign * 6 * x.real + 12, square.imaginary + sign * 6 * x.imaginary);
    };
    for (const [label, delayValue, seconds] of [["1ns", "1n", 1e-9], ["1us", "1u", 1e-6]] as const) {
      const { document } = delayCircuit({ delay: delayValue, pade: "2" });
      const result = analyzeSchematic(document, selection, "transfer");
      expect(result.ok, label + ": " + result.diagnostics.join(" ")).toBe(true);
      const zeros = result.transferSummary?.numerator.numericRoots ?? [];
      const poles = result.transferSummary?.denominator.numericRoots ?? [];
      expect(zeros, label).toHaveLength(2);
      expect(poles, label).toHaveLength(2);
      const normalized = (roots: typeof zeros) => roots.map(root => ({
        real: root.real * seconds, imaginary: root.imaginary * seconds
      }));
      const zeroRoots = normalized(zeros);
      const poleRoots = normalized(poles);
      expect(zeroRoots[0].real).toBeCloseTo(3, 10);
      expect(zeroRoots[1].real).toBeCloseTo(3, 10);
      expect(Math.abs(zeroRoots[0].imaginary)).toBeCloseTo(Math.sqrt(3), 10);
      expect(Math.abs(zeroRoots[1].imaginary)).toBeCloseTo(Math.sqrt(3), 10);
      expect(zeroRoots[0].imaginary + zeroRoots[1].imaginary).toBeCloseTo(0, 10);
      expect(poleRoots[0].real).toBeCloseTo(-3, 10);
      expect(poleRoots[1].real).toBeCloseTo(-3, 10);
      expect(Math.abs(poleRoots[0].imaginary)).toBeCloseTo(Math.sqrt(3), 10);
      expect(poleRoots[1].imaginary + poleRoots[0].imaginary).toBeCloseTo(0, 10);
      for (const root of zeroRoots) expect(residual(root, -1), label).toBeLessThan(1e-8);
      for (const root of poleRoots) expect(residual(root, 1), label).toBeLessThan(1e-8);
    }
  });

  it("keeps Padé off by default and reports an invalid order", () => {
    const delay = fixtureComponent("delay", "DLY1", 0, 0);
    expect(delayPadeSetting(delay)).toEqual({ order: null });
    delay.values.pade = "9";
    expect(delayPadeSetting(delay).error).toContain("invalid");
    delay.values.pade = "off";
    expect(delayPadeSetting(delay)).toEqual({ order: null });
  });

  it("diagnoses invalid delay values and discrete-time mode", () => {
    const negative = delayCircuit({ delay: "-1n" });
    const invalid = analyzeSchematic(negative.document, selection, "transfer");
    expect(invalid.ok).toBe(false);
    expect(invalid.diagnostics.join(" ")).toContain("DLY1.delay");
    expect(invalid.diagnostics.join(" ")).toContain("nonnegative");
    expect(buildStructuralNetlist(negative.document).diagnostics).toContainEqual(expect.objectContaining({
      code: "DELAY_CONFIGURATION", severity: "error", componentId: "DLY1"
    }));
    const missing = analyzeSchematic(delayCircuit({}).document, selection, "transfer");
    expect(missing.ok).toBe(false);
    expect(missing.diagnostics.join(" ")).toContain("invalid delay");
    const discrete = delayCircuit({ delay: "1n", timeDomain: "discrete" });
    const discreteResult = analyzeSchematic(discrete.document, selection, "transfer");
    expect(discreteResult.ok).toBe(false);
    expect(discreteResult.diagnostics.join(" ")).toContain("discrete-time delay");
    expect(buildStructuralNetlist(discrete.document).diagnostics).toContainEqual(expect.objectContaining({
      code: "UNSUPPORTED_FUNCTION_BLOCK", severity: "error", componentId: "DLY1"
    }));
  });

  it("diagnoses exact delay feedback and allows Padé feedback", () => {
    const source = fixtureComponent("voltageSource", "V1", 80, 160);
    source.variantId = "dc";
    source.values.main = "0";
    const input = fixtureComponent("resistor", "R1", 260, 160);
    input.values.main = "1k";
    const delay = fixtureComponent("delay", "DLY1", 440, 160);
    delay.values.delay = "1n";
    const feedback = fixtureComponent("resistor", "R2", 620, 160);
    feedback.values.main = "1k";
    const document = labeled([
      [source, { p: "SRC", n: "0" }],
      [input, { p: "SRC", n: "IN" }],
      [delay, { in: "IN", out: "OUT" }],
      [feedback, { p: "OUT", n: "IN" }]
    ]);
    const exact = analyzeSchematic(document,
      { inputP: "", inputN: "", outputP: "OUT", outputN: "0", sourceId: "V1" }, "transfer");
    expect(exact.ok).toBe(false);
    expect(exact.diagnostics.join(" ")).toContain("feedback network");
    const exactWithFrequency = analyzeSchematic(document,
      { inputP: "", inputN: "", outputP: "OUT", outputN: "0", sourceId: "V1" }, "transfer", 1e6);
    expect(exactWithFrequency.ok).toBe(false);
    expect(exactWithFrequency.diagnostics.join(" ")).toContain("feedback network");
    expect(exactWithFrequency.frequencyResponse).toBeUndefined();
    delay.values.pade = "2";
    const approximated = analyzeSchematic(document,
      { inputP: "", inputN: "", outputP: "OUT", outputN: "0", sourceId: "V1" }, "transfer");
    expect(approximated.ok, approximated.diagnostics.join(" ")).toBe(true);
  });

  it("exports a matched transmission line with unity buffers", () => {
    const { document, delay } = delayCircuit({ delay: "1n" });
    const design = buildStructuralNetlist(document);
    expect(design.diagnostics.filter(diagnostic => diagnostic.severity === "error")).toEqual([]);
    expect(design.instances.find(instance => instance.componentId === delay.id)).toMatchObject({
      kind: "functionBlock", master: "gmking_delay", params: { delay: "1e-9" }
    });
    const spice = printNetlist(design, "spice");
    const spectre = printNetlist(design, "spectre");
    expect(spice).toContain(".subckt gmking_delay in out delay=0");
    expect(spice).toContain("E_in in_buf 0 in 0 1");
    expect(spice).toContain("T_delay in_buf 0 tl_out 0 Z0=50 TD={delay}");
    expect(spice).toContain("R_term tl_out 0 50");
    expect(spice).toContain("E_out out 0 tl_out 0 1");
    expect(spectre).toContain("T_delay (in_buf 0 tl_out 0) tline z0=50 td=delay");
    expect(spectre).toContain("R_term (tl_out 0) resistor r=50");
  });

  it("projects the Padé order in the properties panel for delay blocks", () => {
    const { document, delay } = delayCircuit({ delay: "1n", pade: "2" });
    expect(delay) .toBeDefined();
    setFunctionBlockField(delay, "pade", "3");
    const input = buildSchematicPropertyPanelInput({
      document, hasSelection: true,
      targets: { components: [delay], wires: [], netLabels: [], junctionPoints: [], notes: [] }
    });
    expect(input.component?.sourceFields).toEqual([
      expect.objectContaining({
        key: "pade", label: "Padé order", options: ["off", "1", "2", "3", "4"],
        value: expect.objectContaining({ state: "uniform", value: "3" })
      })
    ]);
  });
});

describe("exact delay frequency sweeps", () => {
  it("sweeps the exact exponential response with unit magnitude and unwrapped phase slope", () => {
    const { document } = delayCircuit({ delay: "1n" });
    const result = analyzeSchematic(document, selection, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    const sweep = sweepFrequencyResponse(result.transferSummary, result.transferExpression, {
      startHz: 1e6, stopHz: 1e9, points: 101, parameters: {}
    });
    expect(sweep.diagnostics).toEqual([]);
    expect(sweep.samples.every(Boolean)).toBe(true);
    for (const sample of sweep.samples) {
      expect(sample!.magnitude).toBeCloseTo(1, 8);
      expect(sample!.phaseDeg).toBeCloseTo(-360 * sample!.frequencyHz * 1e-9, 7);
    }
    expect(sweep.samples[0]!.phaseDeg).toBeCloseTo(-0.36, 8);
    expect(sweep.samples.at(-1)!.phaseDeg).toBeCloseTo(-360, 7);
  });

  it("uses a symbol assignment only for the sweep and reports a missing value", () => {
    const sweep = sweepFrequencyResponse(undefined, "e^(-s*T)", {
      startHz: 1e6, stopHz: 1e8, points: 21, parameters: { T: 1e-9 }
    });
    expect(sweep.diagnostics).toEqual([]);
    for (const sample of sweep.samples) {
      expect(sample!.magnitude).toBeCloseTo(1, 8);
      expect(sample!.phaseDeg).toBeCloseTo(-360 * sample!.frequencyHz * 1e-9, 7);
    }
    expect(() => sweepFrequencyResponse(undefined, "e^(-s*T)", {
      startHz: 1e6, stopHz: 1e8, points: 21, parameters: {}
    })).toThrow("Supply numeric values for T.");
  });
});
