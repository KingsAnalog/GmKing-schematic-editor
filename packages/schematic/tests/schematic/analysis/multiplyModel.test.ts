import { describe, expect, it } from "vitest";
import { analyzeSchematic } from "../../../src/schematic/analysis/analysis";
import { exactRationalPolynomial } from "../../../src/schematic/analysis/rationalPolynomial";
import { resolveComponentDef } from "../../../src/schematic/catalog";
import { componentPinPoint } from "../../../src/schematic/connectivity";
import { buildStructuralNetlist, printNetlist } from "../../../src/schematic/netlist/index";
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

function multiplyCircuit(part: ComponentInstance, nets: Record<string, string>) {
  const sources = Object.entries(nets)
    .filter(([pin]) => pin !== "right")
    .map(([pin, net], index) => {
      const source = fixtureComponent("voltageSource", "V" + (index + 1), 50, 80 + index * 80);
      source.variantId = "dc";
      source.values.main = "0";
      return { pin, net, source };
    });
  const document = labeled([
    [part, nets],
    ...sources.map(({ net, source }) => [source, { p: net, n: "0" }] as [ComponentInstance, Record<string, string>])
  ]);
  return { document, sourceForPin: Object.fromEntries(sources.map(({ pin, source }) => [pin, source])) };
}

const sourcePorts = (sourceId: string) => ({
  inputP: "", inputN: "", outputP: "OUT", outputN: "0", sourceId
});

describe("multiplier small-signal model", () => {
  it("differentiates a two-input product at the supplied DC operating points", () => {
    const part = fixtureComponent("multiply", "MUL1", 260, 160);
    part.values.main = "2";
    const { document, sourceForPin } = multiplyCircuit(part, { left: "X", bottom: "Y", right: "OUT" });
    const settings = { MUL1: { left: "3", bottom: "4" } };
    const fromLeft = analyzeSchematic(document, { ...sourcePorts(sourceForPin.left.id), smallSignal: settings }, "transfer");
    expect(fromLeft.ok, fromLeft.diagnostics.join(" ")).toBe(true);
    equal(fromLeft.transferExpression, "8");
    const fromBottom = analyzeSchematic(document, { ...sourcePorts(sourceForPin.bottom.id), smallSignal: settings }, "transfer");
    expect(fromBottom.ok, fromBottom.diagnostics.join(" ")).toBe(true);
    equal(fromBottom.transferExpression, "6");
  });

  it("differentiates a three-input product term by term, including symbolic K", () => {
    const part = fixtureComponent("multiply", "MUL1", 260, 160);
    part.values.main = "K";
    part.values["pinVisible:top"] = "true";
    const { document, sourceForPin } = multiplyCircuit(part, {
      left: "X", top: "Z", bottom: "Y", right: "OUT"
    });
    const settings = { MUL1: { left: "2", top: "3", bottom: "4" } };
    for (const [pin, expected] of [["left", "12*K"], ["top", "8*K"], ["bottom", "6*K"]] as const) {
      const result = analyzeSchematic(document, { ...sourcePorts(sourceForPin[pin].id), smallSignal: settings }, "transfer");
      expect(result.ok, result.diagnostics.join(" ")).toBe(true);
      equal(result.transferExpression, expected);
    }
  });

  it("drops hidden inputs from the product even when an old bias is stored", () => {
    const part = fixtureComponent("multiply", "MUL1", 260, 160);
    part.values.main = "2";
    const { document, sourceForPin } = multiplyCircuit(part, { left: "X", bottom: "Y", right: "OUT" });
    const settings = { MUL1: { left: "3", top: "5", bottom: "4" } };
    const fromLeft = analyzeSchematic(document, { ...sourcePorts(sourceForPin.left.id), smallSignal: settings }, "transfer");
    expect(fromLeft.ok, fromLeft.diagnostics.join(" ")).toBe(true);
    equal(fromLeft.transferExpression, "8");
    const fromBottom = analyzeSchematic(document, { ...sourcePorts(sourceForPin.bottom.id), smallSignal: settings }, "transfer");
    expect(fromBottom.ok, fromBottom.diagnostics.join(" ")).toBe(true);
    equal(fromBottom.transferExpression, "6");
  });

  it("treats an explicit zero operating point as valid and keeps the other partial derivative", () => {
    const part = fixtureComponent("multiply", "MUL1", 260, 160);
    part.values.main = "2";
    const { document, sourceForPin } = multiplyCircuit(part, { left: "X", bottom: "Y", right: "OUT" });
    const settings = { MUL1: { left: "0", bottom: "4" } };
    const fromLeft = analyzeSchematic(document, { ...sourcePorts(sourceForPin.left.id), smallSignal: settings }, "transfer");
    expect(fromLeft.ok, fromLeft.diagnostics.join(" ")).toBe(true);
    equal(fromLeft.transferExpression, "8");
    const fromBottom = analyzeSchematic(document, { ...sourcePorts(sourceForPin.bottom.id), smallSignal: settings }, "transfer");
    expect(fromBottom.ok, fromBottom.diagnostics.join(" ")).toBe(true);
    equal(fromBottom.transferExpression, "0");
  });

  it("diagnoses a missing operating point at the component and pin", () => {
    const part = fixtureComponent("multiply", "MUL1", 260, 160);
    part.values.main = "2";
    const { document, sourceForPin } = multiplyCircuit(part, { left: "X", bottom: "Y", right: "OUT" });
    const result = analyzeSchematic(document,
      { ...sourcePorts(sourceForPin.left.id), smallSignal: { MUL1: { left: "3" } } }, "transfer");
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join(" ")).toContain("MUL1.bottom");
    expect(result.diagnostics.join(" ")).toContain("missing DC operating point");
  });

  it("diagnoses an invalid output selection in both analysis and netlist export", () => {
    const part = fixtureComponent("multiply", "MUL1", 260, 160);
    part.values["pinVisible:right"] = "false";
    part.values.main = "1";
    const document = labeled([[part, { left: "X", bottom: "Y" }]]);
    const result = analyzeSchematic(document,
      { inputP: "X", inputN: "0", outputP: "X", outputN: "0", smallSignal: { MUL1: { left: "1", bottom: "1" } } }, "transfer");
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join(" ")).toContain("MUL1");
    const design = buildStructuralNetlist(document);
    expect(design.diagnostics).toContainEqual(expect.objectContaining({
      code: "MULTIPLY_CONFIGURATION", severity: "error", componentId: part.id, pinId: "right"
    }));
  });

  it("exports the product as a behavioral source in SPICE and Spectre with a named gain", () => {
    const part = fixtureComponent("multiply", "MUL1", 260, 160);
    part.values.main = "K";
    const document = labeled([[part, { left: "INP", bottom: "INN", right: "OUT" }]]);
    const design = buildStructuralNetlist(document);
    expect(design.diagnostics.filter(diagnostic => diagnostic.severity === "error")).toEqual([]);
    expect(design.parameters).toEqual([{ name: "K", value: "1" }]);
    expect(design.instances.find(instance => instance.componentId === part.id)).toMatchObject({
      kind: "multiply", nodes: ["OUT", "INP", "INN"], params: { gain: "K" }
    });
    const spice = printNetlist(design, "spice");
    const spectre = printNetlist(design, "spectre");
    expect(spice).toContain(".param K=1");
    expect(spice).toContain("v={K*v(INP,0)*v(INN,0)}");
    expect(spectre).toContain("bsource v=K*v(INP,0)*v(INN,0)");
  });

  it("exports numeric K and accepts an explicit zero gain", () => {
    const part = fixtureComponent("multiply", "MUL1", 260, 160);
    part.values.main = "0";
    const document = labeled([[part, { left: "INP", bottom: "INN", right: "OUT" }]]);
    const design = buildStructuralNetlist(document);
    expect(design.instances.find(instance => instance.componentId === part.id)).toMatchObject({
      kind: "multiply", params: { gain: "0" }
    });
    expect(printNetlist(design, "spice")).toContain("v={0*v(INP,0)*v(INN,0)}");
    expect(printNetlist(design, "spectre")).toContain("bsource v=0*v(INP,0)*v(INN,0)");
  });
});
