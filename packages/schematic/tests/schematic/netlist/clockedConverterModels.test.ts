import { describe, expect, it } from "vitest";
import {
  CONVERTER_BITS_VALUE_KEY
} from "../../../src/schematic/converterModel";
import { getComponentDef, resolveComponentDef } from "../../../src/schematic/catalog";
import { componentPinPoint } from "../../../src/schematic/connectivity";
import { createSchematicDocument } from "../../../src/schematic/document/documentModel";
import { buildStructuralNetlist } from "../../../src/schematic/netlist/build";
import { printNetlist } from "../../../src/schematic/netlist/print";
import type { ComponentInstance, ComponentType, SchematicDocument } from "../../../src/schematic/types";

function component(type: ComponentType, ref: string, values: Record<string, string> = {}): ComponentInstance {
  const def = getComponentDef(type);
  return {
    id: ref, type, ref, x: 0, y: 0, rotation: 0, mirrored: false,
    variantId: def.defaultVariantId,
    values: { ...(def.defaultValues ?? {}), ...values }
  };
}
function connectedDocument(entries: Array<{ part: ComponentInstance; nets: Record<string, string> }>): SchematicDocument {
  const components: ComponentInstance[] = [];
  const wires: Array<{ id: string; points: Array<{ x: number; y: number }>; routeMode: "orthogonal" }> = [];
  const netLabels: Array<{ id: string; name: string; attachment: { wireId: string; point: { x: number; y: number } } }> = [];
  for (const entry of entries) {
    const part = entry.part;
    components.push(part);
    const def = resolveComponentDef(part);
    for (const [pinId, netName] of Object.entries(entry.nets)) {
      const pin = def.pins.find(candidate => candidate.id === pinId);
      if (!pin) throw new Error(`${part.ref}.${pinId} missing`);
      const start = componentPinPoint(part, pinId);
      const point = pin.x === 0
        ? { x: start.x, y: start.y + Math.sign(pin.y || 1) * 20 }
        : { x: start.x + Math.sign(pin.x) * 20, y: start.y };
      const id = `${part.id}-${pinId}`;
      wires.push({ id, points: [start, point], routeMode: "orthogonal" });
      netLabels.push({ id: `label-${id}`, name: netName, attachment: { wireId: id, point } });
    }
  }
  return createSchematicDocument({ components, wires, netLabels });
}
function clockedLoop(edge: "rising" | "falling") {
  return connectedDocument([
    {
      part: { ...component("adc", "ADC1", { [CONVERTER_BITS_VALUE_KEY]: "8", clock: edge }), x: 200, y: 180 },
      nets: { in: "VIN", out: "D<7:0>", clk: "CLK" }
    },
    {
      part: { ...component("dac", "DAC1", { [CONVERTER_BITS_VALUE_KEY]: "8", clock: edge }), x: 520, y: 180 },
      nets: { in: "D<7:0>", out: "VOUT", clk: "CLK" }
    },
    { part: { ...component("vdd", "VDD1"), x: 700, y: 80 }, nets: { vdd: "VDD" } }
  ]);
}

describe("clocked converter netlists", () => {
  it.each(["rising", "falling"] as const)("builds %s-edge ADC and DAC masters with the shared sampler", edge => {
    const design = buildStructuralNetlist(clockedLoop(edge));
    expect(design.diagnostics.filter(item => item.severity === "error")).toEqual([]);
    const adc = design.instances.find(instance => instance.componentId === "ADC1")!;
    const dac = design.instances.find(instance => instance.componentId === "DAC1")!;
    expect(adc.master).toBe(`gmking_adc_8_clocked_${edge}_ideal0`);
    expect(dac.master).toBe(`gmking_dac_8_clocked_${edge}_ideal0`);
    expect(adc.nodes).toEqual(["VIN", "D_7", "D_6", "D_5", "D_4", "D_3", "D_2", "D_1", "D_0", "CLK", "VDD", "0"]);
    expect(dac.nodes).toEqual(["D_7", "D_6", "D_5", "D_4", "D_3", "D_2", "D_1", "D_0", "VOUT", "CLK", "VDD", "0"]);
    expect(adc.params).toEqual({ refl: "0", refh: "0", refh_vdd: "1", td: "0", trise: "0", tfall: "0" });
    expect(dac.params).toEqual({ refl: "0", refh: "0", refh_vdd: "1", td: "0", trise: "0", tfall: "0" });
    for (const format of ["spice", "spectre"] as const) {
      const text = printNetlist(design, format);
      expect(text).toContain(`gmking_adc_8_clocked_${edge}_ideal0`);
      expect(text).toContain(`gmking_dac_8_clocked_${edge}_ideal0`);
      expect(text).toContain("T_pw");
      expect(text).toContain("T_value");
      expect(text).toContain("B_sample");
      expect(text).toContain("T_adc_update");
      expect(text).toContain("B_adc_update");
      expect(text).toContain("B_lat7");
      expect(text).toContain("n_bit_7");
    }
  });

  it("delays the clocked ADC code after the DAC sampler aperture for same-clock ordering", () => {
    const design = buildStructuralNetlist(clockedLoop("rising"));
    const spice = printNetlist(design, "spice");
    expect(spice).toContain("T_pw n_clkact 0 n_clkact_d 0 Z0=50 TD={15p}");
    expect(spice).toContain("T_adc_update n_clkact 0 n_adc_update 0 Z0=50 TD={30p}");
    expect(spice).toContain("B_adc_update_buf n_adc_update_buf 0 v=v(n_adc_update)");
    expect(spice).toContain("T_adc_update_d n_adc_update_buf 0 n_adc_update_d 0 Z0=50 TD={15p}");
    expect(spice).toContain("B_adc_update");
    expect(spice).toContain("B_lat7");
    expect(spice).toContain("B_adc_update n_adc_update_pulse 0 v=(v(n_adc_update)>((v(vdd)+v(vss))/2))?((v(n_adc_update_d)<((v(vdd)+v(vss))/2))?v(vdd):v(vss)):v(vss)");
    expect(spice).toContain("B_tgt_b7 b7_n_tgt 0 v=(v(n_bit_7)>((v(vdd)+v(vss))/2))?v(vdd):v(vss)");
    expect(spice).toContain("E_out_b7 d7 0 b7_n_tgt 0 1");
    expect(spice).toContain("B_sample 0 n_state i=(v(n_samp)>((v(vdd)+v(vss))/2))?((v(n_value_d)-v(n_state))*2000):0");
    expect(spice).toContain("R_state n_state 0 1T");
    expect(spice).toContain("T_value n_value 0 n_value_d 0 Z0=50 TD={11p}");
    expect(spice).toContain("B_tgt n_tgt 0 v=v(n_state)");
    expect(spice).toContain("B_out out 0 v=v(n_tgt)");
    expect(spice).toContain("B_span n_span 0 v=v(n_refh)-v(n_refl)");
    expect(spice).toContain("B_u n_u 0 v=((v(n_span)>1e-12)?max(0,min(1,(v(n_state)-v(n_refl))/max(v(n_span),1e-12))):0)");
  });

  it("keeps the clocked input selector on both edge polarities", () => {
    for (const edge of ["rising", "falling"] as const) {
      const text = printNetlist(buildStructuralNetlist(clockedLoop(edge)), "spice");
      expect(text).toMatch(edge === "rising"
        ? /B_clkact n_clkact 0 v=v\(clk\)/
        : /B_clkact n_clkact 0 v=\(v\(vdd\)\+v\(vss\)-v\(clk\)\)|B_clkact n_clkact 0 v=\(v\(vdd\)-v\(clk\)\)/);
    }
  });

  it("keeps clocked converter sampler and ADC code pulses idle at vss", () => {
    const design = buildStructuralNetlist(clockedLoop("falling"));
    for (const format of ["spice", "spectre"] as const) {
      const text = printNetlist(design, format);
      expect(text).toContain("?v(vdd):v(vss)):v(vss)");
      expect(text).toContain("B_adc_update");
      expect(text).toContain("v(n_adc_update)>((v(vdd)+v(vss))/2)");
      expect(text).toContain("v(n_adc_update_d)<((v(vdd)+v(vss))/2)");
      expect(text).toContain("v(n_samp)>((v(vdd)+v(vss))/2)");
      expect(text).not.toContain("?v(vdd):0):0");
    }
  });

  it("applies converter output timing after clocked sampling", () => {
    const document = clockedLoop("rising");
    for (const id of ["ADC1", "DAC1"]) {
      Object.assign(document.components.find(component => component.id === id)!.values, {
        td: "10n", trise: "2n", tfall: "4n"
      });
    }
    const design = buildStructuralNetlist(document);
    expect(design.instances.find(instance => instance.componentId === "ADC1")?.master)
      .toBe("gmking_adc_8_clocked_rising_stretch_low_delay");
    expect(design.instances.find(instance => instance.componentId === "DAC1")?.master)
      .toBe("gmking_dac_8_clocked_rising_stretch_low_delay");
    for (const format of ["spice", "spectre"] as const) {
      const text = printNetlist(design, format);
      expect(text).toContain("B_tgt_b7");
      expect(text).toContain("E_out_b7");
      expect(text).toContain("B_slew");
      expect(text).toContain("T_adc_update");
      expect(text).toContain("B_adc_update");
    }
  });
});
