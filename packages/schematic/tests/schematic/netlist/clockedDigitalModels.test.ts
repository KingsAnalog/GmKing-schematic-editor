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
      master: "gmking_comparator_clocked_rising_ideal0",
      nodes: ["Y", "A", "B", "CLK", "VDD", "0"]
    });
    const spice = printNetlist(design, "spice");
    expect(spice).toContain("B_clkact n_clkact 0 v=v(clk)");
    expect(spice).toContain("TD={15p}");
    expect(spice).toContain("T_value");
    expect(spice).toContain("TD={12p}");
    expect(spice).toContain("B_samp");
    expect(spice).toContain("B_sample");
    expect(spice).toContain("(v(inp)>v(inn))?v(vdd):v(vss)");
    expect(spice).toContain("((v(vdd)+v(vss))/2)");
    expect(spice).toContain("B_tgt t_n_tgt 0 v=(v(n_state)");
    expect(spice).toContain("E_out_t out 0 t_n_tgt 0 1");

    const falling = fixtureComponent("comparator", "CMP2", 300, 160);
    falling.values.clock = "falling";
    const fallingDesign = buildStructuralNetlist(labeled([[
      falling, { inp: "A", inn: "B", out: "Y", clk: "CLK" }
    ]]));
    expect(fallingDesign.instances.find(candidate => candidate.componentId === falling.id)?.master)
      .toBe("gmking_comparator_clocked_falling_ideal0");
    const fallingSpice = printNetlist(fallingDesign, "spice");
    expect(fallingSpice).toContain("(v(vdd)+v(vss)-v(clk))");
    expect(fallingSpice).toContain("B_sample");
  });

  it("samples a differential comparator and holds complementary outputs", () => {
    const comparator = fixtureComponent("diffComparator", "DCMP1", 300, 160);
    comparator.values.clock = "falling";
    const design = buildStructuralNetlist(labeled([[
      comparator, { inp: "A", inn: "B", outp: "YP", outn: "YN", clk: "CLK" }
    ]]));
    expect(design.instances.find(candidate => candidate.componentId === comparator.id)).toMatchObject({
      master: "gmking_diffcomparator_clocked_falling_ideal0",
      nodes: ["YP", "YN", "A", "B", "CLK", "VDD", "0"]
    });
    const spice = printNetlist(design, "spice");
    expect(spice).toContain("B_sample");
    expect(spice).toContain("B_tgtp p_n_tgt 0 v=(v(n_state)");
    expect(spice).toContain("B_tgtn n_n_tgt 0 v=(v(n_state)");
    expect(spice).toContain(")?v(vss):v(vdd)");
    expect(spice).toContain("(v(inp)>v(inn))?v(vdd):v(vss)");
    expect(spice).toContain("E_out_p outp 0 p_n_tgt 0 1");
    expect(spice).toContain("E_out_n outn 0 n_n_tgt 0 1");
  });

  it("samples slicer levels N=1 and N=3 with N+1 outputs", () => {
    const one = fixtureComponent("slicer", "SLC1", 300, 160);
    one.values.clock = "falling";
    const oneDesign = buildStructuralNetlist(labeled([[one, { in: "A", out: "Y", clk: "CLK" }]]));
    expect(oneDesign.instances.find(candidate => candidate.componentId === one.id)).toMatchObject({
      master: "gmking_slicer_1_clocked_falling",
      nodes: ["Y", "A", "CLK", "VDD", "0"]
    });
    const oneSpice = printNetlist(oneDesign, "spice");
    expect(oneSpice).toContain("(v(in)<(v(vss)+(v(vdd)-v(vss))*0.5/1))?(v(vss)+(v(vdd)-v(vss))*0/1):(v(vss)+(v(vdd)-v(vss))*1/1)");
    expect(oneSpice).toContain("B_slc out 0 v=v(n_state)");

    const three = fixtureComponent("slicer", "SLC3", 300, 160);
    three.values.levels = "3";
    three.values.clock = "rising";
    const threeDesign = buildStructuralNetlist(labeled([[three, { in: "A", out: "Y", clk: "CLK" }]]));
    expect(threeDesign.instances.find(candidate => candidate.componentId === three.id)).toMatchObject({
      master: "gmking_slicer_3_clocked_rising",
      nodes: ["Y", "A", "CLK", "VDD", "0"]
    });
    const threeSpice = printNetlist(threeDesign, "spice");
    expect(threeSpice).toContain("(v(in)<(v(vss)+(v(vdd)-v(vss))*0.5/3))");
    expect(threeSpice).toContain("(v(vss)+(v(vdd)-v(vss))*3/3)");
    expect(threeSpice).toContain("B_sample");
    expect(threeSpice).toContain("T_pw");
  });

  it("emits unclocked comparators and slicers with explicit rails and no sampler", () => {
    const comparator = fixtureComponent("comparator", "CMP1", 300, 160);
    const comparatorDesign = buildStructuralNetlist(labeled([[comparator, { inp: "A", inn: "B", out: "Y" }]]));
    expect(comparatorDesign.instances.find(candidate => candidate.componentId === comparator.id)).toMatchObject({
      master: "gmking_comparator_ideal0",
      nodes: ["Y", "A", "B", "VDD", "0"]
    });
    expect(printNetlist(comparatorDesign, "spice")).toContain("E_out out 0 n_tgt 0 1");
    expect(printNetlist(comparatorDesign, "spice")).not.toContain("B_sample");

    const slicer = fixtureComponent("slicer", "SLC1", 300, 160);
    const slicerDesign = buildStructuralNetlist(labeled([[slicer, { in: "A", out: "Y" }]]));
    expect(slicerDesign.instances.find(candidate => candidate.componentId === slicer.id)).toMatchObject({
      master: "gmking_slicer_1",
      nodes: ["Y", "A", "VDD", "0"]
    });
    expect(printNetlist(slicerDesign, "spice")).toContain("B_slc out 0 v=");
  });

  it("keeps clocked comparator timing stages separate from the sampler state", () => {
    const comparator = fixtureComponent("comparator", "CMP1", 300, 160);
    comparator.values.clock = "rising";
    comparator.values.td = "5n";
    comparator.values.trise = "2n";
    comparator.values.tfall = "4n";
    const design = buildStructuralNetlist(labeled([[
      comparator, { inp: "A", inn: "B", out: "Y", clk: "CLK" }
    ]]));
    expect(design.instances.find(candidate => candidate.componentId === comparator.id)?.master)
      .toBe("gmking_comparator_clocked_rising_stretch_low_delay");
    const spice = printNetlist(design, "spice");
    expect(spice).toContain("B_tgt t_n_tgt 0");
    expect(spice).toContain("B_str_t vss t_n_state");
    expect(spice).toContain("E_out_t out 0 t_n_cap 0 1");

    const differential = fixtureComponent("diffComparator", "DCMP1", 300, 160);
    differential.values.clock = "falling";
    differential.values.td = "5n";
    differential.values.trise = "2n";
    differential.values.tfall = "4n";
    const differentialDesign = buildStructuralNetlist(labeled([[
      differential, { inp: "A", inn: "B", outp: "YP", outn: "YN", clk: "CLK" }
    ]]));
    expect(differentialDesign.instances.find(candidate => candidate.componentId === differential.id)?.master)
      .toBe("gmking_diffcomparator_clocked_falling_stretch_low_delay");
    const differentialSpice = printNetlist(differentialDesign, "spice");
    expect(differentialSpice).toContain("B_tgtp p_n_tgt 0");
    expect(differentialSpice).toContain("B_tgtn n_n_tgt 0");
    expect(differentialSpice).toContain("E_out_p outp 0 p_n_cap 0 1");
    expect(differentialSpice).toContain("E_out_n outn 0 n_n_cap 0 1");
  });

  it("holds the sampler idle at vss for negative-rail midpoints", () => {
    for (const type of ["comparator", "diffComparator", "slicer"] as const) {
      const part = fixtureComponent(type, "X1", 300, 160);
      part.values.clock = "rising";
      if (type === "slicer") part.values.levels = "3";
      const nets: Record<string, string> = type === "comparator" ? { inp: "A", inn: "B", out: "Y", clk: "CLK" }
        : type === "diffComparator" ? { inp: "A", inn: "B", outp: "YP", outn: "YN", clk: "CLK" }
          : { in: "A", out: "Y", clk: "CLK" };
      const design = buildStructuralNetlist(labeled([[part, nets]]));
      const spice = printNetlist(design, "spice");
      expect(spice).toContain("?v(vdd):v(vss)):v(vss)");
      expect(spice).not.toContain("?v(vdd):0):0");
    }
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
