import { describe, expect, it } from "vitest";
import { analyzeSchematic } from "../../../src/schematic/analysis/analysis";
import { exactRationalPolynomial } from "../../../src/schematic/analysis/rationalPolynomial";
import { resolveComponentDef } from "../../../src/schematic/catalog";
import { componentPinPoint } from "../../../src/schematic/connectivity";
import { buildStructuralNetlist, printNetlist } from "../../../src/schematic/netlist/index";
import { executeSchematicPropertyBatchCommand } from "../../../src/schematic/propertyBatchCommands";
import { buildSchematicPropertyPanelInput } from "../../../src/schematic/propertyPanelProjection";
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

const ports = { inputP: "IN", inputN: "0", outputP: "OUT", outputN: "0" };

function circuit(type: "analogBuffer" | "amp" | "gm", values: Record<string, string>, load = "1k") {
  const device = fixtureComponent(type, type === "analogBuffer" ? "X1" : type === "amp" ? "A1" : "Gm1", 160, 100);
  Object.assign(device.values, values);
  const resistor = fixtureComponent("resistor", "RL", 360, 160);
  resistor.values.main = load;
  const document = labeled([
    [device, { in: "IN", out: "OUT" }],
    [resistor, { p: "OUT", n: "0" }]
  ]);
  return { device, document };
}

describe("single-input BUF, AMP and GM models", () => {
  it("makes the linear BUF a unity-gain VCVS with both polarities", () => {
    const positive = circuit("analogBuffer", {});
    const result = analyzeSchematic(positive.document, ports, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    equal(result.transferExpression, "1");
    const negative = circuit("analogBuffer", { gainPolarity: "negative" });
    const inverted = analyzeSchematic(negative.document, ports, "transfer");
    expect(inverted.ok, inverted.diagnostics.join(" ")).toBe(true);
    equal(inverted.transferExpression, "-1");
  });

  it("makes AMP a VCVS with the signed main gain and polarity", () => {
    const positive = circuit("amp", { main: "2" });
    const result = analyzeSchematic(positive.document, ports, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    equal(result.transferExpression, "2");
    const negative = circuit("amp", { main: "2", gainPolarity: "negative" });
    const inverted = analyzeSchematic(negative.document, ports, "transfer");
    expect(inverted.ok, inverted.diagnostics.join(" ")).toBe(true);
    equal(inverted.transferExpression, "-2");
    const signed = circuit("amp", { main: "-3" });
    const signedResult = analyzeSchematic(signed.document, ports, "transfer");
    expect(signedResult.ok, signedResult.diagnostics.join(" ")).toBe(true);
    equal(signedResult.transferExpression, "-3");
  });

  it("makes GM a VCCS whose current direction gives -gm*RL at a grounded load", () => {
    const positive = circuit("gm", { main: "2m" });
    const result = analyzeSchematic(positive.document, ports, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    equal(result.transferExpression, "-2");
    const negative = circuit("gm", { main: "2m", gainPolarity: "negative" });
    const inverted = analyzeSchematic(negative.document, ports, "transfer");
    expect(inverted.ok, inverted.diagnostics.join(" ")).toBe(true);
    equal(inverted.transferExpression, "2");
  });

  it("uses the shared macro-model for loaded output impedance and an optional pole", () => {
    const buffered = circuit("analogBuffer", { "amp:ro": "100", "amp:cout": "1u" });
    const loaded = analyzeSchematic(buffered.document, ports);
    expect(loaded.ok, loaded.diagnostics.join(" ")).toBe(true);
    equal(loaded.transferExpression, "1/(1+100/1000+100*s/1000000)");
    equal(loaded.outputImpedanceExpression, "1/(1/100+1/1000+s/1000000)");
    const pole = circuit("analogBuffer", { "amp:gbw": "1M" });
    const response = analyzeSchematic(pole.document, ports, "transfer");
    expect(response.ok, response.diagnostics.join(" ")).toBe(true);
    const root = response.transferSummary?.denominator.numericRoots?.[0].real;
    expect(root).toBeCloseTo(-2 * Math.PI * 1e6, -2);
  });

  it("uses the same macro parameters and polarity in analysis and both netlists", () => {
    const amplifier = circuit("amp", { main: "2", "amp:rin": "1k", "amp:ro": "100", "amp:cout": "1u" });
    const result = analyzeSchematic(amplifier.document, ports);
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    equal(result.transferExpression, "2/(1+100/1000+100*s/1000000)");
    const design = buildStructuralNetlist(amplifier.document);
    expect(design.diagnostics.filter(diagnostic => diagnostic.severity === "error")).toEqual([]);
    expect(design.instances.find(instance => instance.componentId === amplifier.device.id)).toMatchObject({
      kind: "amplifier",
      nodes: ["IN", "OUT"],
      params: { gain: "2", rin: "1000", ro: "100", cout: "0.000001", polarity: "1" }
    });
    const spice = printNetlist(design, "spice");
    const spectre = printNetlist(design, "spectre");
    expect(spice).toContain("R_in in 0 {rin}");
    expect(spice).toContain("R_outp");
    expect(spice).toContain("C_out out 0 {cout}");
    expect(spice).toContain("E_out n_drivep 0 in 0 {polarity*gain}");
    expect(spectre).toContain("R_in (in 0) resistor r=rin");
    expect(spectre).toContain("gain=polarity*gain");
    const inverted = circuit("gm", { main: "2m", gainPolarity: "negative" });
    const invertedDesign = buildStructuralNetlist(inverted.document);
    expect(invertedDesign.instances.find(instance => instance.componentId === inverted.device.id))
      .toMatchObject({ kind: "amplifier", params: { gain: "0.002", polarity: "-1" } });
  });

  it.each([
    ["analogBuffer", {}, 1],
    ["amp", { main: "2" }, 2],
    ["gm", { main: "2m" }, -2]
  ] as const)("exports default, positive and negative polarity for %s", (type, values, positiveGain) => {
    for (const [polarityValue, expectedGain, expectedPolarity] of [
      ["default", positiveGain, "1"],
      ["positive", positiveGain, "1"],
      ["negative", -positiveGain, "-1"]
    ] as const) {
      const current = circuit(type, { ...values, gainPolarity: polarityValue });
      const result = analyzeSchematic(current.document, ports, "transfer");
      expect(result.ok, result.diagnostics.join(" ")).toBe(true);
      equal(result.transferExpression, String(expectedGain));
      const design = buildStructuralNetlist(current.document);
      expect(design.instances.find(instance => instance.componentId === current.device.id))
        .toMatchObject({ kind: "amplifier", params: { polarity: expectedPolarity } });
      const spice = printNetlist(design, "spice");
      const spectre = printNetlist(design, "spectre");
      expect(spice).toContain("polarity*gain");
      expect(spectre).toContain("polarity*gain");
      expect(spice).toContain("polarity=" + expectedPolarity);
      expect(spectre).toContain("polarity=" + expectedPolarity);
    }
  });

  it("binds named gain parameters in both netlist formats", () => {
    const amplifier = circuit("amp", { main: "GainValue" });
    const design = buildStructuralNetlist(amplifier.document);
    expect(design.parameters).toEqual([{ name: "GainValue", value: "1" }]);
    expect(design.instances.find(instance => instance.componentId === amplifier.device.id))
      .toMatchObject({ kind: "amplifier", params: { gain: "GainValue", polarity: "1" } });
    const spice = printNetlist(design, "spice");
    const spectre = printNetlist(design, "spectre");
    expect(spice).toContain(".param GainValue=1");
    expect(spice).toContain("gain={GainValue}");
    expect(spectre).toContain("parameters GainValue=1");
    expect(spectre).toContain("gain=GainValue");
  });

  it("diagnoses the nonlinear BUF mode instead of silently linearizing it", () => {
    const nonlinear = circuit("analogBuffer", {});
    nonlinear.device.variantId = "nonlinear";
    const result = analyzeSchematic(nonlinear.document, ports, "transfer");
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join(" ")).toContain("nonlinear BUF mode");
    const design = buildStructuralNetlist(nonlinear.document);
    expect(design.diagnostics).toContainEqual(expect.objectContaining({
      code: "UNSUPPORTED_AMPLIFIER_MODE", severity: "error", componentId: nonlinear.device.id
    }));
  });

  it("exposes and edits the shared optional macro parameters for single-input devices", () => {
    const amplifier = circuit("amp", { main: "2" });
    const document = labeled([[amplifier.device, { in: "IN", out: "OUT" }]]);
    const input = buildSchematicPropertyPanelInput({
      document, hasSelection: true,
      targets: { components: [amplifier.device], wires: [], junctionPoints: [], netLabels: [], notes: [] }
    });
    expect(input.component?.sourceFields?.map(field => field.key)).toEqual(expect.arrayContaining([
      "amp:rin", "amp:ro", "amp:gbw", "amp:fp1", "amp:fp2", "amp:r2", "amp:c2", "amp:cout"
    ]));
    const result = executeSchematicPropertyBatchCommand(document,
      { selectedIds: [amplifier.device.id], selectedNoteIds: [] },
      { kind: "amplifier-field", key: "amp:ro", value: "100" });
    expect(result).toMatchObject({ changed: true });
    expect(amplifier.device.values["amp:ro"]).toBe("100");
  });
});
