import { describe, expect, it } from "vitest";
import {
  getComponentDef,
  resolveComponentDef
} from "../../../src/schematic/catalog";
import { componentPinPoint } from "../../../src/schematic/connectivity";
import {
  CONVERTER_BITS_VALUE_KEY,
  CONVERTER_REF_HIGH_VALUE_KEY,
  CONVERTER_REF_LOW_VALUE_KEY,
  converterBitCount,
  converterBitsResolution,
  converterBitsValue,
  converterBusName,
  MAX_CONVERTER_BITS
} from "../../../src/schematic/converterModel";
import {
  contentFromDocument,
  createSchematicDocument
} from "../../../src/schematic/document/documentModel";
import { componentValueIssue } from "../../../src/schematic/componentValueSchema";
import {
  netMembersForPin,
  resolveSchematicNets
} from "../../../src/schematic/netResolution";
import { buildStructuralNetlist } from "../../../src/schematic/netlist/build";
import { printNetlist } from "../../../src/schematic/netlist/print";
import { buildProjectNetlist } from "../../../src/schematic/netlist/project";
import { buildSchematicPropertyPanelInput } from "../../../src/schematic/propertyPanelProjection";
import {
  blockFields,
  refreshProjectSymbols,
  singleSheetProject
} from "../../../src/schematic/schematicProject";
import { makeComponentCell } from "../../../src/schematic/renderer";
import {
  parseSchematicDocumentFile,
  serializeSchematicDocumentFile
} from "../../../src/schematic/schematicDocumentFile";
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

function converterLoopDocument(bits: number, busLabel: string, clock?: "rising" | "falling") {
  const adc = { ...component("adc", "ADC1", {
    [CONVERTER_BITS_VALUE_KEY]: String(bits),
    ...(clock ? { clock } : {})
  }), x: 200, y: 180 };
  const dac = { ...component("dac", "DAC1", {
    [CONVERTER_BITS_VALUE_KEY]: String(bits),
    ...(clock ? { clock } : {})
  }), x: 520, y: 180 };
  const vdd = { ...component("vdd", "VDD1"), x: 700, y: 80 };
  return connectedDocument([
    { part: adc, nets: { in: "VIN", out: busLabel, ...(clock ? { clk: "CLK" } : {}) } },
    { part: dac, nets: { in: busLabel, out: "VOUT", ...(clock ? { clk: "CLK" } : {}) } },
    { part: vdd, nets: { vdd: "VDD" } }
  ]);
}

function directlyConnectedConverters(adcBits: number, dacBits: number) {
  const adc = { ...component("adc", "ADC1", { [CONVERTER_BITS_VALUE_KEY]: String(adcBits) }), x: 200, y: 180 };
  const dac = { ...component("dac", "DAC1", { [CONVERTER_BITS_VALUE_KEY]: String(dacBits) }), x: 520, y: 180 };
  const adcPin = componentPinPoint(adc, "out");
  const dacPin = componentPinPoint(dac, "in");
  const wire = {
    id: "bus-wire",
    points: [adcPin, dacPin],
    routeMode: "orthogonal" as const
  };
  const label = {
    id: "bus-label",
    name: "DATA<7:0>",
    attachment: { wireId: wire.id, point: { x: adcPin.x + 40, y: adcPin.y } }
  };
  return createSchematicDocument({ components: [adc, dac], wires: [wire], netLabels: [label] });
}

describe("converter bit width and bus ports", () => {
  it("uses 8 bits for new instances and missing bits", () => {
    const adc = component("adc", "ADC1");
    expect(getComponentDef("adc").defaultValues?.[CONVERTER_BITS_VALUE_KEY]).toBe("8");
    expect(getComponentDef("dac").defaultValues?.[CONVERTER_BITS_VALUE_KEY]).toBe("8");
    expect(converterBitsValue(adc)).toBe("8");
    expect(converterBitCount(adc)).toBe(8);
    const missing = { ...adc, values: {} };
    expect(converterBitsValue(missing)).toBe("8");
    expect(converterBitCount(missing)).toBe(8);
  });

  it("accepts 1..32-bit widths and rejects non-positive, fractional, and oversized values", () => {
    for (const bits of [1, 2, 8, 16, MAX_CONVERTER_BITS]) {
      expect(converterBitsResolution(String(bits))).toMatchObject({ bits, valid: true });
      expect(converterBusName(String(bits))).toBe(bits === 1 ? "D<0>" : `D<${bits - 1}:0>`);
    }
    for (const bits of ["0", "-1", "3.5", "abc", "k1", String(MAX_CONVERTER_BITS + 1)]) {
      expect(converterBitsResolution(bits).valid).toBe(false);
    }
    expect(converterBitCount(component("adc", "ADC1", { [CONVERTER_BITS_VALUE_KEY]: "abc" }))).toBeNull();
  });

  it("resolves the dynamic bus pin and label for both converter types and clocked variants", () => {
    for (const bits of [1, 2, 8, 16]) {
      const adc = resolveComponentDef(component("adc", "ADC1", { [CONVERTER_BITS_VALUE_KEY]: String(bits) }));
      const dac = resolveComponentDef(component("dac", "DAC1", { [CONVERTER_BITS_VALUE_KEY]: String(bits) }));
      const label = bits === 1 ? "D<0>" : `D<${bits - 1}:0>`;
      expect(adc.pins.map(pin => pin.id)).toEqual(["in", "out"]);
      expect(dac.pins.map(pin => pin.id)).toEqual(["in", "out"]);
      expect(adc.pins.find(pin => pin.id === "out")).toMatchObject({ label, busWidth: bits });
      expect(dac.pins.find(pin => pin.id === "in")).toMatchObject({ label, busWidth: bits });
      const clocked = resolveComponentDef(component("adc", "ADC2", {
        [CONVERTER_BITS_VALUE_KEY]: String(bits), clock: "rising"
      }));
      expect(clocked.pins.map(pin => pin.id)).toEqual(["in", "out", "clk"]);
      expect(clocked.pins.find(pin => pin.id === "out")).toMatchObject({ label, busWidth: bits });
    }
    const invalid = component("adc", "ADCBAD", { [CONVERTER_BITS_VALUE_KEY]: "abc" });
    expect(resolveComponentDef(invalid).pins.find(pin => pin.id === "out")?.label).toBe("D<?>");
    expect(componentValueIssue(invalid)).toBeNull();
  });

  it("shows the bit width in the Quantizer view", () => {
    const quantizer = { ...component("adc", "ADCQ", { [CONVERTER_BITS_VALUE_KEY]: "16", valueVisible: "false" }), variantId: "quantizer" };
    expect(makeComponentCell(quantizer).attr("label/text")).toBe("16b ADC");
    expect(makeComponentCell(component("adc", "ADC1")).attr("busPinLabel/text")).toBe("");
    expect(makeComponentCell(component("dac", "DAC1")).attr("busPinLabel/text")).toBe("");
  });

  it("expands converter bus ports in MSB-to-LSB order for 1, 2, 8, and 16 bits", () => {
    for (const bits of [1, 2, 8, 16]) {
      const label = bits === 1 ? "D<0>" : `D<${bits - 1}:0>`;
      const document = converterLoopDocument(bits, label);
      const design = buildStructuralNetlist(document);
      const adc = design.instances.find(instance => instance.componentId === "ADC1")!;
      const dac = design.instances.find(instance => instance.componentId === "DAC1")!;
      const expected = Array.from({ length: bits }, (_, index) => `D_${bits - 1 - index}`);
      expect(adc.master).toBe(`gmking_adc_${bits}_ideal0`);
      expect(dac.master).toBe(`gmking_dac_${bits}_ideal0`);
      expect(adc.nodes).toEqual(["VIN", ...expected, "VDD", "0"]);
      expect(dac.nodes).toEqual([...expected, "VOUT", "VDD", "0"]);
      expect(design.ports).toEqual(["VIN", ...expected, "VOUT", "VDD"]);
      const spice = printNetlist(design, "spice");
      const spectre = printNetlist(design, "spectre");
      expect(spice).toContain(`.subckt gmking_adc_${bits}_ideal0 in ${expected.map(name => name.replace("D_", "d")).join(" ")} vdd vss`);
      expect(spice).toContain(`.subckt gmking_dac_${bits}_ideal0 ${expected.map(name => name.replace("D_", "d")).join(" ")} out vdd vss`);
      expect(spectre).toContain(`subckt gmking_adc_${bits}_ideal0 (in ${expected.map(name => name.replace("D_", "d")).join(" ")} vdd vss)`);
      expect(spectre).toContain(`subckt gmking_dac_${bits}_ideal0 (${expected.map(name => name.replace("D_", "d")).join(" ")} out vdd vss)`);
    }
  });

  it("maps ascending and descending bus labels by position", () => {
    const descending = buildStructuralNetlist(converterLoopDocument(4, "DATA<3:0>"));
    const ascending = buildStructuralNetlist(converterLoopDocument(4, "DATA<0:3>"));
    expect(descending.instances.find(instance => instance.componentId === "ADC1")?.nodes)
      .toEqual(["VIN", "DATA_3", "DATA_2", "DATA_1", "DATA_0", "VDD", "0"]);
    expect(ascending.instances.find(instance => instance.componentId === "ADC1")?.nodes)
      .toEqual(["VIN", "DATA_0", "DATA_1", "DATA_2", "DATA_3", "VDD", "0"]);
    const ascendingDocument = converterLoopDocument(4, "DATA<0:3>");
    const resolution = resolveSchematicNets(ascendingDocument);
    expect(netMembersForPin(resolution, "ADC1", "out"))
      .toEqual(["DATA<0>", "DATA<1>", "DATA<2>", "DATA<3>"]);
  });

  it("connects a single DATA<3> tap wire to the bus member", () => {
    const document = converterLoopDocument(8, "DATA<7:0>");
    const extra = {
      id: "tap-wire", routeMode: "orthogonal" as const,
      points: [{ x: 100, y: 400 }, { x: 180, y: 400 }]
    };
    const tap = {
      id: "tap-label", name: "DATA<3>",
      attachment: { wireId: extra.id, point: { x: 140, y: 400 } }
    };
    const withTap = createSchematicDocument({
      components: document.components,
      wires: [...document.wires, extra],
      netLabels: [...document.netLabels, tap]
    });
    const resolution = resolveSchematicNets(withTap);
    const net = resolution.nets.get("DATA<3>");
    expect(net?.wireIds).toContain("tap-wire");
    expect(net?.wireIds.some(id => id.startsWith("ADC1-"))).toBe(true);
    expect(resolution.labelStates.get(tap.id)?.status).toBe("valid");
  });

  it("carries the converter bus through a child sheet and its parent block", () => {
    const adc = { ...component("adc", "ADC1"), x: 160, y: 180 };
    const port = {
      ...component("sheetPort", "D<7:0>", {
        "port:type": "output", "port:side": "right", "port:order": "0", "port:slot": "0"
      }),
      id: "busport", x: 360, y: 180
    };
    const childContent = contentFromDocument(createSchematicDocument({
      components: [adc, port],
      wires: [{
        id: "child-bus", routeMode: "orthogonal" as const,
        points: [componentPinPoint(adc, "out"), componentPinPoint(port, "terminal")]
      }]
    }));
    const child = { id: "converter_child", name: "converter_child", content: childContent };
    const block = {
      ...component("sheetBlock", "X1", blockFields(child)),
      x: 420, y: 240
    };
    const pin = componentPinPoint(block, "busport");
    const parentEnd = { x: pin.x + 160, y: pin.y };
    const project = singleSheetProject("converter-project", "Converter hierarchy", createSchematicDocument({
      components: [block],
      wires: [{
        id: "parent-bus", routeMode: "orthogonal" as const, points: [pin, parentEnd]
      }],
      netLabels: [{
        id: "parent-label", name: "DATA<7:0>",
        attachment: { wireId: "parent-bus", point: { x: pin.x + 80, y: pin.y } }
      }]
    }));
    project.sheets.push(child);
    refreshProjectSymbols(project);
    const design = buildProjectNetlist(project);
    expect(design.diagnostics.filter(item => item.severity === "error"
      && !(item.code === "FLOATING_PIN" && item.componentId === "ADC1" && item.pinId === "in"))).toEqual([]);
    const spice = printNetlist(design, "spice");
    expect(spice).toContain(".subckt converter_child D_7 D_6 D_5 D_4 D_3 D_2 D_1 D_0");
    expect(spice).toMatch(/XADC1 \S+ D_7 D_6 D_5 D_4 D_3 D_2 D_1 D_0 VDD 0 gmking_adc_8_ideal0/);
    expect(spice).toContain("X1 DATA_7 DATA_6 DATA_5 DATA_4 DATA_3 DATA_2 DATA_1 DATA_0 converter_child");
  });

  it("reports 8-bit to 4-bit direct connection and edited-width label mismatches", () => {
    const direct = directlyConnectedConverters(8, 4);
    const directDesign = buildStructuralNetlist(direct);
    expect(directDesign.diagnostics).toContainEqual(expect.objectContaining({
      code: "BUS_WIDTH_MISMATCH", componentId: "DAC1"
    }));
    const directAdc = directDesign.instances.find(instance => instance.componentId === "ADC1")!;
    const directDac = directDesign.instances.find(instance => instance.componentId === "DAC1")!;
    expect(directDac.nodes).toHaveLength(7);
    expect(directDac.nodes.slice(0, 4)).not.toContain("DATA_3");
    expect(directDac.nodes.slice(0, 4).some(node => node.startsWith("DATA_"))).toBe(false);
    expect(new Set(directDac.nodes.slice(0, 4).filter(node => directAdc.nodes.includes(node))).size).toBe(0);

    const sameLabel = converterLoopDocument(8, "DATA<7:0>");
    sameLabel.components.find(component => component.id === "DAC1")!.values[CONVERTER_BITS_VALUE_KEY] = "4";
    const sameLabelDesign = buildStructuralNetlist(sameLabel);
    expect(sameLabelDesign.diagnostics).toContainEqual(expect.objectContaining({
      code: "BUS_WIDTH_MISMATCH", componentId: "DAC1"
    }));
    const sameLabelAdc = sameLabelDesign.instances.find(instance => instance.componentId === "ADC1")!;
    const sameLabelDac = sameLabelDesign.instances.find(instance => instance.componentId === "DAC1")!;
    expect(sameLabelAdc.nodes).toEqual(["VIN", "DATA_7", "DATA_6", "DATA_5", "DATA_4",
      "DATA_3", "DATA_2", "DATA_1", "DATA_0", "VDD", "0"]);
    expect(sameLabelDac.nodes.slice(0, 4).some(node => node.startsWith("DATA_"))).toBe(false);
    expect(new Set(sameLabelDac.nodes.slice(0, 4).filter(node => sameLabelAdc.nodes.includes(node))).size).toBe(0);

    const explicit = connectedDocument([
      { part: { ...component("adc", "ADC1", { [CONVERTER_BITS_VALUE_KEY]: "8" }), x: 200, y: 180 },
        nets: { in: "VIN", out: "DATA<7:0>" } },
      { part: { ...component("dac", "DAC1", { [CONVERTER_BITS_VALUE_KEY]: "4" }), x: 520, y: 180 },
        nets: { in: "DATA<3:0>", out: "VOUT" } },
      { part: { ...component("vdd", "VDD1"), x: 700, y: 80 }, nets: { vdd: "VDD" } }
    ]);
    const explicitDesign = buildStructuralNetlist(explicit);
    expect(explicitDesign.diagnostics.filter(item => item.code === "BUS_WIDTH_MISMATCH")).toEqual([]);
    expect(explicitDesign.instances.find(instance => instance.componentId === "DAC1")?.nodes)
      .toEqual(["DATA_3", "DATA_2", "DATA_1", "DATA_0", "VOUT", "VDD", "0"]);
    for (const format of ["spice", "spectre"] as const) {
      const text = printNetlist(explicitDesign, format);
      expect(text).toContain("gmking_dac_4");
      expect(text).toContain("DATA_3 DATA_2 DATA_1 DATA_0 VOUT");
    }

    const edited = converterLoopDocument(8, "DATA<7:0>");
    const adc = edited.components.find(component => component.id === "ADC1")!;
    adc.values[CONVERTER_BITS_VALUE_KEY] = "4";
    const editedDesign = buildStructuralNetlist(edited);
    expect(edited.components.find(component => component.id === "ADC1")?.values[CONVERTER_BITS_VALUE_KEY]).toBe("4");
    expect(edited.wires.length).toBeGreaterThan(0);
    expect(edited.netLabels?.some(label => label.name === "DATA<7:0>")).toBe(true);
    expect(editedDesign.diagnostics).toContainEqual(expect.objectContaining({
      code: "BUS_WIDTH_MISMATCH", componentId: "ADC1"
    }));
    const editedAdc = editedDesign.instances.find(instance => instance.componentId === "ADC1")!;
    expect(editedAdc.nodes.slice(1, 5).some(node => node.startsWith("DATA_"))).toBe(false);
    expect(editedDesign.instances.find(instance => instance.componentId === "DAC1")?.nodes)
      .toEqual(["DATA_7", "DATA_6", "DATA_5", "DATA_4",
        "DATA_3", "DATA_2", "DATA_1", "DATA_0", "VOUT", "VDD", "0"]);
  });

  it("reports invalid bit widths and reference ranges explicitly", () => {
    const invalid = connectedDocument([{
      part: { ...component("adc", "ADC1", { [CONVERTER_BITS_VALUE_KEY]: "abc" }), x: 200, y: 180 },
      nets: { in: "VIN", out: "D<7:0>" }
    }]);
    const invalidDesign = buildStructuralNetlist(invalid);
    expect(invalidDesign.diagnostics).toContainEqual(expect.objectContaining({
      code: "CONVERTER_BITS", componentId: "ADC1", severity: "error"
    }));
    const badRange = connectedDocument([
      {
        part: {
          ...component("adc", "ADC1", {
            [CONVERTER_REF_LOW_VALUE_KEY]: "2",
            [CONVERTER_REF_HIGH_VALUE_KEY]: "1"
          }), x: 200, y: 180
        },
        nets: { in: "VIN", out: "D<7:0>" }
      },
      { part: { ...component("vdd", "VDD1"), x: 400, y: 80 }, nets: { vdd: "VDD" } }
    ]);
    const badRangeDesign = buildStructuralNetlist(badRange);
    expect(badRangeDesign.diagnostics).toContainEqual(expect.objectContaining({
      code: "CONVERTER_REFERENCE", componentId: "ADC1", severity: "error"
    }));
  });

  it("round-trips edited converter widths and references through the document codec", () => {
    const document = converterLoopDocument(8, "D<7:0>");
    const adc = document.components.find(component => component.id === "ADC1")!;
    adc.values[CONVERTER_BITS_VALUE_KEY] = "16";
    adc.values[CONVERTER_REF_LOW_VALUE_KEY] = "0.2";
    adc.values[CONVERTER_REF_HIGH_VALUE_KEY] = "2.8";
    const restored = parseSchematicDocumentFile(serializeSchematicDocumentFile(document));
    const restoredAdc = restored.components.find(component => component.id === "ADC1")!;
    expect(restoredAdc.values).toMatchObject({
      [CONVERTER_BITS_VALUE_KEY]: "16",
      [CONVERTER_REF_LOW_VALUE_KEY]: "0.2",
      [CONVERTER_REF_HIGH_VALUE_KEY]: "2.8"
    });
    expect(resolveComponentDef(restoredAdc).pins.find(pin => pin.id === "out"))
      .toMatchObject({ label: "D<15:0>", busWidth: 16 });
    expect(restored.wires.length).toBe(document.wires.length);
    expect(restored.netLabels?.map(label => label.name)).toEqual(document.netLabels?.map(label => label.name));
  });
});

describe("ADC and DAC behavioral netlists", () => {
  it("binds references and uses the same unsigned binary conversion model in SPICE and Spectre", () => {
    for (const format of ["spice", "spectre"] as const) {
      const design = buildStructuralNetlist(converterLoopDocument(8, "D<7:0>"));
      const text = printNetlist(design, format);
      expect(text).toContain("gmking_adc_8_ideal0");
      expect(text).toContain("gmking_dac_8_ideal0");
      expect(text).toContain("refl=0 refh=0 refh_vdd=1");
      expect(text).toContain("B_refl");
      expect(text).toContain("B_refh");
      expect(text).toContain("B_span");
      if (format === "spice") {
        expect(text).toContain("B_span n_span 0 v=v(n_refh)-v(n_refl)");
      }
      expect(text).toContain("B_u");
      expect(text).toContain("v(n_u)*255+0.5");
      expect(text).toContain("((v(n_span)>1e-12)?max(0,min(1,");
      expect(text).toContain("max(v(n_span),1e-12)");
      expect(text).toContain("B_out");
      expect(text).toContain("v(d7)");
      expect(text).toContain("v(d0)");
      expect(text).toContain("/255");
      expect(text).toContain("max(v(n_span),0)");
    }

    const customDocument = converterLoopDocument(8, "D<7:0>");
    for (const id of ["ADC1", "DAC1"]) {
      const converter = customDocument.components.find(component => component.id === id)!;
      converter.values[CONVERTER_REF_LOW_VALUE_KEY] = "0.2";
      converter.values[CONVERTER_REF_HIGH_VALUE_KEY] = "2.8";
    }
    const custom = buildStructuralNetlist(customDocument);
    expect(custom.instances.find(instance => instance.componentId === "ADC1")?.params)
      .toEqual({ refl: "0.2", refh: "2.8", refh_vdd: "0", td: "0", trise: "0", tfall: "0" });
    expect(custom.instances.find(instance => instance.componentId === "DAC1")?.params)
      .toEqual({ refl: "0.2", refh: "2.8", refh_vdd: "0", td: "0", trise: "0", tfall: "0" });
    expect(printNetlist(custom, "spice")).toContain("gmking_adc_8_ideal0 refl=0.2 refh=2.8 refh_vdd=0 td=0 trise=0 tfall=0");
    expect(printNetlist(custom, "spectre")).toContain("gmking_dac_8_ideal0 refl=0.2 refh=2.8 refh_vdd=0 td=0 trise=0 tfall=0");

    const namedDocument = converterLoopDocument(8, "D<7:0>");
    for (const id of ["ADC1", "DAC1"]) {
      const converter = namedDocument.components.find(component => component.id === id)!;
      converter.values[CONVERTER_REF_LOW_VALUE_KEY] = "REF_LOW";
      converter.values[CONVERTER_REF_HIGH_VALUE_KEY] = "REF_HIGH";
    }
    const named = buildStructuralNetlist(namedDocument);
    expect(named.instances.find(instance => instance.componentId === "ADC1")?.params)
      .toEqual({ refl: "REF_LOW", refh: "REF_HIGH", refh_vdd: "0", td: "0", trise: "0", tfall: "0" });
    expect(named.parameters).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "REF_LOW", value: "0" }),
      expect.objectContaining({ name: "REF_HIGH", value: "1" })
    ]));
  });
});

describe("converter timing fields and supply pins", () => {
  it("projects timing fields and supply pin settings for all clock modes", () => {
    for (const type of ["adc", "dac"] as const) {
      for (const clock of [undefined, "rising", "falling"] as const) {
        const part = component(type, "X1", clock ? { clock } : {});
        const document = createSchematicDocument({ components: [part] });
        const input = buildSchematicPropertyPanelInput({
          document,
          targets: { components: [part], wires: [], junctionPoints: [], netLabels: [], notes: [] },
          hasSelection: true
        });
        expect(input.component?.sourceFields?.map(field => field.key))
          .toEqual(["vrefLow", "vrefHigh", "td", "trise", "tfall"]);
        expect(input.component?.sourceFields?.slice(-3).map(field => field.unit)).toEqual(["s", "s", "s"]);
        expect(input.component?.pinSettings?.map(pin => pin.id))
          .toEqual(type === "adc" ? ["out", "vdd", "vss"] : ["in", "vdd", "vss"]);
        expect(input.component?.pinSettings?.filter(pin => pin.id === "vdd" || pin.id === "vss")
          .every(pin => pin.visible.state === "uniform" && !pin.visible.value)).toBe(true);
      }
      for (const clock of [undefined, "rising", "falling"] as const) {
        const part = component(type, "X1", {
          ...(clock ? { clock } : {}), td: "2n", trise: "1n", tfall: "3n"
        });
        expect(componentValueIssue(part)).toBeNull();
      }
    }
  });

  it("connects visible converter supplies and diagnoses floating ones", () => {
    const visible = { "pinVisible:vdd": "true", "pinVisible:vss": "true" };
    const document = connectedDocument([
      { part: { ...component("adc", "ADC1", visible), x: 200, y: 180 },
        nets: { in: "VIN", out: "D<7:0>", vdd: "VDD_A", vss: "VSS_A" } },
      { part: { ...component("dac", "DAC1", visible), x: 520, y: 180 },
        nets: { in: "D<7:0>", out: "VOUT", vdd: "VDD_B", vss: "VSS_B" } }
    ]);
    const design = buildStructuralNetlist(document);
    expect(design.diagnostics.filter(item => item.code === "FLOATING_PIN")).toEqual([]);
    expect(design.instances.find(instance => instance.componentId === "ADC1")?.nodes.slice(-2))
      .toEqual(["VDD_A", "VSS_A"]);
    expect(design.instances.find(instance => instance.componentId === "DAC1")?.nodes.slice(-2))
      .toEqual(["VDD_B", "VSS_B"]);

    const floating = connectedDocument([{
      part: { ...component("adc", "ADC2", visible), x: 200, y: 180 },
      nets: { in: "VIN2", out: "D<7:0>" }
    }]);
    const diagnostics = buildStructuralNetlist(floating).diagnostics;
    expect(diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "FLOATING_PIN", componentId: "ADC2", pinId: "vdd" }),
      expect.objectContaining({ code: "FLOATING_PIN", componentId: "ADC2", pinId: "vss" })
    ]));
  });

  it("applies per-bit ADC timing and analog DAC timing after conversion", () => {
    const document = converterLoopDocument(8, "D<7:0>");
    for (const id of ["ADC1", "DAC1"]) {
      Object.assign(document.components.find(component => component.id === id)!.values, {
        td: "10n", trise: "2n", tfall: "4n"
      });
    }
    const design = buildStructuralNetlist(document);
    const adc = design.instances.find(instance => instance.componentId === "ADC1")!;
    const dac = design.instances.find(instance => instance.componentId === "DAC1")!;
    expect(adc.master).toBe("gmking_adc_8_stretch_low_delay");
    expect(dac.master).toBe("gmking_dac_8_stretch_low_delay");
    expect(adc.params).toEqual({
      refl: "0", refh: "0", refh_vdd: "1", td: "1e-8", trise: "2e-9", tfall: "4e-9"
    });
    expect(dac.params).toEqual(adc.params);

    for (const format of ["spice", "spectre"] as const) {
      const text = printNetlist(design, format);
      expect(text).toContain("B_tgt_b7");
      expect(text).toContain("E_out_b7");
      expect(text).toContain("B_slew");
      expect(text).toContain("B_out");
    }
    expect(printNetlist(design, "spice")).toContain("E_out_b7 d7 0 b7_n_cap 0 1");
    expect(printNetlist(design, "spice")).toContain("T_rise n_tgt 0 n_tr 0");
    expect(printNetlist(design, "spice")).toContain("B_slew 0 n_cap i=");
    expect(printNetlist(design, "spice")).toContain("B_out out 0 v=v(n_cap)");
    expect(printNetlist(design, "spice")).toContain("R_slew n_cap n_tgt 1G");
    expect(printNetlist(design, "spectre")).toContain("R_slew (n_cap n_tgt) resistor r=1G");
  });
});
