import { describe, expect, it } from "vitest";
import { buildStructuralNetlist, printNetlist } from "../../../src/schematic/netlist/index";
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

describe("clocked comparator, differential comparator, and slicer netlist models", () => {
  it("samples comparator polarity on the configured clock edge", () => {
    const comparator = fixtureComponent("comparator", "CMP1", 300, 160);
    comparator.values.clock = "rising";
    const design = buildStructuralNetlist(labeled([[
      comparator, { inp: "A", inn: "B", out: "Y", clk: "CLK" }
    ]]));
    expect(design.diagnostics.filter(diagnostic => diagnostic.severity === "error")).toEqual([]);
    expect(design.instances.find(candidate => candidate.componentId === comparator.id)).toMatchObject({
      kind: "digital",
      master: "gmking_comparator_clocked_rising",
      nodes: ["Y", "A", "B", "CLK", "VDD"]
    });
    const spice = printNetlist(design, "spice");
    expect(spice).toContain("B_clkact n_clkact 0 v=v(clk)");
    expect(spice).toContain("TD={15p}");
    expect(spice).toContain("T_value");
    expect(spice).toContain("TD={12p}");
    expect(spice).toContain("B_samp");
    expect(spice).toContain("B_sample");
    expect(spice).toContain("(v(inp)>v(inn))?v(vdd):0");
    expect(spice).toContain("B_cmp out 0 v=(v(n_state)");

    const falling = fixtureComponent("comparator", "CMP2", 300, 160);
    falling.values.clock = "falling";
    const fallingDesign = buildStructuralNetlist(labeled([[
      falling, { inp: "A", inn: "B", out: "Y", clk: "CLK" }
    ]]));
    expect(fallingDesign.instances.find(candidate => candidate.componentId === falling.id)?.master)
      .toBe("gmking_comparator_clocked_falling");
    const fallingSpice = printNetlist(fallingDesign, "spice");
    expect(fallingSpice).toContain("(v(vdd)-v(clk))");
    expect(fallingSpice).toContain("B_sample");
  });

  it("samples a differential comparator and holds complementary outputs", () => {
    const comparator = fixtureComponent("diffComparator", "DCMP1", 300, 160);
    comparator.values.clock = "falling";
    const design = buildStructuralNetlist(labeled([[
      comparator, { inp: "A", inn: "B", outp: "YP", outn: "YN", clk: "CLK" }
    ]]));
    expect(design.instances.find(candidate => candidate.componentId === comparator.id)).toMatchObject({
      master: "gmking_diffcomparator_clocked_falling",
      nodes: ["YP", "YN", "A", "B", "CLK", "VDD"]
    });
    const spice = printNetlist(design, "spice");
    expect(spice).toContain("B_sample");
    expect(spice).toContain("B_cmpp outp 0 v=(v(n_state)");
    expect(spice).toContain("B_cmpn outn 0 v=(v(n_state)");
    expect(spice).toContain(")?0:v(vdd)");
    expect(spice).toContain("(v(inp)>v(inn))?v(vdd):0");
  });

  it("samples slicer levels N=1 and N=3 with N+1 outputs", () => {
    const one = fixtureComponent("slicer", "SLC1", 300, 160);
    one.values.clock = "falling";
    const oneDesign = buildStructuralNetlist(labeled([[one, { in: "A", out: "Y", clk: "CLK" }]]));
    expect(oneDesign.instances.find(candidate => candidate.componentId === one.id)).toMatchObject({
      master: "gmking_slicer_1_clocked_falling",
      nodes: ["Y", "A", "CLK", "VDD"]
    });
    const oneSpice = printNetlist(oneDesign, "spice");
    expect(oneSpice).toContain("(v(in)<(v(vdd)*0.5/1))?(v(vdd)*0/1):(v(vdd)*1/1)");
    expect(oneSpice).toContain("B_slc out 0 v=v(n_state)");

    const three = fixtureComponent("slicer", "SLC3", 300, 160);
    three.values.levels = "3";
    three.values.clock = "rising";
    const threeDesign = buildStructuralNetlist(labeled([[three, { in: "A", out: "Y", clk: "CLK" }]]));
    expect(threeDesign.instances.find(candidate => candidate.componentId === three.id)).toMatchObject({
      master: "gmking_slicer_3_clocked_rising",
      nodes: ["Y", "A", "CLK", "VDD"]
    });
    const threeSpice = printNetlist(threeDesign, "spice");
    expect(threeSpice).toContain("(v(in)<(v(vdd)*0.5/3))");
    expect(threeSpice).toContain("(v(vdd)*3/3)");
    expect(threeSpice).toContain("B_sample");
    expect(threeSpice).toContain("T_pw");
  });

  it("keeps unclocked comparator and slicer netlists unchanged", () => {
    const comparator = fixtureComponent("comparator", "CMP1", 300, 160);
    const comparatorDesign = buildStructuralNetlist(labeled([[comparator, { inp: "A", inn: "B", out: "Y" }]]));
    expect(comparatorDesign.instances.find(candidate => candidate.componentId === comparator.id)).toMatchObject({
      master: "gmking_comparator",
      nodes: ["Y", "A", "B", "VDD"]
    });
    expect(printNetlist(comparatorDesign, "spice")).toContain("B_cmp out 0 v=(v(inp)>v(inn))?v(vdd):0");
    expect(printNetlist(comparatorDesign, "spice")).not.toContain("B_sample");

    const slicer = fixtureComponent("slicer", "SLC1", 300, 160);
    const slicerDesign = buildStructuralNetlist(labeled([[slicer, { in: "A", out: "Y" }]]));
    expect(slicerDesign.instances.find(candidate => candidate.componentId === slicer.id)).toMatchObject({
      master: "gmking_slicer_1",
      nodes: ["Y", "A", "VDD"]
    });
    expect(printNetlist(slicerDesign, "spice")).toContain("B_slc out 0 v=");
  });

  it("reports floating clocks through the existing netlist diagnostic path", () => {
    for (const type of ["comparator", "diffComparator", "slicer"] as const) {
      const component = fixtureComponent(type, "X1", 300, 160);
      component.values.clock = "rising";
      const nets: Record<string, string> = type === "comparator" ? { inp: "A", inn: "B", out: "Y" }
        : type === "diffComparator" ? { inp: "A", inn: "B", outp: "YP", outn: "YN" }
          : { in: "A", out: "Y" };
      const design = buildStructuralNetlist(labeled([[component, nets]]));
      expect(design.diagnostics).toContainEqual(expect.objectContaining({
        code: "FLOATING_PIN", severity: "error", componentId: component.id, pinId: "clk"
      }));
    }
  });
});
