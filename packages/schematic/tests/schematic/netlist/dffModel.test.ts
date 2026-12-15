import { describe, expect, it } from "vitest";
import { buildStructuralNetlist, printNetlist } from "../../../src/schematic/netlist/index";
import { executeSchematicPropertyBatchCommand } from "../../../src/schematic/propertyBatchCommands";
import { buildSchematicPropertyPanelInput } from "../../../src/schematic/propertyPanelProjection";
import { resolveComponentDef } from "../../../src/schematic/catalog";
import { componentPinPoint } from "../../../src/schematic/connectivity";
import { parseSchematicDocumentFile, serializeSchematicDocumentFile } from "../../../src/schematic/schematicDocumentFile";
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

const dffNets = { d: "D", clk: "CLK", q: "Q", qbar: "QB" };

describe("DFF behavioral netlist model", () => {
  it("exports sampling, setup/hold checks, and clock-to-Q timing", () => {
    const dff = fixtureComponent("dff", "DFF1", 300, 160);
    dff.values.tcq = "2n";
    dff.values.trise = "1n";
    dff.values.tfall = "3n";
    dff.values.tsetup = "0.8n";
    dff.values.thold = "0.4n";
    const design = buildStructuralNetlist(labeled([[dff, dffNets]]));
    expect(design.diagnostics.filter(diagnostic => diagnostic.severity === "error")).toEqual([]);
    const instance = design.instances.find(candidate => candidate.componentId === dff.id);
    expect(instance).toMatchObject({
      kind: "digital",
      master: "gmking_dff_rising_none_high_none_high_stretch_low_delay",
      nodes: ["Q", "QB", "D", "CLK", "VDD", "0"],
      params: { tcq: "2e-9", trise: "1e-9", tfall: "3e-9", tsetup: "8e-10", thold: "4e-10" }
    });
    for (const format of ["spice", "spectre"] as const) {
      const text = printNetlist(design, format);
      expect(text).toContain("B_samp");
      expect(text).toContain("B_qstate");
      expect(text).toContain("B_setup_bad");
      expect(text).toContain("B_hold_bad");
      expect(text).toContain("T_dhist");
      expect(text).toContain("B_dchange");
      expect(text).toContain("B_recent_s");
      expect(text).toContain("B_recent_h");
      expect(text).toContain("T_data");
      expect(text).toContain("T_rs");
      expect(text).toContain("T_rh");
      expect(text).toContain("T_hclk");
      expect(text).toContain("T_hpw");
      expect(text).toContain("B_tgt");
      expect(text).toContain("B_qbar");
      expect(text).not.toContain("T_dpre");
      expect(text).toMatch(format === "spice" ? /TD=\{15p\}/ : /td=15p/);
      expect(text).toContain("tcq=2e-9");
      expect(text).toContain("tsetup=8e-10");
      expect(text).toContain("thold=4e-10");
    }
    expect(printNetlist(design, "spice")).not.toContain("1e-10");
    expect(printNetlist(design, "spice")).toContain("T_common");
  });

  it("exports falling-edge, sync/async controls, active levels, and visible supplies", () => {
    const dff = fixtureComponent("dff", "DFF1", 300, 160);
    dff.values.dffClockEdge = "falling";
    dff.values.dffSetMode = "synchronous";
    dff.values.dffSetActiveLevel = "low";
    dff.values.dffResetMode = "asynchronous";
    dff.values.dffResetActiveLevel = "low";
    dff.values["pinVisible:vdd"] = "true";
    dff.values["pinVisible:gnd"] = "true";
    const nets = { ...dffNets, set: "SET", reset: "RST", vdd: "VDD_EXT", gnd: "VSS_EXT" };
    const design = buildStructuralNetlist(labeled([[dff, nets]]));
    expect(design.diagnostics.filter(diagnostic => diagnostic.severity === "error")).toEqual([]);
    const instance = design.instances.find(candidate => candidate.componentId === dff.id);
    expect(instance).toMatchObject({
      master: "gmking_dff_falling_synchronous_low_asynchronous_low_ideal0",
      nodes: ["Q", "QB", "D", "CLK", "SET", "RST", "VDD_EXT", "VSS_EXT"]
    });
    const spice = printNetlist(design, "spice");
    expect(spice).toContain("(v(vdd)+v(vss)-v(clk))");
    expect(spice).toContain("v(set)<");
    expect(spice).toContain("v(reset)<");
    expect(spice).toContain("B_qstate");
    expect(spice).toContain("B_qbar");
  });

  it("uses the parametric timing path for symbolic DFF timing values", () => {
    const dff = fixtureComponent("dff", "DFF1", 300, 160);
    dff.values.tcq = "T_CQ";
    dff.values.trise = "T_RISE";
    dff.values.tfall = "T_FALL";
    dff.values.tsetup = "T_SETUP";
    dff.values.thold = "T_HOLD";
    const design = buildStructuralNetlist(labeled([[dff, dffNets]]));
    expect(design.instances.find(candidate => candidate.componentId === dff.id)).toMatchObject({
      master: "gmking_dff_rising_none_high_none_high_parametric",
      params: { tcq: "T_CQ", trise: "T_RISE", tfall: "T_FALL", tsetup: "T_SETUP", thold: "T_HOLD" }
    });
    expect(design.parameters.map(parameter => parameter.name)).toEqual(
      expect.arrayContaining(["T_CQ", "T_RISE", "T_FALL", "T_SETUP", "T_HOLD"])
    );
    for (const format of ["spice", "spectre"] as const) {
      const text = printNetlist(design, format);
      expect(text).toContain("B_str_h");
      expect(text).toContain("B_str_l");
      expect(text).toContain("B_setup_bad");
      expect(text).toContain("B_hold_bad");
      expect(text).not.toContain("T_rise");
      expect(text).not.toContain("B_sel");
    }
  });

  it("projects and edits DFF timing fields and saves them in the document file", () => {
    const dff = fixtureComponent("dff", "DFF1", 300, 160);
    dff.values.tsetup = "1n";
    const document = labeled([[dff, dffNets]]);
    const input = buildSchematicPropertyPanelInput({
      document, hasSelection: true,
      targets: { components: [dff], wires: [], netLabels: [], junctionPoints: [], notes: [] }
    });
    expect(input.component?.sourceFields).toEqual([
      expect.objectContaining({ key: "tcq", label: "Clock-to-Q delay", unit: "s", value: expect.objectContaining({ state: "uniform", value: "0" }) }),
      expect.objectContaining({ key: "trise", label: "Rise time", unit: "s", value: expect.objectContaining({ state: "uniform", value: "0" }) }),
      expect.objectContaining({ key: "tfall", label: "Fall time", unit: "s", value: expect.objectContaining({ state: "uniform", value: "0" }) }),
      expect.objectContaining({ key: "tsetup", label: "Setup time", unit: "s", value: expect.objectContaining({ state: "uniform", value: "1n" }) }),
      expect.objectContaining({ key: "thold", label: "Hold time", unit: "s", value: expect.objectContaining({ state: "uniform", value: "0" }) })
    ]);
    expect(executeSchematicPropertyBatchCommand(document,
      { selectedIds: [dff.id], selectedNoteIds: [] },
      { kind: "component-field", key: "thold", value: "2n" })).toMatchObject({ changed: true });
    expect(executeSchematicPropertyBatchCommand(document,
      { selectedIds: [dff.id], selectedNoteIds: [] },
      { kind: "component-field", key: "tcq", value: "T_CQ" })).toMatchObject({ changed: true });
    expect(executeSchematicPropertyBatchCommand(document,
      { selectedIds: [dff.id], selectedNoteIds: [] },
      { kind: "component-field", key: "trise", value: "0.2n" })).toMatchObject({ changed: true });
    expect(executeSchematicPropertyBatchCommand(document,
      { selectedIds: [dff.id], selectedNoteIds: [] },
      { kind: "component-field", key: "tfall", value: "0.3n" })).toMatchObject({ changed: true });
    expect(dff.values).toMatchObject({ tsetup: "1n", thold: "2n", tcq: "T_CQ", trise: "0.2n", tfall: "0.3n" });
    const restored = parseSchematicDocumentFile(serializeSchematicDocumentFile(document));
    expect(restored.components.find(component => component.id === dff.id)?.values).toMatchObject({
      tsetup: "1n", thold: "2n", tcq: "T_CQ", trise: "0.2n", tfall: "0.3n"
    });
  });

  it("rejects negative DFF timing values", () => {
    const dff = fixtureComponent("dff", "DFF1", 300, 160);
    const document = labeled([[dff, dffNets]]);
    const result = executeSchematicPropertyBatchCommand(document,
      { selectedIds: [dff.id], selectedNoteIds: [] },
      { kind: "component-field", key: "tsetup", value: "-1n" });
    expect(result).toMatchObject({ changed: false });
    expect(dff.values.tsetup).toBeUndefined();
  });
});
