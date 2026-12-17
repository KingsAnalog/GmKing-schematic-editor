import { describe, expect, it } from "vitest";
import { buildStructuralNetlist, printNetlist } from "../../../src/schematic/netlist/index";
import { executeSchematicPropertyBatchCommand } from "../../../src/schematic/propertyBatchCommands";
import { buildSchematicPropertyPanelInput } from "../../../src/schematic/propertyPanelProjection";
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

const logicNets = (type: ComponentInstance["type"]): Record<string, string> =>
  type === "inverter" || type === "digitalBuffer"
    ? { in: "A", out: "Y" }
    : { in1: "A", in2: "B", out: "Y" };

describe("digital gate netlist models", () => {
  it.each(["inverter", "digitalBuffer", "and", "nand", "or", "nor", "xor", "xnor"] as const)(
    "exports %s with shared timing parameters", type => {
      const gate = fixtureComponent(type, "X1", 300, 160);
      gate.values.td = "2n";
      gate.values.trise = "1n";
      gate.values.tfall = "3n";
      const document = labeled([[gate, logicNets(type)]]);
      const design = buildStructuralNetlist(document);
      expect(design.diagnostics.filter(diagnostic => diagnostic.severity === "error")).toEqual([]);
      const instance = design.instances.find(candidate => candidate.componentId === gate.id);
      expect(instance).toMatchObject({
        kind: "digital",
        master: `gmking_logic_${type.toLowerCase()}_${type === "inverter" || type === "digitalBuffer" ? 1 : 2}_stretch_low_delay`,
        params: { td: "2e-9", trise: "1e-9", tfall: "3e-9" }
      });
      expect(instance?.nodes).toEqual(type === "inverter" || type === "digitalBuffer"
        ? ["Y", "A", "VDD", "0"]
        : ["Y", "A", "B", "VDD", "0"]);
      for (const format of ["spice", "spectre"] as const) {
        const text = printNetlist(design, format);
        expect(text).toContain("B_tgt");
        expect(text).toContain("T_common");
        expect(text).toContain("B_str");
        expect(text).toContain("C_str");
        expect(text).toContain("B_slew");
        expect(text).toContain("E_out");
        expect(text).toContain("td=2e-9");
        expect(text).toContain("trise=1e-9");
        expect(text).toContain("tfall=3e-9");
      }
    });

  it("uses an ideal-edge master when both rise and fall are zero", () => {
    const gate = fixtureComponent("and", "X1", 300, 160);
    const document = labeled([[gate, logicNets("and")]]);
    const design = buildStructuralNetlist(document);
    const instance = design.instances.find(candidate => candidate.componentId === gate.id);
    expect(instance?.master).toBe("gmking_logic_and_2_ideal0");
    expect(instance?.params).toEqual({ td: "0", trise: "0", tfall: "0" });
    const spice = printNetlist(design, "spice");
    expect(spice).not.toContain("T_delay");
    expect(spice).not.toContain("T_rise");
    expect(spice).toContain("E_out out 0 n_tgt 0 1");
  });

  it("uses direct edge paths at the causal bound and removes the old fixed clamp", () => {
    const atBound = fixtureComponent("and", "X1", 300, 160);
    atBound.values.td = "0";
    atBound.values.trise = "1n";
    atBound.values.tfall = "1n";
    const atBoundDesign = buildStructuralNetlist(labeled([[atBound, logicNets("and")]]));
    expect(atBoundDesign.instances.find(candidate => candidate.componentId === atBound.id)?.master)
      .toBe("gmking_logic_and_2_direct");
    const directSpice = printNetlist(atBoundDesign, "spice");
    expect(directSpice).not.toContain("T_rise");
    expect(directSpice).not.toContain("T_fall");
    expect(directSpice).toContain("B_del n_del 0 v=v(n_tgt)");

    const fallingBound = fixtureComponent("and", "X1", 300, 160);
    fallingBound.values.td = "2n";
    fallingBound.values.trise = "1n";
    fallingBound.values.tfall = "5n";
    const fallingDesign = buildStructuralNetlist(labeled([[fallingBound, logicNets("and")]]));
    expect(fallingDesign.instances.find(candidate => candidate.componentId === fallingBound.id)?.master)
      .toBe("gmking_logic_and_2_stretch_low");
    const fallingSpice = printNetlist(fallingDesign, "spice");
    expect(fallingSpice).toContain("B_str");
    expect(fallingSpice).toContain("B_shape");
    expect(fallingSpice).toContain("B_del n_del 0 v=v(n_shape)");
    expect(fallingSpice).not.toContain("T_rise");
    expect(fallingSpice).not.toContain("T_fall");
    expect(fallingSpice).not.toContain("1e-10");
  });

  it("uses the parametric timing model for symbolic timing values", () => {
    const gate = fixtureComponent("and", "X1", 300, 160);
    gate.values.td = "T_DELAY";
    gate.values.trise = "T_RISE";
    gate.values.tfall = "T_FALL";
    const design = buildStructuralNetlist(labeled([[gate, logicNets("and")]]));
    const instance = design.instances.find(candidate => candidate.componentId === gate.id);
    expect(instance).toMatchObject({
      master: "gmking_logic_and_2_parametric",
      params: { td: "T_DELAY", trise: "T_RISE", tfall: "T_FALL" }
    });
    for (const format of ["spice", "spectre"] as const) {
      const text = printNetlist(design, format);
      expect(text).toContain("B_str_h");
      expect(text).toContain("B_str_l");
      expect(text).toContain("T_common");
      expect(text).not.toContain("T_rise");
      expect(text).not.toContain("B_sel");
    }
  });

  it("binds visible supply pins to connected rails and diagnoses floating visible supplies", () => {
    const gate = fixtureComponent("and", "X1", 300, 160);
    gate.values["pinVisible:vdd"] = "true";
    gate.values["pinVisible:gnd"] = "true";
    const connected = labeled([[gate, { ...logicNets("and"), vdd: "VDD_EXT", gnd: "VSS_EXT" }]]);
    const design = buildStructuralNetlist(connected);
    expect(design.instances.find(candidate => candidate.componentId === gate.id)?.nodes)
      .toEqual(["Y", "A", "B", "VDD_EXT", "VSS_EXT"]);
    const floating = labeled([[gate, logicNets("and")]]);
    const floatingDesign = buildStructuralNetlist(floating);
    expect(floatingDesign.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "FLOATING_PIN", severity: "error", componentId: gate.id, pinId: "vdd" }),
      expect.objectContaining({ code: "FLOATING_PIN", severity: "error", componentId: gate.id, pinId: "gnd" })
    ]));
  });

  it("reports invalid timing and keeps the timer parameters on both formats", () => {
    const gate = fixtureComponent("and", "X1", 300, 160);
    gate.values.td = "-1n";
    const document = labeled([[gate, logicNets("and")]]);
    const design = buildStructuralNetlist(document);
    expect(design.diagnostics).toContainEqual(expect.objectContaining({
      code: "DIGITAL_CONFIGURATION", severity: "error", componentId: gate.id
    }));
  });

  it("emits unclocked comparators, complementary differential comparators and sliced levels", () => {
    const comparator = fixtureComponent("comparator", "CMP1", 300, 160);
    const comparatorDesign = buildStructuralNetlist(labeled([[comparator, { inp: "A", inn: "B", out: "Y" }]]));
    const comparatorInstance = comparatorDesign.instances.find(candidate => candidate.componentId === comparator.id);
    expect(comparatorInstance).toMatchObject({
      kind: "digital", master: "gmking_comparator_ideal0", nodes: ["Y", "A", "B", "VDD", "0"],
      params: { td: "0", trise: "0", tfall: "0" }
    });
    expect(printNetlist(comparatorDesign, "spice")).toContain("B_tgt n_tgt 0 v=(v(inp)>v(inn))?v(vdd):v(vss)");
    expect(printNetlist(comparatorDesign, "spectre")).toContain("B_tgt (n_tgt 0) bsource v=(v(inp)>v(inn))?v(vdd):v(vss)");
    expect(printNetlist(comparatorDesign, "spice")).toContain(".subckt gmking_comparator_ideal0 out inp inn vdd vss td=0 trise=0 tfall=0");

    const differential = fixtureComponent("diffComparator", "DCMP1", 300, 160);
    const differentialDesign = buildStructuralNetlist(labeled([[
      differential, { inp: "A", inn: "B", outp: "YP", outn: "YN" }
    ]]));
    expect(differentialDesign.instances.find(candidate => candidate.componentId === differential.id)).toMatchObject({
      kind: "digital", master: "gmking_diffcomparator_ideal0", nodes: ["YP", "YN", "A", "B", "VDD", "0"],
      params: { td: "0", trise: "0", tfall: "0" }
    });
    const differentialSpice = printNetlist(differentialDesign, "spice");
    expect(differentialSpice).toContain("B_tgtp p_n_tgt 0 v=(v(inp)>v(inn))?v(vdd):v(vss)");
    expect(differentialSpice).toContain("B_tgtn n_n_tgt 0 v=(v(inp)>v(inn))?v(vss):v(vdd)");
    expect(differentialSpice).toContain("E_out_p outp 0 p_n_tgt 0 1");
    expect(differentialSpice).toContain("E_out_n outn 0 n_n_tgt 0 1");

    const slicer = fixtureComponent("slicer", "SLC1", 300, 160);
    slicer.values.levels = "3";
    const slicerDesign = buildStructuralNetlist(labeled([[slicer, { in: "A", out: "Y" }]]));
    expect(slicerDesign.instances.find(candidate => candidate.componentId === slicer.id)).toMatchObject({
      kind: "digital", master: "gmking_slicer_3", nodes: ["Y", "A", "VDD", "0"]
    });
    const slicerSpice = printNetlist(slicerDesign, "spice");
    expect(slicerSpice).toContain("(v(in)<(v(vss)+(v(vdd)-v(vss))*0.5/3))");
    expect(slicerSpice).toContain("(v(vss)+(v(vdd)-v(vss))*1/3)");
    expect(slicerSpice).toContain("(v(vss)+(v(vdd)-v(vss))*3/3)");
  });

  it("uses levels as the number of SLC thresholds with N+1 output levels", () => {
    const slicer = fixtureComponent("slicer", "SLC1", 300, 160);
    slicer.values.levels = "1";
    const design = buildStructuralNetlist(labeled([[slicer, { in: "A", out: "Y" }]]));
    expect(design.instances.find(candidate => candidate.componentId === slicer.id)).toMatchObject({
      kind: "digital", master: "gmking_slicer_1", nodes: ["Y", "A", "VDD", "0"]
    });
    expect(printNetlist(design, "spice")).toContain(
      "(v(in)<(v(vss)+(v(vdd)-v(vss))*0.5/1))?(v(vss)+(v(vdd)-v(vss))*0/1):(v(vss)+(v(vdd)-v(vss))*1/1)"
    );
    slicer.values.levels = "3";
    const threeLevels = buildStructuralNetlist(labeled([[slicer, { in: "A", out: "Y" }]]));
    expect(threeLevels.instances.find(candidate => candidate.componentId === slicer.id)).toMatchObject({
      master: "gmking_slicer_3"
    });
    expect(printNetlist(threeLevels, "spice")).toContain("(v(vss)+(v(vdd)-v(vss))*3/3)");
  });

  it("exports clocked comparators and slicers with a clock pin", () => {
    for (const type of ["comparator", "diffComparator", "slicer"] as const) {
      const component = fixtureComponent(type, "X1", 300, 160);
      component.values.clock = "rising";
      const nets: Record<string, string> = type === "comparator" ? { inp: "A", inn: "B", out: "Y", clk: "CLK" }
        : type === "diffComparator" ? { inp: "A", inn: "B", outp: "YP", outn: "YN", clk: "CLK" }
          : { in: "A", out: "Y", clk: "CLK" };
      const design = buildStructuralNetlist(labeled([[component, nets]]));
      const instance = design.instances.find(candidate => candidate.componentId === component.id);
      expect(instance).toBeDefined();
      expect(instance?.nodes).toContain("CLK");
      expect(design.diagnostics.filter(diagnostic => diagnostic.severity === "error")).toEqual([]);
    }
  });

  it("projects and edits logic timing fields", () => {
    const gate = fixtureComponent("and", "X1", 300, 160);
    gate.values.td = "1n";
    const document = labeled([[gate, logicNets("and")]]);
    const input = buildSchematicPropertyPanelInput({
      document, hasSelection: true,
      targets: { components: [gate], wires: [], netLabels: [], junctionPoints: [], notes: [] }
    });
    expect(input.component?.sourceFields).toEqual([
      expect.objectContaining({ key: "td", label: "Propagation delay", unit: "s", value: expect.objectContaining({ state: "uniform", value: "1n" }) }),
      expect.objectContaining({ key: "trise", label: "Rise time", unit: "s", value: expect.objectContaining({ state: "uniform", value: "0" }) }),
      expect.objectContaining({ key: "tfall", label: "Fall time", unit: "s", value: expect.objectContaining({ state: "uniform", value: "0" }) })
    ]);
    const result = executeSchematicPropertyBatchCommand(document,
      { selectedIds: [gate.id], selectedNoteIds: [] },
      { kind: "component-field", key: "trise", value: "2n" });
    expect(result).toMatchObject({ changed: true });
    expect(gate.values.trise).toBe("2n");
  });

  it("projects and edits comparator timing and supply controls for both families and clock modes", () => {
    for (const type of ["comparator", "diffComparator"] as const) {
      for (const clock of ["none", "rising", "falling"] as const) {
        const comparator = fixtureComponent(type, "X1", 300, 160);
        if (clock !== "none") comparator.values.clock = clock;
        const document = fixtureDocument({ components: [comparator] });
        const input = buildSchematicPropertyPanelInput({
          document, hasSelection: true,
          targets: { components: [comparator], wires: [], junctionPoints: [], netLabels: [], notes: [] }
        });
        expect(input.component?.sourceFields).toEqual([
          expect.objectContaining({ key: "td", label: "Propagation delay", unit: "s",
            value: expect.objectContaining({ state: "uniform", value: "0" }) }),
          expect.objectContaining({ key: "trise", label: "Rise time", unit: "s",
            value: expect.objectContaining({ state: "uniform", value: "0" }) }),
          expect.objectContaining({ key: "tfall", label: "Fall time", unit: "s",
            value: expect.objectContaining({ state: "uniform", value: "0" }) })
        ]);
        expect(input.component?.pinSettings?.map(pin => pin.id)).toEqual(["vdd", "vss"]);
        expect(input.component?.pinSettings?.map(pin => pin.visible)).toEqual([
          { state: "uniform", value: false },
          { state: "uniform", value: false }
        ]);
        const selection = { selectedIds: [comparator.id], selectedNoteIds: [] };
        expect(executeSchematicPropertyBatchCommand(document, selection,
          { kind: "component-field", key: "trise", value: "2n" })).toMatchObject({ changed: true });
        expect(comparator.values.trise).toBe("2n");
        expect(executeSchematicPropertyBatchCommand(document, selection,
          { kind: "component-field", key: "td", value: "-1n" })).toMatchObject({ changed: false });
        expect(executeSchematicPropertyBatchCommand(document, selection,
          { kind: "component-pin-visibility", pinId: "vdd", visible: true })).toMatchObject({ changed: true });
        expect(comparator.values["pinVisible:vdd"]).toBe("true");
      }
    }
  });

  it("times both comparator families with their own output edge directions", () => {
    const comparator = fixtureComponent("comparator", "CMP1", 300, 160);
    comparator.values.td = "10n";
    comparator.values.trise = "2n";
    comparator.values.tfall = "4n";
    const comparatorDesign = buildStructuralNetlist(labeled([[comparator, { inp: "A", inn: "B", out: "Y" }]]));
    expect(comparatorDesign.instances.find(candidate => candidate.componentId === comparator.id)).toMatchObject({
      master: "gmking_comparator_stretch_low_delay",
      nodes: ["Y", "A", "B", "VDD", "0"],
      params: { td: "1e-8", trise: "2e-9", tfall: "4e-9" }
    });
    for (const format of ["spice", "spectre"] as const) {
      const netlist = printNetlist(comparatorDesign, format);
      expect(netlist).toContain("B_tgt");
      expect(netlist).toContain("T_common");
      expect(netlist).toContain("B_slew");
    }

    const differential = fixtureComponent("diffComparator", "DCMP1", 300, 160);
    differential.values.td = "10n";
    differential.values.trise = "2n";
    differential.values.tfall = "4n";
    const differentialDesign = buildStructuralNetlist(labeled([[
      differential, { inp: "A", inn: "B", outp: "YP", outn: "YN" }
    ]]));
    expect(differentialDesign.instances.find(candidate => candidate.componentId === differential.id)).toMatchObject({
      master: "gmking_diffcomparator_stretch_low_delay",
      nodes: ["YP", "YN", "A", "B", "VDD", "0"],
      params: { td: "1e-8", trise: "2e-9", tfall: "4e-9" }
    });
    for (const format of ["spice", "spectre"] as const) {
      const netlist = printNetlist(differentialDesign, format);
      expect(netlist).toContain("B_tgtp");
      expect(netlist).toContain("B_tgtn");
      expect(netlist).toContain("B_slew_p");
      expect(netlist).toContain("B_slew_n");
      expect(netlist).toContain("E_out_p");
      expect(netlist).toContain("E_out_n");
    }
  });

  it("binds exposed comparator supplies, diagnoses floating rails, and reuses timing definitions", () => {
    const connected = fixtureComponent("comparator", "CMP1", 300, 160);
    connected.values["pinVisible:vdd"] = "true";
    connected.values["pinVisible:vss"] = "true";
    connected.values.td = "1n";
    const connectedDesign = buildStructuralNetlist(labeled([[
      connected, { inp: "A", inn: "B", out: "Y", vdd: "VDD_EXT", vss: "VSS_EXT" }
    ]]));
    expect(connectedDesign.instances.find(candidate => candidate.componentId === connected.id)?.nodes)
      .toEqual(["Y", "A", "B", "VDD_EXT", "VSS_EXT"]);

    const floating = fixtureComponent("comparator", "CMP2", 300, 160);
    floating.values["pinVisible:vdd"] = "true";
    floating.values["pinVisible:vss"] = "true";
    const floatingDesign = buildStructuralNetlist(labeled([[floating, { inp: "A", inn: "B", out: "Y" }]]));
    expect(floatingDesign.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "FLOATING_PIN", severity: "error", componentId: floating.id, pinId: "vdd" }),
      expect.objectContaining({ code: "FLOATING_PIN", severity: "error", componentId: floating.id, pinId: "vss" })
    ]));

    const first = fixtureComponent("comparator", "CMP3", 300, 160);
    first.values.td = "1n";
    const second = fixtureComponent("comparator", "CMP4", 300, 220);
    second.values.td = "2n";
    const reuseDesign = buildStructuralNetlist(labeled([
      [first, { inp: "A1", inn: "B1", out: "Y1" }],
      [second, { inp: "A2", inn: "B2", out: "Y2" }]
    ]));
    const comparators = reuseDesign.instances.filter(candidate => candidate.type === "comparator");
    expect(comparators.map(candidate => candidate.master)).toEqual([
      "gmking_comparator_ideal", "gmking_comparator_ideal"
    ]);
    expect(comparators.map(candidate => candidate.params.td)).toEqual(["1e-9", "2e-9"]);
    expect(printNetlist(reuseDesign, "spice").split(".subckt gmking_comparator_ideal").length).toBe(2);
  });

  it("declares an explicit slicer vss port and passes parent ground in both netlist formats", () => {
    for (const clock of ["none", "rising", "falling"] as const) {
      const slicer = fixtureComponent("slicer", "SLC1", 300, 160);
      slicer.values.levels = "3";
      if (clock !== "none") slicer.values.clock = clock;
      const nets = { in: "A", out: "Y", ...(clock === "none" ? {} : { clk: "CLK" }) };
      const design = buildStructuralNetlist(labeled([[slicer, nets]]));
      const instance = design.instances.find(candidate => candidate.componentId === slicer.id)!;
      expect(instance.nodes).toEqual(clock === "none" ? ["Y", "A", "VDD", "0"] : ["Y", "A", "CLK", "VDD", "0"]);
      const suffix = clock === "none" ? "" : `_clocked_${clock}`;
      expect(instance.master).toBe(`gmking_slicer_3${suffix}`);
      expect(printNetlist(design, "spice")).toContain(
        `.subckt gmking_slicer_3${suffix} ${clock === "none" ? "out in vdd vss" : "out in clk vdd vss"}`
      );
      expect(printNetlist(design, "spectre")).toContain(
        `subckt gmking_slicer_3${suffix} (${clock === "none" ? "out in vdd vss" : "out in clk vdd vss"})`
      );
    }
  });

  it("exports a transmission gate behavioral subcircuit with td delay and rail-limited analog data", () => {
    const gate = fixtureComponent("transmissionGate", "TG1", 300, 160);
    gate.values.td = "2n";
    const document = labeled([[gate, { a: "A", b: "B", en: "EN", enbar: "ENBAR" }]]);
    const design = buildStructuralNetlist(document);
    expect(design.diagnostics.filter(diagnostic => diagnostic.severity === "error")).toEqual([]);
    const instance = design.instances.find(candidate => candidate.componentId === gate.id);
    expect(instance).toMatchObject({
      kind: "digital",
      master: "gmking_tg_delay",
      nodes: ["B", "A", "EN", "ENBAR", "VDD", "0"],
      params: { td: "2e-9" }
    });
    const spice = printNetlist(design, "spice");
    const spectre = printNetlist(design, "spectre");
    for (const text of [spice, spectre]) {
      expect(text).toContain("B_limit");
      expect(text).toContain("T_line");
      expect(text).toContain("B_drv");
      expect(text).toContain("min(max(v(a),v(vss)),v(vdd))");
      expect(text).toContain("v(enbar)<");
    }
    expect(spice).toContain(".subckt gmking_tg_delay b a en enbar vdd vss td=0");
    expect(spice).toContain("T_line n_lim 0 n_del 0 Z0=50 TD={max(td,0)}");
    expect(spectre).toContain("subckt gmking_tg_delay (b a en enbar vdd vss)");
    expect(spectre).toContain("T_line (n_lim 0 n_del 0) tline z0=50 td=max(td,0)");
  });

  it("uses a direct clamp path at td=0, allows an unconnected ENbar, and diagnoses a missing EN", () => {
    const direct = fixtureComponent("transmissionGate", "TG1", 300, 160);
    const directDocument = labeled([[direct, { a: "A", b: "B", en: "EN" }]]);
    const directDesign = buildStructuralNetlist(directDocument);
    expect(directDesign.diagnostics.filter(diagnostic => diagnostic.severity === "error")).toEqual([]);
    expect(directDesign.instances.find(candidate => candidate.componentId === direct.id)).toMatchObject({
      kind: "digital",
      master: "gmking_tg_ideal0",
      nodes: ["B", "A", "EN", "0", "VDD", "0"],
      params: { td: "0" }
    });
    const directSpice = printNetlist(directDesign, "spice");
    expect(directSpice).toContain(".subckt gmking_tg_ideal0 b a en enbar vdd vss td=0");
    expect(directSpice).not.toContain("T_line");
    expect(directSpice).toContain("B_limit");

    const missing = fixtureComponent("transmissionGate", "TG1", 300, 160);
    const missingDesign = buildStructuralNetlist(labeled([[missing, { a: "A", b: "B", enbar: "ENBAR" }]]));
    expect(missingDesign.diagnostics).toContainEqual(expect.objectContaining({
      code: "FLOATING_PIN", severity: "error", componentId: missing.id, pinId: "en"
    }));
  });

  it("diagnoses negative or invalid transmission gate td values", () => {
    for (const raw of ["-1n", "bad value"]) {
      const gate = fixtureComponent("transmissionGate", "TG1", 300, 160);
      gate.values.td = raw;
      const design = buildStructuralNetlist(labeled([[gate, { a: "A", b: "B", en: "EN", enbar: "ENBAR" }]]));
      expect(design.diagnostics).toContainEqual(expect.objectContaining({
        code: "DIGITAL_CONFIGURATION", severity: "error", componentId: gate.id
      }));
      expect(design.instances.some(instance => instance.componentId === gate.id)).toBe(false);
    }
  });
});
