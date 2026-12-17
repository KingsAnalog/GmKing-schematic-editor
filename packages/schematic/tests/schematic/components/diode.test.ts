import { describe, expect, it } from "vitest";
import nerdamer from "nerdamer/all";
import { analyzeSchematic } from "../../../src/schematic/analysis/analysis";
import { getComponentDef, PALETTE_ORDER } from "../../../src/schematic/catalog";
import { ComponentRefAllocator } from "../../../src/schematic/componentRefAllocator";
import { makeComponentCell } from "../../../src/schematic/componentRenderer";
import { renderComponentSvg } from "../../../src/schematic/componentSvgRenderer";
import { componentPinPoint, extractNetlist } from "../../../src/schematic/netlist";
import { buildStructuralNetlist, printNetlist } from "../../../src/schematic/netlist/index";
import { buildProjectNetlist } from "../../../src/schematic/netlist/project";
import { singleSheetProject } from "../../../src/schematic/schematicProject";
import { paletteSymbolPreview } from "../../../src/schematic/instanceSelector";
import { buildPlacedComponent } from "../../../src/schematic/placementModel";
import { parseSchematicDocumentFile, serializeSchematicDocumentFile } from "../../../src/schematic/schematicDocumentFile";
import { buildSchematicSelectionNetlist } from "../../../src/schematic/selection/selectionNetlist";
import { SYMBOL_STROKE_WIDTH } from "../../../src/schematic/symbols/symbolPrimitives";
import { fixtureDocument } from "../support/fixtureDocument";
import { fixtureComponent, fixtureWire } from "../support/fixtures";

function diodeDivider() {
  const resistor = fixtureComponent("resistor", "R1", 100, 200);
  const component = diode();
  const ground = fixtureComponent("gnd", "GND1", 240, 220);
  resistor.values.main = "R";
  const input = { x: 30, y: 200 };
  const output = componentPinPoint(component, "a");
  return fixtureDocument({
    components: [resistor, component, ground],
    wires: [
      fixtureWire("input", [input, componentPinPoint(resistor, "p")]),
      fixtureWire("output", [componentPinPoint(resistor, "n"), output])
    ],
    netLabels: [
      { id: "in", name: "IN", attachment: { wireId: "input", point: input } },
      { id: "out", name: "OUT", attachment: { wireId: "output", point: output } }
    ]
  });
}

function diode(rotation = 0, mirrored = false) {
  return buildPlacedComponent("diode", { x: 200, y: 200 }, {
    id: "d1", ref: "D1", rotation, mirrored
  });
}

describe("diode", () => {
  it.each([
    ["", "PDIODE"], ["NDIODE", "NDIODE"], ["PDIODE", "PDIODE"],
    ["D", "PDIODE"], ["gmking_diode", "PDIODE"]
  ])("exports the diode model override %j as %s, including in top", (stored, model) => {
    const document = diodeDivider();
    if (stored) document.components.find(part => part.type === "diode")!.values["netlist:model"] = stored;
    const flat = buildStructuralNetlist(document);
    const project = buildProjectNetlist(singleSheetProject("diode-project", "Diode", document));
    expect(flat.diagnostics.filter(item => item.severity === "error")).toEqual([]);
    expect(printNetlist(flat, "spice")).toContain("D1 OUT GND " + model + " area=1 m=1");
    expect(printNetlist(flat, "spectre")).toContain("D1 (OUT GND) " + model + " area=1 m=1");
    const spice = printNetlist(project, "spice");
    const spectre = printNetlist(project, "spectre");
    expect(spice).toMatch(/^\.subckt top[^\n]*\n[\s\S]*^  D1 OUT \S+ \S+ area=1 m=1\n\.ends top/m);
    expect(spectre).toMatch(/^subckt top[^\n]*\n[\s\S]*^  D1 \(OUT \S+\) \S+ area=1 m=1\nends top/m);
    expect(spice).toContain(" " + model + " area=1 m=1");
    expect(spectre).toContain(" " + model + " area=1 m=1");
    for (const design of [flat, project]) {
      const printedSpice = printNetlist(design, "spice");
      const printedSpectre = printNetlist(design, "spectre");
      expect(printedSpice).toContain(`.model ${model} D(is=1e-14 n=1 rs=0.1 bv=100 ibv=1e-6)`);
      expect(printedSpectre).toContain(`model ${model} diode is=1e-14 n=1 rs=0.1 bv=100 ibv=1e-6`);
      expect(printedSpice.indexOf(".subckt ")).toBeLessThan(printedSpice.indexOf(`.model ${model}`));
      expect(printedSpectre.indexOf("subckt ")).toBeLessThan(printedSpectre.indexOf(`model ${model}`));
      expect(printedSpice.match(new RegExp(`^\\.model ${model} `, "gm"))).toHaveLength(1);
      expect(printedSpectre.match(new RegExp(`^model ${model} `, "gm"))).toHaveLength(1);
      expect(printedSpice).not.toContain("gmking_diode");
    }
  });

  it("emits each referenced built-in diode model once and omits unused definitions", () => {
    const positive = diode();
    const negative = diode();
    negative.id = "d2";
    negative.ref = "D2";
    negative.values["netlist:model"] = "NDIODE";
    const both = buildStructuralNetlist(fixtureDocument({ components: [positive, negative], wires: [] }));
    expect(printNetlist(both, "spice").match(/^\.model \S+/gm)).toEqual([
      ".model PDIODE", ".model NDIODE"
    ]);
    expect(printNetlist(both, "spectre").match(/^model /gm)).toHaveLength(2);

    const onlyPositive = buildStructuralNetlist(fixtureDocument({ components: [positive], wires: [] }));
    expect(printNetlist(onlyPositive, "spice")).toContain(".model PDIODE D(");
    expect(printNetlist(onlyPositive, "spice")).not.toContain(".model NDIODE");
    const none = buildStructuralNetlist(fixtureDocument({ components: [], wires: [] }));
    expect(printNetlist(none, "spice")).not.toContain(".model");
  });

  it.each([
    ["sky130", "sky130_fd_pr__diode_pw2nd_05v5",
      "D1 OUT GND sky130_fd_pr__diode_pw2nd_05v5 area=6 pj=10 m=3",
      "D1 (OUT GND) sky130_fd_pr__diode_pw2nd_05v5 area=6 perim=10 m=3"],
    ["gf180mcu", "diode_nd2ps_03v3",
      "D1 OUT GND diode_nd2ps_03v3 area=6e-12 pj=0.00001 m=3",
      "D1 (OUT GND) diode_nd2ps_03v3 area=6e-12 perim=0.00001 m=3"],
    ["ihp-sg13g2", "dantenna",
      "XD1 OUT GND dantenna w=2u l=3u m=3",
      "D1 (OUT GND) dantenna w=2u l=3u m=3"]
  ] as const)("exports %s geometry with the model's instance conventions", (process, model, spice, spectre) => {
    const document = diodeDivider();
    document.netlistProcess = process;
    const instance = document.components.find(part => part.type === "diode")!;
    instance.values = { "netlist:model": model, "diode:w": "2u", "diode:l": "3u", "diode:m": "3" };
    const restored = parseSchematicDocumentFile(serializeSchematicDocumentFile(document));
    expect(restored.components.find(part => part.type === "diode")?.values).toEqual(instance.values);
    const design = buildStructuralNetlist(restored);
    expect(design.diagnostics.filter(item => item.severity === "error")).toEqual([]);
    expect(printNetlist(design, "spice")).toContain(spice);
    expect(printNetlist(design, "spectre")).toContain(spectre);
    expect(printNetlist(design, "spice")).not.toContain(".model");
  });

  it("leaves an explicitly selected external diode model to the simulator library", () => {
    const document = diodeDivider();
    document.netlistProcess = "custom";
    document.components.find(part => part.type === "diode")!.values["netlist:model"] = "diode";
    const design = buildStructuralNetlist(document);
    expect(printNetlist(design, "spice")).toContain("D1 OUT GND diode area=1 m=1");
    expect(printNetlist(design, "spice")).not.toContain(".model diode D");
    expect(printNetlist(design, "spectre")).not.toContain("model diode diode");
  });

  it("derives symbolic area for a custom primitive and diagnoses invalid dimensions", () => {
    const document = diodeDivider();
    document.netlistProcess = "custom";
    const instance = document.components.find(part => part.type === "diode")!;
    instance.values = { "netlist:model": "D1N4148", "diode:w": "WD", "diode:l": "3u" };
    const design = buildStructuralNetlist(document);
    expect(printNetlist(design, "spice")).toContain("D1 OUT GND D1N4148 area={WD*0.000003/1e-12} m=1");
    expect(printNetlist(design, "spectre")).toContain("D1 (OUT GND) D1N4148 area=(WD*0.000003/1e-12) m=1");
    instance.values["diode:l"] = "-1";
    expect(buildStructuralNetlist(document).diagnostics).toContainEqual(expect.objectContaining({
      code: "INVALID_VALUE", componentId: instance.id
    }));
  });

  it.each([
    [{}, "rd_D1", "1"],
    [{ Cj: "" }, "rd_D1", "1+s*rd_D1*Cj_D1"],
    [{ Cd: "" }, "rd_D1", "1+s*rd_D1*Cd_D1"],
    [{ rs: "" }, "rs_D1+rd_D1", "1"],
    [{ rs: "", Cj: "", Cd: "" }, "rs_D1*(1+s*rd_D1*(Cj_D1+Cd_D1))+rd_D1", "1+s*rd_D1*(Cj_D1+Cd_D1)"]
  ])("linearizes a diode divider with optional parameters %j", (settings, numerator, denominator) => {
    const result = analyzeSchematic(diodeDivider(), {
      inputP: "IN", inputN: "0", outputP: "OUT", outputN: "0", smallSignal: { d1: settings }
    }, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    const actual = nerdamer(`rationalize(${result.transferExpression})`);
    expect(nerdamer(
      `expand((${actual.numerator()})*(R*(${denominator})+(${numerator}))-(${numerator})*(${actual.denominator()}))`
    ).toString()).toBe("0");
    expect(result.transferTex).toContain("r_{d,D1}");
  });
  it("uses standard two-terminal spacing and allocates D references", () => {
    const def = getComponentDef("diode");
    expect(PALETTE_ORDER).toContain("diode");
    expect(def.size).toEqual(getComponentDef("resistor").size);
    expect(def.pins).toEqual([
      { id: "a", label: "A", role: "p", x: -40, y: 0 },
      { id: "k", label: "K", role: "n", x: 40, y: 0 }
    ]);
    const refs = new ComponentRefAllocator();
    expect(refs.next("diode")).toBe("D1");
    expect(refs.next("diode")).toBe("D2");
  });

  it("shares its anode-to-cathode artwork across the canvas, palette and SVG", () => {
    const cell = makeComponentCell(diode());
    const leads = "M 10 28 L 38 28 M 62 28 L 90 28";
    const body = "M 38 16 L 62 28 L 38 40 Z M 62 16 L 62 40";
    expect(cell.attr("symbolBody/d")).toBe(leads);
    expect(cell.attr("symbolAccent/d")).toBe(body);
    expect(cell.attr("symbolBody/strokeWidth")).toBe(SYMBOL_STROKE_WIDTH);
    expect(cell.attr("symbolAccent/strokeWidth")).toBe(2 * SYMBOL_STROKE_WIDTH);
    const svg = renderComponentSvg(diode());
    expect(svg).toContain(`d="${body}"`);
    expect(svg).toContain(`d="${leads}"`);
    expect(paletteSymbolPreview("diode")).toContain(`d="${body}"`);
  });

  it.each([0, 90, 180, 270])("preserves polarity, wiring and saved data at %s degrees, including mirrors", rotation => {
    for (const mirrored of [false, true]) {
      const component = diode(rotation, mirrored);
      const a = componentPinPoint(component, "a");
      const k = componentPinPoint(component, "k");
      const direction = mirrored ? -1 : 1;
      const offsets = [
        { x: -40, y: 0 }, { x: 0, y: -40 }, { x: 40, y: 0 }, { x: 0, y: 40 }
      ];
      const offset = offsets[rotation / 90];
      expect(a).toEqual({ x: 200 + direction * offset.x, y: 200 + direction * offset.y });
      expect(k).toEqual({ x: 200 - direction * offset.x, y: 200 - direction * offset.y });
      const document = fixtureDocument({ components: [component], wires: [a, k].map((point, index) =>
        fixtureWire(`w${index}`, [point, { x: 200 + 2 * (point.x - 200), y: 200 + 2 * (point.y - 200) }])
      ) });
      const restored = parseSchematicDocumentFile(serializeSchematicDocumentFile(document));
      expect(restored.components).toEqual(document.components);
      expect(restored.connections).toEqual(document.connections);
      const netlist = extractNetlist(restored);
      const pins = netlist.components[0].pins;
      expect(Object.keys(pins)).toEqual(["a", "k"]);
      expect(pins.a).not.toBe(pins.k);
      expect(buildSchematicSelectionNetlist(document, [component.id])?.text)
        .toContain(`D1 (${pins.a} ${pins.k}) diode`);
    }
  });
});
