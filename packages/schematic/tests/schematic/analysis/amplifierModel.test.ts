import { describe, expect, it } from "vitest";
import { analyzeDifferential, analyzeSchematic } from "../../../src/schematic/analysis/analysis";
import { smallSignalParameters } from "../../../src/schematic/analysis/smallSignalModel";
import { exactRationalPolynomial } from "../../../src/schematic/analysis/rationalPolynomial";
import { resolveComponentDef } from "../../../src/schematic/catalog";
import { setComponentPinVisibility } from "../../../src/schematic/pinConfigurationModel";
import { restoreSchematicDocument } from "../../../src/schematic/document/documentModel";
import { componentPinPoint } from "../../../src/schematic/connectivity";
import { resolveComponentVisualModel } from "../../../src/schematic/componentVisualModel";
import { buildStructuralNetlist, printNetlist } from "../../../src/schematic/netlist/index";
import { parseSchematicDocumentFile, serializeSchematicDocumentFile } from "../../../src/schematic/schematicDocumentCodec";
import { executeSchematicPropertyBatchCommand } from "../../../src/schematic/propertyBatchCommands";
import { buildSchematicPropertyPanelInput } from "../../../src/schematic/propertyPanelProjection";
import { createSchematicDocumentHistoryAdapter } from "../support/documentHistory";
import type { ComponentInstance, NetLabel } from "../../../src/schematic/types";
import { fixtureComponent, fixtureWire } from "../support/fixtures";
import { fixtureDocument } from "../support/fixtureDocument";
import {
  amplifierPoleModes,
  isDifferentialAmplifier,
  type BehavioralAmplifier
} from "../../../src/schematic/amplifierModel";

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

  it.each([
    ["100", "100000"], ["40", "100"], ["0", "1"], ["-20", "0.1"]
  ] as const)("edits and displays opAmp/diffAmp gain in dB (%s dB -> %s V/V)", (db, linear) => {
    for (const type of ["opAmp", "diffAmp"] as const) {
      const { document, ports, amp } = circuit(type, { main: "10" });
      const selection = { selectedIds: [amp.id], selectedNoteIds: [] };
      const projectValue = () => buildSchematicPropertyPanelInput({
        document, hasSelection: true,
        targets: { components: [amp], wires: [], junctionPoints: [], netLabels: [], notes: [] }
      }).component?.value;
      expect(projectValue()).toMatchObject({ label: "Gain", unit: "dB",
        value: expect.objectContaining({ state: "uniform", value: "20" }) });
      const history = createSchematicDocumentHistoryAdapter(document);
      const edited = executeSchematicPropertyBatchCommand(document, selection, { kind: "component-value", value: db });
      expect(edited).toMatchObject({ changed: true });
      expect(amp.values.main).toBe(linear);
      expect(projectValue()).toMatchObject({ label: "Gain", unit: "dB",
        value: expect.objectContaining({ state: "uniform", value: db === "-20" ? "-20" : db }) });
      history.push(document);
      expect(history.undo()!.components.find(component => component.id === amp.id)?.values.main).toBe("10");
      expect(history.redo()!.components.find(component => component.id === amp.id)?.values.main).toBe(linear);
      const result = analyzeSchematic(document, ports, "transfer");
      expect(result.ok, result.diagnostics.join(" ")).toBe(true);
      equal(result.transferExpression, linear);
      const design = buildStructuralNetlist(document);
      expect(design.instances.find(instance => instance.componentId === amp.id)).toMatchObject({ params: { gain: linear } });
      for (const format of ["spice", "spectre"] as const) {
        expect(printNetlist(design, format)).toContain(`gain=${linear}`);
      }
      const restored = parseSchematicDocumentFile(serializeSchematicDocumentFile(document));
      const restoredAmp = restored.components.find(component => component.id === amp.id)!;
      expect(restoredAmp.values.main).toBe(linear);
      const restoredValue = buildSchematicPropertyPanelInput({
        document: restored, hasSelection: true,
        targets: { components: [restoredAmp], wires: [], junctionPoints: [], netLabels: [], notes: [] }
      }).component?.value;
      expect(restoredValue).toMatchObject({ label: "Gain", unit: "dB",
        value: expect.objectContaining({ state: "uniform", value: db === "-20" ? "-20" : db }) });
    }
  });

  it("preserves inverting and symbolic linear gain while presenting numeric gain in dB", () => {
    const { document, amp } = circuit("opAmp", { main: "-10" });
    const selection = { selectedIds: [amp.id], selectedNoteIds: [] };
    const projectValue = () => buildSchematicPropertyPanelInput({
      document, hasSelection: true,
      targets: { components: [amp], wires: [], junctionPoints: [], netLabels: [], notes: [] }
    }).component?.value;
    expect(projectValue()).toMatchObject({ label: "Gain (inverting)", unit: "dB",
      value: expect.objectContaining({ state: "uniform", value: "20" }) });
    expect(executeSchematicPropertyBatchCommand(document, selection, { kind: "component-value", value: "40" }))
      .toMatchObject({ changed: true });
    expect(amp.values.main).toBe("-100");
    expect(projectValue()).toMatchObject({ label: "Gain (inverting)", unit: "dB",
      value: expect.objectContaining({ state: "uniform", value: "40" }) });

    const symbolic = circuit("diffAmp", { main: "Av" });
    const symbolicValue = buildSchematicPropertyPanelInput({
      document: symbolic.document, hasSelection: true,
      targets: { components: [symbolic.amp], wires: [], junctionPoints: [], netLabels: [], notes: [] }
    }).component?.value;
    expect(symbolicValue).toMatchObject({ label: "Gain (symbol)",
      value: expect.objectContaining({ state: "uniform", value: "Av" }) });
    expect(symbolicValue).not.toHaveProperty("unit");
    expect(executeSchematicPropertyBatchCommand(symbolic.document,
      { selectedIds: [symbolic.amp.id], selectedNoteIds: [] },
      { kind: "component-value", value: "Av2" })).toMatchObject({ changed: true });
    expect(symbolic.amp.values.main).toBe("Av2");
    const invalid = executeSchematicPropertyBatchCommand(symbolic.document,
      { selectedIds: [symbolic.amp.id], selectedNoteIds: [] },
      { kind: "component-value", value: "bad value" });
    expect(invalid.changed).toBe(false);
    expect(symbolic.amp.values.main).toBe("Av2");
  });

  it("uses explicit pole modes and ignores retained fields from the inactive combination", () => {
    const explicit = circuit("opAmp", {
      main: "100",
      "amp:primaryPole": "gbw", "amp:gbw": "1M", "amp:fp1": "10",
      "amp:secondaryPole": "rc", "amp:r2": "1k", "amp:c2": "1p", "amp:fp2": "30M"
    });
    const clean = circuit("opAmp", {
      main: "100",
      "amp:primaryPole": "gbw", "amp:gbw": "1M",
      "amp:secondaryPole": "rc", "amp:r2": "1k", "amp:c2": "1p"
    });
    const left = analyzeSchematic(explicit.document, explicit.ports);
    const right = analyzeSchematic(clean.document, clean.ports);
    expect(left.ok, left.diagnostics.join(" ")).toBe(true);
    expect(right.ok, right.diagnostics.join(" ")).toBe(true);
    expect(left.transferExpression).toBe(right.transferExpression);
    const design = buildStructuralNetlist(explicit.document);
    expect(design.diagnostics.filter(item => item.severity === "error")).toEqual([]);
    const instance = design.instances.find(candidate => candidate.componentId === explicit.amp.id)!;
    expect(instance.params).toMatchObject({ gain: "100", gbw: "1000000", r2: "1000", c2: "1e-12" });
    expect(instance.params).not.toHaveProperty("fp1");
    expect(instance.params).not.toHaveProperty("fp2");
    for (const format of ["spice", "spectre"] as const) {
      const text = printNetlist(design, format);
      expect(text).not.toContain("fp1=");
      expect(text).not.toContain("fp2=");
    }
  });

  it("infers legacy pole modes and diagnoses conflicts and incomplete selections", () => {
    expect(amplifierPoleModes({ ref: "U1", values: { "amp:gbw": "1M", "amp:fp2": "10M" } }))
      .toEqual({ primary: "gbw", secondary: "fp2", errors: [] });
    expect(amplifierPoleModes({ ref: "U1", values: { "amp:r2": "1k", "amp:c2": "1p" } }))
      .toEqual({ primary: "off", secondary: "rc", errors: [] });
    const conflictPrimary = circuit("opAmp", { "amp:gbw": "1M", "amp:fp1": "10" });
    const primaryResult = analyzeSchematic(conflictPrimary.document, conflictPrimary.ports);
    expect(primaryResult.ok).toBe(false);
    expect(primaryResult.diagnostics.join(" ")).toContain("Set GBW or the dominant pole, one at a time.");
    expect(buildStructuralNetlist(conflictPrimary.document).diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "INVALID_AMPLIFIER_MODEL", severity: "error" })
    ]));
    const conflictSecondary = circuit("diffAmp", { "amp:fp2": "10M", "amp:r2": "1k", "amp:c2": "1p" });
    expect(analyzeSchematic(conflictSecondary.document, conflictSecondary.ports).diagnostics.join(" "))
      .toContain("Set the second pole as a frequency or as R and C, one at a time.");
    const missingRc = circuit("opAmp", { "amp:secondaryPole": "rc", "amp:r2": "1k" });
    expect(analyzeSchematic(missingRc.document, missingRc.ports).diagnostics.join(" "))
      .toContain("Set both second-pole R and C.");
    const otaMissingRo = circuit("ota", { "amp:primaryPole": "gbw", "amp:gbw": "1M" });
    expect(analyzeSchematic(otaMissingRo.document, otaMissingRo.ports).diagnostics.join(" "))
      .toContain("OTA GBW requires a finite output resistance.");
    const thirdPole = circuit("opAmp", {
      "amp:primaryPole": "gbw", "amp:gbw": "1M",
      "amp:secondaryPole": "fp2", "amp:fp2": "10M", "amp:cout": "1p", "amp:ro": "50"
    });
    expect(analyzeSchematic(thirdPole.document, thirdPole.ports).diagnostics.join(" ")).toContain("At most two poles");
    const slewWithoutPole = circuit("opAmp", { "amp:slew": "1M" });
    expect(buildStructuralNetlist(slewWithoutPole.document).diagnostics
      .some(item => item.message.includes("Slew rate needs a dominant pole"))).toBe(true);
  });

  it("applies analysis-panel pole overrides through inferred modes without changing document values", () => {
    const { document, ports, amp } = circuit("opAmp", { main: "100" });
    const originalValues = JSON.stringify(amp.values);
    const baseline = analyzeSchematic(document, ports, "transfer");
    expect(baseline.ok, baseline.diagnostics.join(" ")).toBe(true);
    equal(baseline.transferExpression, "100");
    expect(baseline.transferSummary?.denominator.numericRoots ?? []).toEqual([]);

    const overridden = analyzeSchematic(document, {
      ...ports, smallSignal: { [amp.id]: { fp1: "10k" } }
    }, "transfer");
    expect(overridden.ok, overridden.diagnostics.join(" ")).toBe(true);
    expect(overridden.transferSummary?.dcTex).toBe("100");
    const roots = overridden.transferSummary?.denominator.numericRoots ?? [];
    expect(roots).toHaveLength(1);
    expect(roots[0].real).toBeCloseTo(-2 * Math.PI * 10_000, 3);
    expect(roots[0].imaginary).toBeCloseTo(0, 3);
    expect(overridden.transferExpression).not.toBe(baseline.transferExpression);
    expect(JSON.stringify(amp.values)).toBe(originalValues);
    expect(amp.values).not.toHaveProperty("amp:fp1");

    const cancelled = analyzeSchematic(document, {
      ...ports, smallSignal: { [amp.id]: { fp1: "off" } }
    }, "transfer");
    expect(cancelled.ok, cancelled.diagnostics.join(" ")).toBe(true);
    equal(cancelled.transferExpression, "100");
    expect(cancelled.transferSummary?.denominator.numericRoots ?? []).toEqual([]);
  });

  it("ignores inactive explicit pole overrides and diagnoses active override conflicts", () => {
    const explicit = circuit("opAmp", {
      main: "100",
      "amp:primaryPole": "gbw", "amp:gbw": "1M", "amp:fp1": "20",
      "amp:secondaryPole": "fp2", "amp:fp2": "10M", "amp:r2": "1k", "amp:c2": "1p"
    });
    const normal = analyzeSchematic(explicit.document, explicit.ports, "transfer");
    const stale = analyzeSchematic(explicit.document, {
      ...explicit.ports,
      smallSignal: { [explicit.amp.id]: { fp1: "10k", r2: "5k", c2: "2p" } }
    }, "transfer");
    expect(stale.ok, stale.diagnostics.join(" ")).toBe(true);
    expect(stale.transferExpression).toBe(normal.transferExpression);

    const explicitOff = circuit("opAmp", {
      main: "100", "amp:primaryPole": "off", "amp:gbw": "1M",
      "amp:secondaryPole": "off", "amp:fp2": "10M"
    });
    const off = analyzeSchematic(explicitOff.document, {
      ...explicitOff.ports,
      smallSignal: { [explicitOff.amp.id]: { gbw: "5M", fp2: "20M" } }
    }, "transfer");
    expect(off.ok, off.diagnostics.join(" ")).toBe(true);
    equal(off.transferExpression, "100");

    const conflict = circuit("opAmp", { main: "100", "amp:gbw": "1M" });
    const conflictResult = analyzeSchematic(conflict.document, {
      ...conflict.ports,
      smallSignal: { [conflict.amp.id]: { fp1: "10k" } }
    }, "transfer");
    expect(conflictResult.ok).toBe(false);
    expect(conflictResult.diagnostics.join(" ")).toContain("Set GBW or the dominant pole, one at a time.");

    const missingRc = circuit("opAmp", { main: "100" });
    const missingResult = analyzeSchematic(missingRc.document, {
      ...missingRc.ports,
      smallSignal: { [missingRc.amp.id]: { r2: "1k" } }
    }, "transfer");
    expect(missingResult.ok).toBe(false);
    expect(missingResult.diagnostics.join(" ")).toContain("Set both second-pole R and C.");
  });

  it("projects only the explicitly selected pole groups into analysis-panel fields", () => {
    const amp = fixtureComponent("opAmp", "U1", 0, 0);
    amp.values = {
      "amp:primaryPole": "gbw", "amp:gbw": "1M", "amp:fp1": "10",
      "amp:secondaryPole": "rc", "amp:r2": "1k", "amp:c2": "1p", "amp:fp2": "10M"
    };
    expect(Object.keys(smallSignalParameters(amp)!)).toEqual(["rin", "ro", "gbw", "r2", "c2", "cout"]);

    amp.values["amp:primaryPole"] = "off";
    amp.values["amp:secondaryPole"] = "off";
    expect(Object.keys(smallSignalParameters(amp)!)).toEqual(["rin", "ro", "cout"]);

    delete amp.values["amp:primaryPole"];
    delete amp.values["amp:secondaryPole"];
    expect(Object.keys(smallSignalParameters(amp)!)).toEqual(["rin", "ro", "gbw", "fp1", "fp2", "r2", "c2", "cout"]);
  });

  it("switches pole modes in batch while retaining inactive values and supports undo/redo", () => {
    const make = (ref: string) => {
      const amp = fixtureComponent("opAmp", ref, 160, 100);
      amp.values = {
        main: "10",
        "amp:primaryPole": "gbw", "amp:gbw": "1M", "amp:fp1": "10",
        "amp:secondaryPole": "fp2", "amp:fp2": "30M", "amp:r2": "1k", "amp:c2": "1p"
      };
      return amp;
    };
    const first = make("U1");
    const second = make("U2");
    const document = fixtureDocument({ components: [first, second] });
    const targets = {
      components: [first, second], wires: [], junctionPoints: [], netLabels: [], notes: []
    };
    const keys = () => buildSchematicPropertyPanelInput({
      document, hasSelection: true, targets
    }).component?.sourceFields?.map(field => field.key) ?? [];
    expect(keys()).toEqual(expect.arrayContaining([
      "amp:primaryPole", "amp:gbw", "amp:secondaryPole", "amp:fp2"
    ]));
    expect(keys()).not.toContain("amp:fp1");
    expect(keys()).not.toContain("amp:r2");

    const history = createSchematicDocumentHistoryAdapter(document);
    const selection = { selectedIds: [first.id, second.id], selectedNoteIds: [] };
    expect(executeSchematicPropertyBatchCommand(document, selection,
      { kind: "amplifier-field", key: "amp:primaryPole", value: "fp1" })).toMatchObject({ changed: true });
    expect(executeSchematicPropertyBatchCommand(document, selection,
      { kind: "amplifier-field", key: "amp:secondaryPole", value: "rc" })).toMatchObject({ changed: true });
    expect(first.values["amp:gbw"]).toBe("1M");
    expect(first.values["amp:fp1"]).toBe("10");
    expect(first.values["amp:fp2"]).toBe("30M");
    expect(keys()).toEqual(expect.arrayContaining(["amp:fp1", "amp:r2", "amp:c2"]));
    expect(keys()).not.toContain("amp:gbw");
    expect(keys()).not.toContain("amp:fp2");
    history.push(document);
    expect(history.undo()!.components.find(component => component.id === first.id)?.values["amp:primaryPole"])
      .toBe("gbw");
    expect(history.redo()!.components.find(component => component.id === first.id)?.values["amp:primaryPole"])
      .toBe("fp1");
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
