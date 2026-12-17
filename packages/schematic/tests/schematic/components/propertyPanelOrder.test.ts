// @vitest-environment jsdom
import { expect, it } from "vitest";
import { syncDeviceModelFields, syncInstanceParameterFields } from "../../../src/schematic/componentNetlistFields";
import { createEmptySchematicDocument } from "../../../src/schematic/document/documentModel";
import { SchematicPropertyPanelController } from "../../../src/schematic/propertyPanelController";
import { buildSchematicPropertyPanelInput } from "../../../src/schematic/propertyPanelProjection";
import { renderSchematicEditorSidebarProjection } from "../../../src/schematic/schematicEditorUiProjection";
import { fixtureComponent } from "../support/fixtures";

it("orders basic, electrical and symbol rows through selection changes", () => {
  const root = document.createElement("div");
  root.innerHTML = renderSchematicEditorSidebarProjection();
  const panel = root.querySelector("[data-schematic-property-editor]")! as HTMLElement;
  panel.remove();
  const controller = new SchematicPropertyPanelController(panel);
  const doc = createEmptySchematicDocument();
  const rows = (group: string) => Array.from(panel.querySelectorAll<HTMLElement>(
    `[data-property-component-group="${group}"] .property-row`
  )).filter(row => !row.closest("[hidden]")).map(row => row.querySelector("span")?.textContent);
  const select = (type: Parameters<typeof fixtureComponent>[0], variantId?: string) => {
    const component = fixtureComponent(type, "X1", 0, 0);
    if (variantId) component.variantId = variantId;
    doc.components = [component];
    controller.sync(buildSchematicPropertyPanelInput({ document: doc, hasSelection: true,
      targets: { components: [component], wires: [], junctionPoints: [], netLabels: [], notes: [] } }));
    syncInstanceParameterFields(panel, component);
    syncDeviceModelFields(panel, component, doc.netlistProcess);
  };

  select("rectangle");
  expect(rows("dimensions")).toEqual(["Width (grid)", "Height (grid)", "Size"]);
  expect(rows("fill")).toEqual(["Fill", "Fill color", "Fill opacity"]);
  select("nmos");
  expect(rows("basic")).toEqual(["Cell", "Name", "Show label", "Reference font size", "Color", "Size"]);
  expect(rows("parameters")).toEqual(["Device model", "W", "L", "M", "NF"]);
  expect(rows("symbol")).toEqual(["Pins", "Arrow", "Thick gate", "Circle", "Short pin"]);
  select("diode");
  expect(rows("parameters")).toEqual(["Device model", "W", "L", "Area", "M"]);
  select("inductor", "planar");
  expect(rows("parameters")).toEqual(["Device model", "Inductance", "Center tap", "Couple"]);
  expect(rows("symbol")).toEqual(["View", "Layout", "Dot", "Short pin"]);
  select("voltageSource", "pulse");
  expect(rows("parameters")).toEqual([
    "Source type", "Frequency name 1", "Delay time", "Zero value", "One value", "Period of waveform",
    "Rise time", "Fall time", "Type of rising & falling edge", "Pulse width"
  ]);
  expect(rows("symbol")).toEqual(["Short pin"]);
  select("adc");
  expect(rows("parameters")).toEqual([
    "Mode", "Bits", "Reference low (V)", "Reference high (V)",
    "Propagation delay (s)", "Rise time (s)", "Fall time (s)", "Clock"
  ]);
  select("sheetBlock");
  expect(rows("parameters")).toEqual([]);
  expect(rows("symbol")).toEqual(["Short pin"]);
  expect(rows("fill")).toEqual(["Fill", "Fill color", "Fill opacity"]);
  select("polyline");
  expect(rows("basic")).toEqual(["Cell", "Color", "Line width", "Line style"]);
  expect(rows("dimensions")).toEqual(["Size"]);
  expect(rows("symbol")).toEqual(["Start arrow", "Start arrow size", "End arrow", "End arrow size"]);
  expect(rows("fill")).toEqual([]);
});
