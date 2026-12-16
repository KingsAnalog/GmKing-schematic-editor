import { describe, expect, it } from "vitest";
import { analyzeSchematic } from "../../../src/schematic/analysis/analysis";
import { exactRationalPolynomial } from "../../../src/schematic/analysis/rationalPolynomial";
import { resolveComponentDef } from "../../../src/schematic/catalog";
import { componentPinPoint } from "../../../src/schematic/connectivity";
import { buildStructuralNetlist, printNetlist } from "../../../src/schematic/netlist/index";
import { setComponentPinMode } from "../../../src/schematic/pinConfigurationModel";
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

function inputCircuit(sum: ComponentInstance, nets: Record<string, string>) {
  const positive = fixtureComponent("voltageSource", "VP", 60, 100);
  positive.variantId = "dc";
  positive.values.main = "1";
  const negative = fixtureComponent("voltageSource", "VN", 60, 220);
  negative.variantId = "dc";
  negative.values.main = "1";
  const document = labeled([
    [positive, { p: "INP", n: "0" }],
    [negative, { p: "INN", n: "0" }],
    [sum, nets]
  ]);
  return { document, positive, negative };
}

const sourcePorts = (sourceId: string) => ({
  inputP: "", inputN: "", outputP: "OUT", outputN: "0", sourceId
});

describe("SUM block model", () => {
  it("adds positive input roles and subtracts negative input roles", () => {
    const sum = fixtureComponent("plus", "SUM1", 260, 160);
    const { document, positive, negative } = inputCircuit(sum, {
      left: "INP", bottom: "INN", right: "OUT"
    });
    const added = analyzeSchematic(document, sourcePorts(positive.id), "transfer");
    expect(added.ok, added.diagnostics.join(" ")).toBe(true);
    equal(added.transferExpression, "1");
    const subtracted = analyzeSchematic(document, sourcePorts(negative.id), "transfer");
    expect(subtracted.ok, subtracted.diagnostics.join(" ")).toBe(true);
    equal(subtracted.transferExpression, "-1");
  });

  it("moves the output role and keeps the remaining visible pin roles", () => {
    const sum = fixtureComponent("plus", "SUM1", 260, 160);
    expect(setComponentPinMode(sum, "left", "output")).toMatchObject({ kind: "changed", pinId: "left", mode: "output" });
    const { document, positive, negative } = inputCircuit(sum, {
      right: "INP", bottom: "INN", left: "OUT"
    });
    const added = analyzeSchematic(document, sourcePorts(positive.id), "transfer");
    expect(added.ok, added.diagnostics.join(" ")).toBe(true);
    equal(added.transferExpression, "1");
    const subtracted = analyzeSchematic(document, sourcePorts(negative.id), "transfer");
    expect(subtracted.ok, subtracted.diagnostics.join(" ")).toBe(true);
    equal(subtracted.transferExpression, "-1");
    const design = buildStructuralNetlist(document);
    const output = design.instances.find(instance => instance.componentId === sum.id)!;
    expect(output).toMatchObject({
      kind: "sum",
      nodes: ["OUT", "INP", "INN"],
      params: { s1: "1", s2: "-1" }
    });
  });

  it("ignores a disabled input pin", () => {
    const sum = fixtureComponent("plus", "SUM1", 260, 160);
    sum.values["pinVisible:bottom"] = "false";
    const { document, positive, negative } = inputCircuit(sum, {
      left: "INP", right: "OUT"
    });
    const positiveResult = analyzeSchematic(document, sourcePorts(positive.id), "transfer");
    expect(positiveResult.ok, positiveResult.diagnostics.join(" ")).toBe(true);
    equal(positiveResult.transferExpression, "1");
    const negativeResult = analyzeSchematic(document, sourcePorts(negative.id), "transfer");
    expect(negativeResult.ok, negativeResult.diagnostics.join(" ")).toBe(true);
    equal(negativeResult.transferExpression, "0");
    const design = buildStructuralNetlist(document);
    expect(design.instances.filter(instance => instance.componentId === sum.id)).toHaveLength(1);
  });

  it("diagnoses a disabled output and an incomplete input configuration", () => {
    const outputOff = fixtureComponent("plus", "SUM1", 260, 160);
    outputOff.values["pinVisible:right"] = "false";
    const outputDoc = labeled([[outputOff, { left: "INP", bottom: "INN" }]]);
    const outputResult = analyzeSchematic(outputDoc,
      { inputP: "INP", inputN: "0", outputP: "0", outputN: "0" }, "transfer");
    expect(outputResult.ok).toBe(false);
    expect(outputResult.diagnostics.join(" ")).toContain("SUM output pin Right is disabled");
    expect(buildStructuralNetlist(outputDoc).diagnostics).toContainEqual(expect.objectContaining({
      code: "SUM_CONFIGURATION", severity: "error", componentId: outputOff.id
    }));

    const noInputs = fixtureComponent("plus", "SUM1", 260, 160);
    noInputs.values["pinVisible:left"] = "false";
    noInputs.values["pinVisible:bottom"] = "false";
    const noInputDoc = labeled([[noInputs, { right: "OUT" }]]);
    const noInputResult = analyzeSchematic(noInputDoc,
      { inputP: "OUT", inputN: "0", outputP: "OUT", outputN: "0" }, "transfer");
    expect(noInputResult.ok).toBe(false);
    expect(noInputResult.diagnostics.join(" ")).toContain("no enabled input pins");
  });

  it("exports one SUM subcircuit with the VCVS chain and the same positive and negative signs", () => {
    const sum = fixtureComponent("plus", "SUM1", 260, 160);
    const document = labeled([[sum, { left: "INP", bottom: "INN", right: "OUT" }]]);
    const design = buildStructuralNetlist(document);
    expect(design.diagnostics.filter(diagnostic => diagnostic.severity === "error")).toEqual([]);
    const instances = design.instances.filter(instance => instance.componentId === sum.id);
    expect(instances).toHaveLength(1);
    expect(instances[0]).toMatchObject({
      kind: "sum",
      nodes: ["OUT", "INP", "INN"],
      params: { s1: "1", s2: "-1" }
    });
    const master = instances[0].master;
    for (const format of ["spice", "spectre"] as const) {
      const text = printNetlist(design, format);
      expect(text).toContain(format === "spice"
        ? `XSUM1 OUT INP INN ${master}`
        : `SUM1 (OUT INP INN) ${master}`);
      expect(text).toContain(format === "spice"
        ? `.subckt ${master} out in1 in2\n  E1 out n1 in1 0 1\n  E2 n1 0 in2 0 -1`
        : `subckt ${master} (out in1 in2)\n  E1 (out n1 in1 0) vcvs gain=1\n  E2 (n1 0 in2 0) vcvs gain=-1`);
    }
  });

  it("exports a three-input SUM subcircuit with ordered + + - roles", () => {
    const sum = fixtureComponent("plus", "SUM1", 260, 160);
    sum.values["pinVisible:top"] = "true";
    const document = labeled([[sum, { left: "A", top: "B", bottom: "C", right: "OUT" }]]);
    const design = buildStructuralNetlist(document);
    expect(design.diagnostics.filter(diagnostic => diagnostic.severity === "error")).toEqual([]);
    const instances = design.instances.filter(instance => instance.componentId === sum.id);
    expect(instances).toHaveLength(1);
    expect(instances[0]).toMatchObject({
      kind: "sum",
      nodes: ["OUT", "A", "B", "C"],
      params: { s1: "1", s2: "1", s3: "-1" }
    });
    const master = instances[0].master;
    expect(printNetlist(design, "spice")).toContain(
      `.subckt ${master} out in1 in2 in3\n  E1 out n1 in1 0 1\n  E2 n1 n2 in2 0 1\n  E3 n2 0 in3 0 -1`
    );
    expect(printNetlist(design, "spectre")).toContain(
      `subckt ${master} (out in1 in2 in3)\n  E1 (out n1 in1 0) vcvs gain=1\n  E2 (n1 n2 in2 0) vcvs gain=1\n  E3 (n2 0 in3 0) vcvs gain=-1`
    );
  });
});
