import { CONTROL_PROBE_KEY } from "../../../src/schematic/controlledSourceModel";
import nerdamer from "nerdamer/all";
import { describe, expect, it } from "vitest";
import { analyzeClosedLoop, analyzeSchematic } from "../../../src/schematic/analysis/analysis";
import { resolveComponentDef } from "../../../src/schematic/catalog";
import { componentPinPoint } from "../../../src/schematic/connectivity";
import { createSchematicDocument } from "../../../src/schematic/document/documentModel";
import { sweepLoopResponse } from "../../../src/schematic/analysis/loopFrequencyResponse";
import type { AnalysisTransferSummary, ComponentInstance, ComponentType, NetLabel, Wire } from "../../../src/schematic/types";
import { component } from "../support/testHelpers";

const cut = { injectionNet: "INJECT", forwardProbeId: "IPX", returnProbeId: "IPY" };

function fig32(options: { passiveLoad?: boolean; bypass?: boolean; unloadedForward?: boolean } = {}) {
  const components: ComponentInstance[] = [];
  const wires: Wire[] = [];
  const netLabels: NetLabel[] = [];
  const branch = (type: ComponentType, ref: string, nodes: Record<string, string>, value?: string) => {
    const part = component(type, ref, 180 * (components.length % 4 + 1), 180 * Math.floor(components.length / 4 + 1));
    const def = resolveComponentDef(part);
    if (def.valueKey && value !== undefined) part.values[def.valueKey] = value;
    components.push(part);
    for (const { id } of def.pins) {
      const start = componentPinPoint(part, id);
      const point = { ...start, x: start.x + 20 * Math.sign(start.x - part.x), y: start.y + (start.x === part.x ? 20 * Math.sign(start.y - part.y) : 0) };
      const wireId = ref + "-" + id;
      wires.push({ id: wireId, points: [start, point], routeMode: "orthogonal" });
      netLabels.push({ id: "label-" + wireId, name: nodes[id], attachment: { wireId, point } });
    }
  };
  const output = options.unloadedForward ? "ACTIVE" : "OUT";
  branch("voltageSource", "V1", { p: "VIN", n: "0" }, "1");
  branch("resistor", "RIN", { p: "VIN", n: "CTRL" }, options.passiveLoad ? "RIN" : "ZS");
  branch("resistor", "RF", { p: "CTRL", n: output }, options.passiveLoad ? "RF" : "ZF");
  branch("voltageProbe", "VP1", { p: "CTRL", n: "0" });
  branch("vccs", "G1", { p: "ACTIVE", n: "0" }, "GM");
  components.at(-1)!.values[CONTROL_PROBE_KEY] = "VP1";
  branch("resistor", "RL", { p: output, n: "0" }, options.passiveLoad ? "RL" : "ZL");
  if (options.passiveLoad) {
    branch("resistor", "RO1", { p: output, n: "0" }, "RO");
    branch("capacitor", "CL1", { p: output, n: "0" }, "CL");
  }
  branch("iprobe", "IPX", { p: "INJECT", n: "OUT" });
  // Reverse this probe to exercise automatic sign correction at the cut.
  branch("iprobe", "IPY", { p: "ACTIVE", n: "INJECT" });
  if (options.bypass) branch("resistor", "RX", { p: "INJECT", n: "0" }, "RX");
  return createSchematicDocument({ components, wires, netLabels });
}

function expectExact(actual: string, expected: string) {
  const a = nerdamer("rationalize(" + actual + ")");
  const e = nerdamer(expected);
  expect(nerdamer("expand((" + a.numerator() + ")*(" + e.denominator() + ")-(" + e.numerator() + ")*(" + a.denominator() + "))")
    .toString()).toBe("0");
}

describe("closed-loop current injection at an explicit cut", () => {
  it("measures Fig. 32 return ratio and current conservation", () => {
    const result = analyzeClosedLoop(fig32(), cut);
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    expectExact(result.transferExpression!, "GM*ZL*ZS/(ZS+ZF+ZL)");
    expectExact("(" + result.loopCurrents!.ix + ")+(" + result.loopCurrents!.iy + ")", "1");
  });

  it("retains source impedance, feedback load, and the output pole in the closed circuit", () => {
    const doc = fig32({ passiveLoad: true });
    const loop = analyzeClosedLoop(doc, cut);
    const closed = analyzeSchematic(doc, { sourceId: "V1", inputP: "", inputN: "", outputP: "OUT", outputN: "0" }, "transfer");
    expect(loop.ok, loop.diagnostics.join(" ")).toBe(true);
    expect(closed.ok, closed.diagnostics.join(" ")).toBe(true);
    const loadConductance = "(RL+RO+s*CL*RL*RO)";
    const denominator = "(RIN+RF)*" + loadConductance + "+RL*RO";
    expectExact(loop.transferExpression!, "GM*RL*RO*RIN/(" + denominator + ")");
    expectExact(closed.transferExpression!, "RL*RO*(1-GM*RF)/(" + denominator + "+GM*RL*RO*RIN)");
  });

  it("reports an unobserved branch at the injection node", () => {
    expect(analyzeClosedLoop(fig32({ bypass: true }), cut)).toMatchObject({ ok: false, targets: ["RX"] });
  });

  it("reports an undefined return ratio for zero ix", () => {
    const result = analyzeClosedLoop(fig32({ unloadedForward: true }), cut);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join(" ")).toContain("ix is zero");
  });

  it("evaluates the Fig. 32 unity crossing and phase margin from the same exact coefficients", () => {
    const result = analyzeClosedLoop(fig32({ passiveLoad: true }), cut);
    const sweep = sweepLoopResponse(result.transferSummary!, {
      startHz: 1e2, stopHz: 1e8, parameters: { GM: 0.02, RIN: 1000, RF: 9000, RL: 20000, RO: 20000, CL: 1e-9 }
    });
    expect(sweep.unityCrossings).toHaveLength(1);
    expect(sweep.unityCrossings[0].frequencyHz).toBeCloseTo(Math.sqrt(99) * 2e5 / (2 * Math.PI), 2);
    expect(sweep.unityCrossings[0].phaseMarginDeg).toBeCloseTo(180 - Math.atan(Math.sqrt(99)) * 180 / Math.PI, 5);
    expect(sweep.phaseCrossings).toEqual([]);
    expect(sweep.diagnostics.join(" ")).toContain("No negative-real-axis");
  });

  it("reports missing parameters and empty crossing ranges", () => {
    const summary: AnalysisTransferSummary = {
      numerator: { coefficients: ["A"] }, denominator: { coefficients: ["1"] },
      dcTex: "", compactTex: "", expandedTex: ""
    };
    const options = { startHz: 1, stopHz: 1000 };
    expect(() => sweepLoopResponse(summary, { ...options, parameters: {} })).toThrow("Supply numeric values for A.");
    const result = sweepLoopResponse(summary, { ...options, parameters: { A: 0.5 } });
    expect(result.unityCrossings).toEqual([]);
    expect(result.phaseCrossings).toEqual([]);
    expect(result.diagnostics).toEqual([
      "No 0 dB crossing found in the sweep range.",
      "No negative-real-axis phase crossing found in the sweep range."
    ]);
  });

  it("retains multiple unity crossings and reports gain margin at a negative-real-axis crossing", () => {
    const summary = (numerator: string[], denominator: string[]): AnalysisTransferSummary => ({
      numerator: { coefficients: numerator }, denominator: { coefficients: denominator },
      dcTex: "", compactTex: "", expandedTex: ""
    });
    const options = { startHz: 1e-3, stopHz: 10, parameters: {} };
    const bandPass = sweepLoopResponse(summary(["0", "4"], ["1", "1", "1"]), options);
    expect(bandPass.unityCrossings).toHaveLength(2);
    expect(bandPass.diagnostics).toContain("Multiple loop crossings found.");
    const thirdOrder = sweepLoopResponse(summary(["4"], ["1", "3", "3", "1"]), options);
    expect(thirdOrder.phaseCrossings).toHaveLength(1);
    expect(thirdOrder.phaseCrossings[0].frequencyHz).toBeCloseTo(Math.sqrt(3) / (2 * Math.PI), 6);
    expect(thirdOrder.phaseCrossings[0].gainMarginDb).toBeCloseTo(20 * Math.log10(2), 5);
  });
});
