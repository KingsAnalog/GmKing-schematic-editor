import { describe, expect, it } from "vitest";
import { analyzeSchematic } from "../../../src/schematic/analysis/analysis";
import { exactRationalPolynomial } from "../../../src/schematic/analysis/rationalPolynomial";
import { resolveComponentDef } from "../../../src/schematic/catalog";
import { componentPinPoint } from "../../../src/schematic/connectivity";
import { buildStructuralNetlist, printNetlist } from "../../../src/schematic/netlist/index";
import { executeSchematicPropertyBatchCommand } from "../../../src/schematic/propertyBatchCommands";
import { buildSchematicPropertyPanelInput } from "../../../src/schematic/propertyPanelProjection";
import { instanceParameterGroup } from "../../../src/schematic/componentNetlistFields";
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

/** R1 (1k) from IN to OUT, and the device under test from OUT to ground. */
function divider(device: ComponentInstance, nets: Record<string, string>) {
  const load = fixtureComponent("resistor", "R1", 100, 100);
  load.values.main = "1k";
  return labeled([
    [load, { p: "IN", n: "OUT" }],
    [device, nets]
  ]);
}

describe("fixed-state switch small-signal models", () => {
  it("uses Ron and Roff for SW without touching its controlled relay export", () => {
    const open = fixtureComponent("switch", "S1", 300, 200);
    open.values["switch:ron"] = "1k";
    open.values["switch:roff"] = "3k";
    const openResult = analyzeSchematic(divider(open, { p: "OUT", n: "0" }), ports, "transfer");
    expect(openResult.ok, openResult.diagnostics.join(" ")).toBe(true);
    // Rsw = 3k; 3k / (1k + 3k) = 3/4.
    equal(openResult.transferExpression, "3/4");
    const closed = { ...open, variantId: "closed" };
    const closedResult = analyzeSchematic(divider(closed, { p: "OUT", n: "0" }), ports, "transfer");
    expect(closedResult.ok, closedResult.diagnostics.join(" ")).toBe(true);
    // Rsw = 1k; 1k / (1k + 1k) = 1/2.
    equal(closedResult.transferExpression, "1/2");
    const design = buildStructuralNetlist(divider(closed, { p: "OUT", n: "0" }), { hierarchy: true, globalNets: ["0", "VDD"] });
    const relay = design.instances.find(instance => instance.kind === "switch")!;
    expect(relay.nodes).toEqual(["OUT", "0", "VDD", "0"]);
    expect(relay.params).toMatchObject({ ron: "1000", roff: "3000" });
    expect(printNetlist(design, "spice")).toContain("S1 OUT 0 VDD 0");
    expect(printNetlist(design, "spectre")).toContain("S1 (OUT 0 VDD 0) relay");
  });

  it("diagnoses a wired dynamic SW control instead of silently choosing a state", () => {
    const controlled = fixtureComponent("switch", "S1", 300, 200);
    controlled.values["pinVisible:ctrl"] = "true";
    controlled.variantId = "closed";
    const document = labeled([
      [fixtureComponent("resistor", "R1", 100, 100), { p: "IN", n: "OUT" }],
      [controlled, { p: "OUT", n: "0", ctrl: "CTRL" }]
    ]);
    const result = analyzeSchematic(document, ports, "transfer");
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join(" ")).toContain("Ctrl is connected");
  });

  it("selects one SPNT throw with Ron and all others with Roff, with position 0 fully open", () => {
    const spnt = fixtureComponent("spntSwitch", "S1", 300, 200);
    spnt.variantId = "2-throw";
    spnt.values.switchPosition = "1";
    spnt.values["switch:ron"] = "1k";
    spnt.values["switch:roff"] = "3k";
    const document = divider(spnt, { common: "OUT", throw1: "0", throw2: "0" });
    const selected = analyzeSchematic(document, ports, "transfer");
    expect(selected.ok, selected.diagnostics.join(" ")).toBe(true);
    // Rsw = 1k || 3k = 750; 750 / (1000 + 750) = 3/7.
    equal(selected.transferExpression, "3/7");

    spnt.values.switchPosition = "0";
    const open = analyzeSchematic(document, ports, "transfer");
    expect(open.ok, open.diagnostics.join(" ")).toBe(true);
    // Rsw = 3k || 3k = 1.5k; 1500 / 2500 = 3/5.
    equal(open.transferExpression, "3/5");

    spnt.values.switchPosition = "2";
    const second = analyzeSchematic(document, ports, "transfer");
    expect(second.ok, second.diagnostics.join(" ")).toBe(true);
    equal(second.transferExpression, "3/7");
  });

  it("exports one SPNT subcircuit instance with internal branch resistances and correct nodes", () => {
    const spnt = fixtureComponent("spntSwitch", "S1", 300, 200);
    spnt.variantId = "3-throw";
    spnt.values.switchPosition = "2";
    spnt.values["switch:ron"] = "1k";
    spnt.values["switch:roff"] = "3k";
    const document = labeled([[spnt, { common: "COM", throw1: "T1", throw2: "T2", throw3: "T3" }]]);
    const design = buildStructuralNetlist(document);
    expect(design.diagnostics.filter(diagnostic => diagnostic.severity === "error")).toEqual([]);
    const instances = design.instances.filter(instance => instance.componentId === spnt.id);
    expect(instances).toHaveLength(1);
    expect(instances[0]).toMatchObject({
      kind: "fixedSwitch",
      nodes: ["COM", "T1", "T2", "T3"],
      params: { r1: "3000", r2: "1000", r3: "3000" }
    });
    for (const format of ["spice", "spectre"] as const) {
      const text = printNetlist(design, format);
      expect(text).toContain(format === "spice"
        ? `XS1 COM T1 T2 T3 ${instances[0].master}`
        : `S1 (COM T1 T2 T3) ${instances[0].master}`);
      expect(text).toContain(format === "spice"
        ? `.subckt ${instances[0].master} common throw1 throw2 throw3\n  R1 common throw1 3000\n  R2 common throw2 1000\n  R3 common throw3 3000`
        : `subckt ${instances[0].master} (common throw1 throw2 throw3)\n  R1 (common throw1) resistor r=3000\n  R2 (common throw2) resistor r=1000\n  R3 (common throw3) resistor r=3000`);
    }
    spnt.values.switchPosition = "0";
    const opened = buildStructuralNetlist(document);
    expect(opened.instances.filter(instance => instance.componentId === spnt.id)[0].params)
      .toEqual({ r1: "3000", r2: "3000", r3: "3000" });
  });

  it("rejects transmission gate small-signal analysis while exporting its behavioral netlist", () => {
    const gate = fixtureComponent("transmissionGate", "TG1", 300, 200);
    gate.values.td = "2n";
    const document = labeled([
      [fixtureComponent("resistor", "R0", 100, 100), { p: "IN", n: "OUT" }],
      [fixtureComponent("resistor", "R1", 200, 100), { p: "OUT", n: "0" }],
      [gate, { a: "OUT", b: "0", en: "VDD", enbar: "0" }]
    ]);
    const result = analyzeSchematic(document, ports, "transfer");
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join(" ")).toContain("TG1 transmission gate does not support small-signal analysis.");
    const design = buildStructuralNetlist(document);
    expect(design.diagnostics.filter(item => item.severity === "error")).toEqual([]);
    expect(design.instances.find(instance => instance.componentId === gate.id)).toMatchObject({
      kind: "digital",
      master: "gmking_tg_delay",
      nodes: ["0", "OUT", "VDD", "0", "VDD", "0"],
      params: { td: "2e-9" }
    });
    expect(printNetlist(design, "spice")).toContain("XTG1");
  });

  it("exposes and edits only TD for transmission gate properties", () => {
    const gate = fixtureComponent("transmissionGate", "TG1", 300, 200);
    gate.values.td = "2n";
    const document = labeled([[gate, { a: "A", b: "B", en: "EN", enbar: "ENBAR" }]]);
    const input = buildSchematicPropertyPanelInput({
      document, hasSelection: true,
      targets: { components: [gate], wires: [], junctionPoints: [], netLabels: [], notes: [] }
    });
    expect(input.component?.sourceFields).toEqual([
      expect.objectContaining({ key: "td", label: "Propagation delay", unit: "s",
        value: expect.objectContaining({ state: "uniform", value: "2n" }) })
    ]);
    expect(input.component?.sourceFields).toHaveLength(1);
    expect(instanceParameterGroup(gate)).toBeUndefined();
    const result = executeSchematicPropertyBatchCommand(document,
      { selectedIds: [gate.id], selectedNoteIds: [] },
      { kind: "component-field", key: "td", value: "4n" });
    expect(result).toMatchObject({ changed: true });
    expect(gate.values.td).toBe("4n");
    const invalid = executeSchematicPropertyBatchCommand(document,
      { selectedIds: [gate.id], selectedNoteIds: [] },
      { kind: "component-field", key: "td", value: "-1n" });
    expect(invalid.changed).toBe(false);
    expect(gate.values.td).toBe("4n");
  });
});
