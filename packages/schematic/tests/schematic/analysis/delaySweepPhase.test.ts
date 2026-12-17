import { describe, expect, it } from "vitest";
import { analyzeSchematic } from "../../../src/schematic/analysis/analysis";
import { sweepFrequencyResponse } from "../../../src/schematic/analysis/frequencyResponse";
import { resolveComponentDef } from "../../../src/schematic/catalog";
import { componentPinPoint } from "../../../src/schematic/connectivity";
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

function delayCircuit(delay: string) {
  const delayBlock = fixtureComponent("delay", "DLY1", 300, 160);
  delayBlock.values.delay = delay;
  const source = fixtureComponent("voltageSource", "V1", 80, 160);
  source.variantId = "dc";
  source.values.main = "0";
  const load = fixtureComponent("resistor", "R1", 520, 160);
  load.values.main = "1k";
  return labeled([
    [source, { p: "IN", n: "0" }],
    [delayBlock, { in: "IN", out: "OUT" }],
    [load, { p: "OUT", n: "0" }]
  ]);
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
  return labeled([
    [source, { p: "IN", n: "0" }],
    [delay, { in: "IN", out: "MID" }],
    [resistor, { p: "MID", n: "OUT" }],
    [capacitor, { p: "OUT", n: "0" }]
  ]);
}

const selection = { inputP: "", inputN: "", outputP: "OUT", outputN: "0", sourceId: "V1" };

describe("exact delay sparse and high-start phase sweeps", () => {
  it("unwraps both cycles for 250 MHz to 1 GHz at two points", () => {
    const result = analyzeSchematic(delayCircuit("1n"), selection, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    const sweep = sweepFrequencyResponse(result.transferSummary, result.transferExpression, {
      startHz: 250e6, stopHz: 1e9, points: 2, parameters: {}
    });
    expect(sweep.diagnostics).toEqual([]);
    expect(sweep.samples).toHaveLength(2);
    expect(sweep.samples[0]!.magnitude).toBeCloseTo(1, 9);
    expect(sweep.samples[1]!.magnitude).toBeCloseTo(1, 9);
    expect(sweep.samples[0]!.phaseDeg).toBeCloseTo(-90, 7);
    expect(sweep.samples[1]!.phaseDeg).toBeCloseTo(-360, 7);
  });

  it("keeps the starting reference and winding from 1.25 GHz to 2 GHz", () => {
    const result = analyzeSchematic(delayCircuit("1n"), selection, "transfer");
    const sweep = sweepFrequencyResponse(result.transferSummary, result.transferExpression, {
      startHz: 1.25e9, stopHz: 2e9, points: 2, parameters: {}
    });
    expect(sweep.diagnostics).toEqual([]);
    expect(sweep.samples[0]!.phaseDeg).toBeCloseTo(-450, 7);
    expect(sweep.samples[1]!.phaseDeg).toBeCloseTo(-720, 7);
  });

  it("keeps sparse parameterized delay phases correct", () => {
    const result = analyzeSchematic(delayCircuit("T"), selection, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    const sweep = sweepFrequencyResponse(result.transferSummary, result.transferExpression, {
      startHz: 250e6, stopHz: 1e9, points: 2, parameters: { T: 1e-9 }
    });
    expect(sweep.diagnostics).toEqual([]);
    expect(sweep.samples[0]!.phaseDeg).toBeCloseTo(-90, 7);
    expect(sweep.samples[1]!.phaseDeg).toBeCloseTo(-360, 7);
  });

  it("combines the exact delay and first-order RC phase at sparse and dense grids", () => {
    const result = analyzeSchematic(delayRcCircuit(), selection, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    const rcSeconds = 1e-9;
    for (const options of [
      { startHz: 250e6, stopHz: 1e9, points: 2 },
      { startHz: 1e3, stopHz: 1e9, points: 101 }
    ]) {
      const sweep = sweepFrequencyResponse(result.transferSummary, result.transferExpression, {
        ...options, parameters: {}
      });
      expect(sweep.diagnostics).toEqual([]);
      expect(sweep.samples.every(Boolean)).toBe(true);
      for (const sample of sweep.samples) {
        const omega = 2 * Math.PI * sample!.frequencyHz;
        expect(sample!.magnitude).toBeCloseTo(1 / Math.hypot(1, omega * rcSeconds), 8);
        expect(sample!.phaseDeg).toBeCloseTo(
          -360 * sample!.frequencyHz * 1e-9 - Math.atan(omega * rcSeconds) * 180 / Math.PI, 7
        );
      }
    }
  });

  it("reports an explicit diagnostic when an exponential phase branch is not uniform", () => {
    const sweep = sweepFrequencyResponse(undefined, "e^(-s*T)+1", {
      startHz: 250e6, stopHz: 1e9, points: 2, parameters: { T: 1e-9 }
    });
    expect(sweep.diagnostics).toContain(
      "The exact delay phase branch could not be determined reliably; use a denser sweep or a rational approximation."
    );
  });
});
