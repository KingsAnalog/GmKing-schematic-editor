import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { COMPONENT_CATALOG, resolveComponentDef } from "../../../src/schematic/catalog";
import { supportsComponentScale } from "../../../src/schematic/componentScaleModel";
import { resolveComponentVisualModel } from "../../../src/schematic/componentVisualModel";
import { buildConnectivity, componentPinPoint } from "../../../src/schematic/connectivity";
import { createSchematicDocument } from "../../../src/schematic/document/documentModel";
import { buildStructuralNetlist } from "../../../src/schematic/netlist/build";
import { printSpectre, printSpice } from "../../../src/schematic/netlist/print";
import { buildPlacementPreviewFragment } from "../../../src/schematic/placementModel";
import { executeSchematicPropertyBatchCommand } from "../../../src/schematic/propertyBatchCommands";
import { serializeSchematicDocumentFile, parseSchematicDocumentFile } from "../../../src/schematic/schematicDocumentCodec";
import { setShortPins, supportsShortPins } from "../../../src/schematic/shortPinModel";
import { GRID_SIZE, type ComponentInstance, type ComponentType } from "../../../src/schematic/types";

function device(type: ComponentType, id = type as string, x = 100, y = 100): ComponentInstance {
  const definition = COMPONENT_CATALOG[type];
  return { type, id, ref: id, x, y, rotation: 0, mirrored: false,
    variantId: definition.defaultVariantId, values: { ...definition.defaultValues } };
}

const types = Object.keys(COMPONENT_CATALOG) as ComponentType[];

function toggle(document: ReturnType<typeof createSchematicDocument>, selectedIds: string[], enabled: boolean) {
  return executeSchematicPropertyBatchCommand(document, { selectedIds, selectedNoteIds: [] },
    { kind: "component-short-pin", enabled });
}

describe("short pins", () => {
  it.each(types.filter(type => supportsShortPins(type) && type !== "sheetBlock"))("shortens %s on the existing grid", type => {
    const instance = device(type);
    const standard = resolveComponentVisualModel(instance);
    expect(setShortPins(instance, true).kind).toBe("changed");
    const compact = resolveComponentVisualModel(instance);
    expect(compact.def.pins.map(pin => pin.id)).toEqual(standard.def.pins.map(pin => pin.id));
    expect(compact.def.pins.map(pin => [pin.x, pin.y])).not.toEqual(standard.def.pins.map(pin => [pin.x, pin.y]));
    expect([compact.path, compact.accentPath, compact.pinMarksPath]).not.toEqual([standard.path, standard.accentPath, standard.pinMarksPath]);
    expect(compact.markerPath).toBe(standard.markerPath);
    compact.def.pins.forEach(pin => {
      expect(pin.x % GRID_SIZE === 0 && pin.y % GRID_SIZE === 0).toBe(true);
    });
    expect(setShortPins(instance, false).kind).toBe("changed");
    expect(resolveComponentVisualModel(instance)).toEqual(standard);
  });

  it("retains MOS gate geometry and places capacitor and resistor terminals near their bodies", () => {
    const mos = device("nmos"), resistor = device("resistor"), capacitor = device("capacitor");
    for (const component of [mos, resistor, capacitor]) setShortPins(component, true);
    expect(componentPinPoint(mos, "g")).toEqual({ x: 60, y: 100 });
    expect(componentPinPoint(mos, "d")).toEqual({ x: 100, y: 80 });
    expect(componentPinPoint(resistor, "p")).toEqual({ x: 80, y: 100 });
    expect(componentPinPoint(capacitor, "p")).toEqual({ x: 90, y: 100 });
    resistor.rotation = 90;
    resistor.mirrored = true;
    resistor.scale = 2;
    expect(componentPinPoint(resistor, "p")).toEqual({ x: 100, y: 140 });
  });

  it("keeps the base terminal outside the optional BJT enclosure", () => {
    const transistor = device("npn");
    transistor.values.transistorCircle = "true";
    const base = componentPinPoint(transistor, "b");
    setShortPins(transistor, true);
    expect(componentPinPoint(transistor, "b")).toEqual(base);
    expect(componentPinPoint(transistor, "c").y).toBeGreaterThan(60);
  });

  it("moves hierarchical block pins to the frame without changing the port IDs", () => {
    const block = device("sheetBlock");
    block.values = { "sheet:ports": JSON.stringify([
      { id: "in", name: "IN", type: "input", direction: "left", order: 0, slot: 0 },
      { id: "out", name: "OUT", type: "output", direction: "right", order: 1, slot: 0 },
      { id: "vdd", name: "VDD", type: "supply", direction: "top", order: 2, slot: 0 }
    ]) };
    setShortPins(block, true);
    expect(resolveComponentDef(block).pins.map(({ id, x, y }) => [id, x, y]))
      .toEqual([["in", -130, 0], ["out", 130, 0], ["vdd", 0, -70]]);
  });

  it.each([false, true])("keeps a direct pin contact when one or both components change (%s)", both => {
    const first = device("resistor", "R1");
    const second = device("capacitor", "C1", 180, 100);
    const document = createSchematicDocument({ components: [first, second] });
    const selected = both ? [first.id, second.id] : [first.id];
    const outcome = toggle(document, selected, true);
    expect(outcome.changed, outcome.status).toBe(true);
    expect(document.wires.length).toBeGreaterThan(0);
    const connectivity = buildConnectivity(document);
    expect(connectivity.rootOf("p:R1:n")).toBe(connectivity.rootOf("p:C1:p"));
    const restored = parseSchematicDocumentFile(serializeSchematicDocumentFile(document));
    expect(componentPinPoint(restored.components[0], "n")).toEqual({ x: 120, y: 100 });
    expect(toggle(restored, selected, false).changed).toBe(true);
    const reextended = buildConnectivity(restored);
    expect(reextended.rootOf("p:R1:n")).toBe(reextended.rootOf("p:C1:p"));
  });

  it("keeps the on-grid leads for variable, tapped, clocked and multichannel variants", () => {
    const cases: Array<[ComponentType, ComponentInstance["variantId"], Record<string, string>]> = [
      ["resistor", "variable", {}], ["capacitor", "variable", {}], ["inductor", "coil", { inductorTap: "top" }],
      ["inductor", "planar", { inductorTap: "top", inductorLayout: "single" }],
      ["dff", undefined, { "pinVisible:qbar": "true" }], ["adc", "quantizer", { clock: "falling" }],
      ["inverter", "variable", { "pinVisible:vdd": "true", "pinVisible:gnd": "true" }],
      ["slicer", undefined, { clock: "falling" }], ["diffComparator", undefined, { clock: "rising" }],
      ["pmos", undefined, { transistorCircle: "true" }]
    ];
    for (const [type, variant, values] of cases) {
      const instance = device(type);
      instance.variantId = variant ?? instance.variantId;
      Object.assign(instance.values, values);
      const standard = resolveComponentDef(instance);
      setShortPins(instance, true);
      const compact = resolveComponentVisualModel(instance);
      expect(compact.def.pins.map(pin => pin.id), type).toEqual(standard.pins.map(pin => pin.id));
      expect(compact.def.pins.some((pin, index) => pin.x !== standard.pins[index].x || pin.y !== standard.pins[index].y), type).toBe(true);
      expect(compact.def.pins.every(pin => pin.x % GRID_SIZE === 0 && pin.y % GRID_SIZE === 0), type).toBe(true);
    }
  });

  it("renders every catalog variant at supported sizes and keeps its terminal IDs", () => {
    for (const type of types.filter(supportsShortPins)) {
      const variants = COMPONENT_CATALOG[type].variants?.map(variant => variant.id) ?? [undefined];
      for (const variant of variants) {
        const instance = device(type);
        instance.variantId = variant;
        for (const scale of [0.5, 1, 2] as const) {
          if (!supportsComponentScale(type, scale)) continue;
          instance.scale = scale;
          instance.rotation = 270;
          instance.mirrored = true;
          const standard = resolveComponentDef(instance);
          setShortPins(instance, true);
          const compact = resolveComponentVisualModel(instance);
          expect(compact.def.pins.map(pin => pin.id), `${type} / ${variant} / ${scale}`).toEqual(standard.pins.map(pin => pin.id));
          expect(Number.isFinite(compact.frameBox.width) && Number.isFinite(compact.frameBox.height)).toBe(true);
          setShortPins(instance, false);
        }
      }
    }
  });

  it("keeps SPICE and Spectre text identical through a wired RC edit and round trip", () => {
    const document = parseSchematicDocumentFile(readFileSync(new URL("../../../../../examples/symbolic-analysis/rc-low-pass.sch.json", import.meta.url), "utf8"));
    const print = () => {
      const design = buildStructuralNetlist(document);
      return [printSpice(design), printSpectre(design)];
    };
    const baseline = print();
    const selected = document.components.map(component => component.id);
    const outcome = toggle(document, selected, true);
    expect(outcome.changed, outcome.status).toBe(true);
    expect(print()).toEqual(baseline);
    expect(() => parseSchematicDocumentFile(serializeSchematicDocumentFile(document))).not.toThrow();
    expect(toggle(document, selected, false).changed).toBe(true);
    expect(print()).toEqual(baseline);
  });

  it("rejects a terminal landing on a separate wire and rolls back the whole edit", () => {
    const resistor = device("resistor", "R1");
    const document = createSchematicDocument({ components: [resistor], wires: [
      { id: "separate", routeMode: "orthogonal", points: [{ x: 120, y: 70 }, { x: 120, y: 100 }] }
    ] });
    const before = serializeSchematicDocumentFile(document);
    const result = toggle(document, [resistor.id], true);
    expect(result.kind === "rejected" && result.rejectionReason, result.status).toBe("topology-conflict");
    expect(serializeSchematicDocumentFile(document)).toBe(before);
  });

  it("keeps template wires connected with short placement properties", () => {
    const fragment = buildPlacementPreviewFragment("inverter_mos", { x: 300, y: 300 }, { rotation: 0, mirrored: false });
    const compact = buildPlacementPreviewFragment("inverter_mos", { x: 300, y: 300 }, {
      rotation: 0, mirrored: false,
      properties: { type: "inverter_mos", components: fragment.components.map(component => ({ ...component,
        values: { ...component.values, shortPin: "true" }
      })) }
    });
    expect(compact.components.every(component => component.values.shortPin === "true")).toBe(true);
    const net = (document: typeof fragment) => {
      const connectivity = buildConnectivity(document);
      return connectivity.pins.map(pin => connectivity.pins.filter(other =>
        connectivity.rootOf(pin.nodeKey) === connectivity.rootOf(other.nodeKey)).map(other => other.nodeKey));
    };
    expect(net(compact)).toEqual(net(fragment));
  });
});
