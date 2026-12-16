import { describe, expect, it } from "vitest";
import nerdamer from "nerdamer/all";
import { analyzeSchematic } from "../../../src/schematic/analysis/analysis";
import { getComponentDef, resolveComponentDef } from "../../../src/schematic/catalog";
import { connectedLeadWidths } from "../../../src/schematic/componentLeadWidths";
import { resolveComponentVisualModel } from "../../../src/schematic/componentVisualModel";
import { componentPinPoint } from "../../../src/schematic/connectivity";
import { CONTROL_PROBE_KEY, isCurrentControlled } from "../../../src/schematic/controlledSourceModel";
import { createSchematicDocument } from "../../../src/schematic/document/documentModel";
import { buildStructuralNetlist, printNetlist } from "../../../src/schematic/netlist/index";
import { renderComponentSvg } from "../../../src/schematic/componentSvgRenderer";
import { serializeSchematicDocumentFile, parseSchematicDocumentFile } from "../../../src/schematic/schematicDocumentFile";
import type { ComponentInstance, ComponentType, NetLabel, Wire } from "../../../src/schematic/types";
import { fixtureComponent } from "../support/fixtures";

function circuit(type: "vcvs" | "vccs" | "cccs" | "ccvs", differential = false) {
  const components: ComponentInstance[] = [];
  const wires: Wire[] = [];
  const netLabels: NetLabel[] = [];
  const add = (kind: ComponentType, ref: string, nodes: Record<string, string>, value?: string) => {
    const index = components.length;
    const part = fixtureComponent(kind, ref, 160 * (index % 4 + 1), 160 * (Math.floor(index / 4) + 1));
    components.push(part);
    if (value) part.values.main = value;
    for (const pin of resolveComponentDef(part).pins) {
      const start = componentPinPoint(part, pin.id);
      const point = { x: start.x + Math.sign(pin.x) * 20, y: start.y + (pin.x === 0 ? Math.sign(pin.y) * 20 : 0) };
      const id = ref + "-" + pin.id;
      wires.push({ id, points: [start, point], routeMode: "orthogonal" });
      netLabels.push({ id: "label-" + id, name: nodes[pin.id], attachment: { wireId: id, point } });
    }
    return part;
  };
  add("voltageSource", "V1", { p: "IN", n: "0" }, "1");
  const controlled = add(type, getComponentDef(type).label + "1", { p: "OUT", n: "0" }, "K");
  if (isCurrentControlled(type)) {
    controlled.values[CONTROL_PROBE_KEY] = "IP1";
    if (differential) {
      add("diffIProbe", "IP1", { pPlus: "IN", nPlus: "LOADP", pMinus: "IN", nMinus: "LOADM" });
      add("resistor", "R2", { p: "LOADM", n: "0" }, "2");
    } else {
      add("iprobe", "IP1", { p: "IN", n: "LOADP" });
    }
    add("resistor", "R1", { p: "LOADP", n: "0" }, "1");
  } else {
    controlled.values[CONTROL_PROBE_KEY] = "VP1";
    add("voltageProbe", "VP1", { p: "IN", n: "0" });
  }
  add("resistor", "RL", { p: "OUT", n: "0" }, "3");
  return { document: createSchematicDocument({ components, wires, netLabels }), controlled };
}

describe("two-terminal controlled sources", () => {
  it.each([
    ["vcvs", false, "K", ["E1 OUT 0 IN 0 {K}"], ["E1 (OUT 0 IN 0) vcvs gain=K"]],
    ["vccs", false, "-3*K", ["G1 OUT 0 IN 0 {K}"], ["G1 (OUT 0 IN 0) vccs gm=K"]],
    ["cccs", false, "-3*K", ["F1 OUT 0 VIP1 {K}"], ["F1 (OUT 0) cccs probe=VIP1 gain=K"]],
    ["ccvs", false, "K", ["H1 OUT 0 VIP1 {K}"], ["H1 (OUT 0) ccvs probe=VIP1 rm=K"]],
    ["cccs", true, "-3*K/2", ["F1 OUT 0 VIP1_P {K}", "F1_N 0 OUT VIP1_N {K}"],
      ["F1 (OUT 0) cccs probe=VIP1_P gain=K", "F1_N (0 OUT) cccs probe=VIP1_N gain=K"]],
    ["ccvs", true, "K/2", ["H1 OUT MID VIP1_P {K}", "H1_N 0 MID VIP1_N {K}"],
      ["H1 (OUT MID) ccvs probe=VIP1_P rm=K", "H1_N (0 MID) ccvs probe=VIP1_N rm=K"]]
  ] as const)("exports and solves %s with differential sensing %s", (type, differential, expected, spice, spectre) => {
    const { document, controlled } = circuit(type, differential);
    const imported = parseSchematicDocumentFile(serializeSchematicDocumentFile(document));
    const design = buildStructuralNetlist(imported, { hierarchy: true });
    expect(design.diagnostics.filter(item => item.severity === "error")).toEqual([]);
    const middle = design.instances.find(item => item.componentId === controlled.id)?.nodes[1] ?? "";
    if (differential && type === "ccvs") expect(middle).toMatch(/^net[0-9]+$/);
    for (const [format, lines] of [["spice", spice], ["spectre", spectre]] as const) {
      const netlist = printNetlist(design, format);
      lines.forEach(line => expect(netlist.split("\n")).toContain("  " + line.replace("MID", middle)));
      expect(netlist).not.toMatch(/bsource|^\s*B[FH]1/m);
    }
    const result = analyzeSchematic(imported, { inputP: "IN", inputN: "0", outputP: "OUT", outputN: "0" });
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    expect(nerdamer("expand((" + result.transferExpression + ")-(" + expected + "))").toString()).toBe("0");
  });

  it("adds the uppercase SPICE prefix to a lowercase transconductance reference", () => {
    const { document, controlled } = circuit("vccs");
    const source = document.components.find(part => part.id === controlled.id)!;
    source.ref = "gm1";
    source.values.main = "gm1";
    const design = buildStructuralNetlist(document, { hierarchy: true });
    const spice = printNetlist(design, "spice");
    expect(spice).toContain(".param gm1=");
    expect(spice).toContain("Ggm1 OUT 0 IN 0 {gm1}");
  });

  it("diagnoses missing probes and keeps the probe electrically independent of the source", () => {
    const { document, controlled } = circuit("vccs");
    const source = document.components.find(part => part.id === controlled.id)!;
    source.values[CONTROL_PROBE_KEY] = "DELETED";
    const design = buildStructuralNetlist(document);
    expect(design.diagnostics).toContainEqual(expect.objectContaining({ code: "INVALID_CONTROL_PROBE" }));
    expect(design.instances.some(part => part.type === "voltageProbe")).toBe(false);
    expect(analyzeSchematic(document, { inputP: "IN", inputN: "0", outputP: "OUT", outputN: "0" }).diagnostics.join(" "))
      .toContain("voltage probe named DELETED");
  });

  it.each(["vcvs", "vccs", "cccs", "ccvs", "voltageProbe", "iprobe", "diffIProbe"] as const)("shortens the lead geometry of %s", type => {
    const part = fixtureComponent(type, "X1", 200, 200);
    const normal = resolveComponentDef(part).pins;
    part.values.shortPin = "true";
    const short = resolveComponentDef(part).pins;
    expect(short.map(pin => pin.id)).toEqual(normal.map(pin => pin.id));
    expect(short.every((pin, index) => Math.hypot(pin.x, pin.y) < Math.hypot(normal[index].x, normal[index].y))).toBe(true);
  });

  it.each([
    [false, -40, 40, "M 21 26 L 35 26 M 28 19 L 28 33 M 21 80 L 35 80"],
    [true, -30, 30, "M 21 33 L 35 33 M 28 26 L 28 40 M 21 72 L 35 72"]
  ] as const)("renders only the polarity marks when short pin is %s", (short, positive, negative, symbolPath) => {
    const probe = fixtureComponent("voltageProbe", "VP1", 200, 200);
    probe.variantId = "polarity";
    if (short) probe.values.shortPin = "true";
    const model = resolveComponentVisualModel(probe, { pinStrokeWidths: new Map([["p", 5], ["n", 3]]) });
    expect(model.def.pins.map(pin => pin.y)).toEqual([positive, negative]);
    expect(model.path).toBe(symbolPath);
    expect(model.wireLeads.size).toBe(0);
    expect(model.showRefLabel).toBe(true);
  });

  it("matches each terminal lead to its own wire width using connection nodes", () => {
    const part = fixtureComponent("resistor", "R1", 200, 200);
    const wires: Wire[] = [
      { id: "p", points: [{ x: 100, y: 200 }, { x: 160, y: 200 }], routeMode: "orthogonal", appearance: { variant: "signal", strokeWidth: 5 } },
      { id: "n", points: [{ x: 240, y: 200 }, { x: 300, y: 200 }], routeMode: "orthogonal", appearance: { variant: "signal", strokeWidth: 3 } }
    ];
    const document = createSchematicDocument({ components: [part], wires });
    const widths = connectedLeadWidths(document.wires, document.connections).get(part.id);
    expect([...widths!]).toEqual([["p", 5], ["n", 3]]);
    expect([...resolveComponentVisualModel(part, { pinStrokeWidths: widths }).wireLeads.keys()].sort()).toEqual([3, 5]);
    expect(renderComponentSvg(part, { pinStrokeWidths: widths })).toMatch(/wireMatchedLead[^>]*stroke-width="5"/);
  });
});
