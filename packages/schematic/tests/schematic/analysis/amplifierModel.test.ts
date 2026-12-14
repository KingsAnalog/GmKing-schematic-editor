import { describe, expect, it } from "vitest";
import { analyzeDifferential, analyzeSchematic } from "../../../src/schematic/analysis/analysis";
import { exactRationalPolynomial } from "../../../src/schematic/analysis/rationalPolynomial";
import { resolveComponentDef } from "../../../src/schematic/catalog";
import { setComponentPinVisibility } from "../../../src/schematic/pinConfigurationModel";
import { restoreSchematicDocument } from "../../../src/schematic/document/documentModel";
import { componentPinPoint } from "../../../src/schematic/connectivity";
import { resolveComponentVisualModel } from "../../../src/schematic/componentVisualModel";
import { buildStructuralNetlist, printNetlist } from "../../../src/schematic/netlist/index";
import { parseSchematicDocumentFile, serializeSchematicDocumentFile } from "../../../src/schematic/schematicDocumentCodec";
import type { ComponentInstance, NetLabel } from "../../../src/schematic/types";
import { fixtureComponent, fixtureWire } from "../support/fixtures";
import { fixtureDocument } from "../support/fixtureDocument";
import { isDifferentialAmplifier, type BehavioralAmplifier } from "../../../src/schematic/amplifierModel";

function labeled(parts: [ComponentInstance, Record<string, string>][]) {
  const netLabels: NetLabel[] = [];
  const wires = parts.flatMap(([part, names]) => resolveComponentDef(part).pins.map(pin => {
    const start = componentPinPoint(part, pin.id);
    const supply = pin.id === "vdd" || pin.id === "vss";
    const point = supply || pin.x === 0
      ? { x: start.x, y: start.y + Math.sign(pin.y || 1) * 20 }
      : { x: start.x + Math.sign(pin.x) * 20, y: start.y };
    const id = part.id + "-" + pin.id;
    netLabels.push({ id: "label-" + id, name: names[pin.id], attachment: { wireId: id, point } });
    return fixtureWire(id, [start, point]);
  }));
  return fixtureDocument({ components: parts.map(([part]) => part), wires, netLabels });
}

function circuit(type: BehavioralAmplifier, params: Record<string, string>, options: {
  differentialInput?: boolean; supplies?: boolean; duplicate?: boolean; mismatch?: boolean; follower?: boolean
} = {}) {
  const diff = isDifferentialAmplifier(type);
  const amp = fixtureComponent(type, "U1", 160, 100);
  amp.values = { main: "10", ...params };
  const load = fixtureComponent("resistor", "RL", 350, 150);
  load.values.main = "1k";
  const secondLoad = fixtureComponent("resistor", "RL2", 350, 300);
  secondLoad.values.main = "2k";
  const inputN = options.differentialInput ? "INN" : "0";
  const outputN = diff ? "OUTN" : "0";
  const ampNets = { inp: "IN", inn: options.follower ? "OUT" : inputN, out: "OUT", outp: "OUT", outn: outputN, vdd: "SUPPLY", vss: "0" };
  const parts: [ComponentInstance, Record<string, string>][] = [
    [amp, ampNets], [load, { p: "OUT", n: options.mismatch ? "0" : outputN }]
  ];
  if (options.mismatch) parts.push([secondLoad, { p: outputN, n: "0" }]);
  if (options.supplies) {
    setComponentPinVisibility(amp, "vdd", true);
    setComponentPinVisibility(amp, "vss", true);
    const power = fixtureComponent("voltageSource", "VDD1", 500, 250);
    power.values.main = "1.8";
    parts.push([power, { p: "SUPPLY", n: "0" }]);
  }
  if (options.duplicate) {
    const duplicate = fixtureComponent(type, "U2", 160, 280);
    duplicate.values = { ...amp.values, main: "20" };
    parts.push([duplicate, { ...ampNets, out: "OUT2", outp: "OUT2", outn: "OUTN2" }]);
  }
  return { document: labeled(parts), ports: { inputP: "IN", inputN, outputP: "OUT", outputN }, amp };
}

function equal(expression: string | undefined, expected: string) {
  expect(expression).toBeDefined();
  expect(exactRationalPolynomial("(" + expression + ")-(" + expected + ")").numerator,
    String(expression) + " != " + expected).toBe("0");
}

describe("amplifier macro-model", () => {
  it.each([
    ["opAmp", "10"], ["diffAmp", "10"], ["ota", "-10000"], ["diffOta", "-10000"]
  ] as const)("preserves the ideal %s model and exports the instance in both formats", (type, expected) => {
    const { document, ports } = circuit(type, {});
    const result = analyzeSchematic(document, ports, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    equal(result.transferExpression, expected);
    const design = buildStructuralNetlist(document);
    expect(design.instances.find(part => part.type === type)).toMatchObject({ ref: "XU1", kind: "amplifier", params: { gain: "10" } });
    const source = type === "opAmp" || type === "diffAmp" ? "E_out" : "G_out";
    for (const format of ["spice", "spectre"] as const) {
      const netlist = printNetlist(design, format);
      expect(netlist).toContain(source);
      expect(netlist).toContain("gmking_");
      expect(netlist.indexOf("schematic")).toBeLessThan(netlist.indexOf("gmking_"));
    }
  });

  it("derives loaded gain, Zin and Zout with output capacitance and a symbolic internal RC", () => {
    const { document, ports } = circuit("opAmp", {
      "amp:rin": "1k", "amp:ro": "100", "amp:cout": "1u", "amp:r2": "R2", "amp:c2": "C2"
    });
    const result = analyzeSchematic(document, ports);
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    equal(result.transferExpression, "10/(1+s*R2*C2)/(1+100/1000+100*s/1000000)");
    equal(result.inputImpedanceExpression, "1000");
    equal(result.outputImpedanceExpression, "1/(1/100+1/1000+s/1000000)");
    const ideal = analyzeSchematic(document, { ...ports, smallSignal: { U1: { ro: "off", cout: "off", r2: "off", c2: "off" } } }, "transfer");
    expect(ideal.ok, ideal.diagnostics.join(" ")).toBe(true);
    equal(ideal.transferExpression, "10");
  });

  it("solves a voltage follower with the configured internal pole inside its feedback loop", () => {
    const { document, ports } = circuit("opAmp", { main: "20", "amp:r2": "R2", "amp:c2": "C2" }, { follower: true });
    const result = analyzeSchematic(document, ports, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    equal(result.transferExpression, "20/(21+s*R2*C2)");
  });

  it("resolves output common mode and both asymmetric output loads without changing differential current polarity", () => {
    const { document, ports } = circuit("diffOta", { main: "2m", "amp:ro": "5k", "amp:vcm": "0.9", "amp:rcm": "1k" },
      { differentialInput: true, mismatch: true });
    const result = analyzeDifferential(document, ports);
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    const mid = result.differentialResults;
    expect(mid?.differential.transferExpression).toBeDefined();
    equal(mid?.differential.transferExpression, "-140/39");
    equal(mid?.common.transferExpression, "0");
  });

  it("round-trips model parameters and optional supply leads and emits one definition per topology", () => {
    const { document, amp } = circuit("opAmp", {
      "amp:gbw": "1 MHz", "amp:fp2": "30M", "amp:ro": "50", "amp:slew": "1M", "amp:headroom": "0.1"
    }, { supplies: true, duplicate: true });
    const copy = parseSchematicDocumentFile(serializeSchematicDocumentFile(document));
    expect(copy.components[0].values).toMatchObject(amp.values);
    const original = resolveComponentVisualModel({ ...amp, values: {} });
    const powered = resolveComponentVisualModel(amp);
    expect(original.visiblePinIds.has("vdd")).toBe(false);
    expect(powered.visiblePinIds.has("vdd")).toBe(true);
    expect(powered.pinMarksPath).not.toBe(original.pinMarksPath);
    const short = resolveComponentVisualModel({ ...amp, values: { ...amp.values, shortPin: "true" } });
    expect(short.def.pins.find(pin => pin.id === "vdd")?.y).toBeGreaterThan(-60);
    expect(short.pinMarksPath).not.toBe(powered.pinMarksPath);
    expect(short.pinMarksPath).not.toBe("");
    const design = buildStructuralNetlist(copy);
    expect(design.diagnostics.filter(item => item.severity === "error")).toEqual([]);
    const [first, second] = design.instances.filter(part => part.kind === "amplifier");
    expect(first.nodes.slice(-2)).toEqual(["SUPPLY", "0"]);
    expect(first.master).toBe(second.master);
    expect(first.params).toMatchObject({ gain: "10", gbw: "1000000", slew: "1000000" });
    for (const format of ["spice", "spectre"] as const) {
      const netlist = printNetlist(design, format);
      expect(netlist.split((format === "spice" ? ".subckt " : "subckt ") + first.master).length).toBe(2);
      expect(netlist).toContain("Bi_p1");
      expect(netlist).toContain("Bv_out");
      expect(netlist).toContain("min(max(");
    }
  });

  it.each([
    ["opAmp", -20], ["ota", -20], ["diffAmp", -40], ["diffOta", -40]
  ] as const)("moves both %s supply pins and keeps their leads attached", (type, x) => {
    const { amp } = circuit(type, {}, { supplies: true });
    const view = resolveComponentVisualModel(amp);
    const pins = view.def.pins.filter(pin => pin.id === "vdd" || pin.id === "vss");
    expect(pins.map(pin => [pin.id, pin.x, pin.y])).toEqual([["vdd", x, -50], ["vss", x, 50]]);
    for (const pin of pins) {
      expect(view.pinMarksPath).toContain("M " + (view.def.size.width / 2 + x) + " " + (view.def.size.height / 2 + pin.y));
    }
    const half = resolveComponentDef({ ...amp, scale: 0.5 });
    expect(half.pins.filter(pin => pin.id === "vdd" || pin.id === "vss").map(pin => pin.y)).toEqual([-30, 30]);
  });

  it("keeps wires and labels on supplies connected from their former positions", () => {
    const { document } = circuit("opAmp", {}, { supplies: true });
    const envelope = JSON.parse(serializeSchematicDocumentFile(document));
    const old = envelope.schematic as typeof document;
    for (const [pin, dy] of [["vdd", -10], ["vss", 10]] as const) {
      const wireId = "U1-" + pin;
      const wire = old.wires.find(item => item.id === wireId)!;
      wire.points = wire.points.map(point => ({ x: point.x - 10, y: point.y + dy }));
      const label = old.netLabels.find(item => item.attachment.wireId === wireId)!;
      label.attachment.point = wire.points.at(-1)!;
    }
    for (const restored of [parseSchematicDocumentFile(JSON.stringify(envelope)), restoreSchematicDocument(old)]) {
      expect(restored.wires.length).toBeGreaterThanOrEqual(old.wires.length + 2);
      const labels = (doc: typeof document) => doc.netLabels.map(label => [label.id, label.name, label.attachment.point]);
      expect(labels(restored)).toEqual(labels(old));
      expect(buildStructuralNetlist(restored).instances.find(part => part.ref === "XU1")?.nodes.slice(-2))
        .toEqual(["SUPPLY", "0"]);
      expect(parseSchematicDocumentFile(serializeSchematicDocumentFile(restored)).wires).toEqual(restored.wires);
    }
    old.wires.find(item => item.id === "U1-vdd")!.points[0].y -= 10;
    expect(() => parseSchematicDocumentFile(JSON.stringify(envelope))).toThrow(/same grid position/);
  });

  it("diagnoses a third internal pole and a swing limiter with no supply", () => {
    const { document, ports } = circuit("opAmp", {
      "amp:gbw": "1M", "amp:fp2": "10M", "amp:ro": "50", "amp:cout": "1p"
    });
    expect(analyzeSchematic(document, ports).diagnostics.join(" ")).toContain("At most two poles");
    expect(buildStructuralNetlist(document).diagnostics.some(item => item.code === "INVALID_AMPLIFIER_MODEL")).toBe(true);
    const missing = circuit("opAmp", { "amp:headroom": "0" });
    expect(buildStructuralNetlist(missing.document).diagnostics.some(item => item.code === "AMPLIFIER_SUPPLY_REQUIRED")).toBe(true);
  });
});
