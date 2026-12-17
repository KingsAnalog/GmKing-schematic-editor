// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createSchematicDocument } from "../../../src/schematic/document/documentModel";
import { renderSchematicDocumentSvg } from "../../../src/schematic/documentSvgRenderer";
import { parseSchematicDocumentFile, serializeSchematicDocumentFile } from "../../../src/schematic/schematicDocumentFile";
import { wireCrossingPaths, wireHopPaths } from "../../../src/schematic/wire/wireCrossings";
import { mountReadonlySchematicViewer } from "../../../src/schematic/viewer";
import { component } from "../support/testHelpers";
import { junctionDisplayRadii } from "../../../src/schematic/lineDisplay";
import type { Wire } from "../../../src/schematic/types";

const horizontal: Wire = { id: "horizontal", points: [{ x: 0, y: 50 }, { x: 100, y: 50 }], routeMode: "orthogonal" };
const vertical: Wire = { id: "vertical", points: [{ x: 50, y: 0 }, { x: 50, y: 100 }], routeMode: "orthogonal" };

describe("schematic display", () => {
  it("adds a hop to the top wire and a gap beneath it without modifying either wire", () => {
    const wires = [vertical, horizontal];
    const before = structuredClone(wires);
    const paths = wireHopPaths(wires, []);
    expect(paths.get("horizontal")).toContain("C 45 47.239 47.239 45 50 45");
    expect(paths.get("vertical")).toBe("M 50 0 L 50 42 M 50 58 L 50 100");
    expect(wireHopPaths([...wires].reverse(), []).get("vertical")).toContain("C ");
    expect(wireHopPaths(wires, [{ x: 50, y: 50 }]).size).toBe(0);
    expect(wireHopPaths([vertical], []).size).toBe(0);
    expect(wires).toEqual(before);
  });

  it("handles oblique crossings and preserves the ends of short wires", () => {
    const diagonal: Wire = { ...vertical, points: [{ x: 10, y: 10 }, { x: 90, y: 90 }], routeMode: "freeAngle" };
    const paths = wireHopPaths([horizontal, diagonal], []);
    expect(paths.get("vertical")).toContain("C ");
    expect(paths.get("horizontal")).toMatch(/L 42 50 M 58 50/);
    expect(wireHopPaths([horizontal, { ...diagonal, points: [{ x: 50, y: 50 }, { x: 90, y: 90 }] }], []).size).toBe(0);
    expect(wireHopPaths([{ ...vertical, points: [{ x: 50, y: 48 }, { x: 50, y: 52 }] }, horizontal], []).size).toBe(0);
  });

  it("gaps the flatter wire in plain mode, with clearance for adjustable stroke widths", () => {
    const thick = { ...vertical, appearance: { variant: "signal", strokeWidth: 8 } } as const;
    const crossing = { x: 50, y: 50 };
    for (const wires of [[horizontal, thick], [thick, horizontal]]) {
      expect(wireCrossingPaths(wires, [], "plain").get("horizontal")).toBe("M 0 50 L 43 50 M 57 50 L 100 50");
      expect(wireCrossingPaths(wires, [], "plain").has("vertical")).toBe(false);
      expect(wireCrossingPaths(wires, [crossing], "plain").size).toBe(0);
    }
    const endAtCrossing = { ...thick, points: [thick.points[0], crossing] };
    expect(wireCrossingPaths([horizontal, endAtCrossing], [], "plain").size).toBe(0);
  });

  it("round-trips line ends, junction size, custom width and reference styling into the SVG", () => {
    const mos = component("nmos", "M1", 150, 150, 90);
    const point = { x: 50, y: 50 };
    const connected: Wire = { ...vertical, points: [vertical.points[0], point], appearance: { variant: "signal", strokeWidth: 8 } };
    const document = createSchematicDocument({
      wires: [horizontal, connected],
      components: [{ ...mos, values: { ...mos.values, refFontSize: "22", refOffsetX: "30", refOffsetY: "-40" } }],
      display: { lineEnds: "square", junctionSize: "small" }
    });
    const restored = parseSchematicDocumentFile(serializeSchematicDocumentFile(document));
    const rendered = renderSchematicDocumentSvg(restored, { namespace: "styles" });
    expect(restored.display).toEqual(document.display);
    expect(rendered.svg).toMatch(/data-wire-id="vertical"[^<]*><polyline[^>]+stroke-width="8" stroke-linecap="square" stroke-linejoin="miter"/);
    expect(rendered.svg).toContain('data-junction="50,50"');
    expect(rendered.svg).toMatch(/data-junction="50,50"[^>]+r="6.007"/);
    expect(rendered.svg).toMatch(/data-selector="refLabel" transform="translate\(-40 -30\) rotate\(-90 /);
    expect(rendered.svg).toMatch(/data-selector="refLabelHead"[^>]+font-size="22"/);
    const sizes = [junctionDisplayRadii([point], restored.wires, "small")[0],
      junctionDisplayRadii([point], restored.wires)[0], junctionDisplayRadii([point], restored.wires, "large")[0]];
    expect(sizes[0]).toBeLessThan(sizes[1]);
    expect(sizes[1]).toBeLessThan(sizes[2]);
  });

  it("round-trips display settings and font overrides and leaves connectivity unchanged", () => {
    const document = createSchematicDocument({
      wires: [horizontal, vertical],
      display: { wireCrossings: "hop", textFont: "serif" },
      netLabels: [{ id: "label", name: "输出", attachment: { wireId: "horizontal", point: { x: 0, y: 50 } }, fontFamily: "mono" }],
      notes: [
        { id: "note", x: 10, y: 120, width: 100, height: 44, anchor: "upperLeft", text: "注释" },
        { id: "overridden", x: 10, y: 180, width: 100, height: 44, anchor: "upperLeft", text: "Text", fontFamily: "sans" }
      ]
    });
    const serialized = serializeSchematicDocumentFile(document);
    const restored = parseSchematicDocumentFile(serialized);
    expect(restored.display).toEqual(document.display);
    expect(restored.netLabels[0].fontFamily).toBe("mono");
    expect(restored.notes[1].fontFamily).toBe("sans");
    const options = { namespace: "test", presentationMode: false };
    const hop = renderSchematicDocumentSvg(restored, options);
    const plain = renderSchematicDocumentSvg({ ...restored, display: { wireCrossings: "plain", textFont: "serif" } }, options);
    expect(hop.topology.netResolution.wireNetNames).toEqual(plain.topology.netResolution.wireNetNames);
    expect(hop.topology.connectivity.groups).toEqual(plain.topology.connectivity.groups);
    expect(hop.topology.netResolution.wireNetNames.get("horizontal")).not.toBe(hop.topology.netResolution.wireNetNames.get("vertical"));
    expect(hop.topology.junctions).toHaveLength(0);
    expect(hop.svg).toMatch(/<g data-wire-id="vertical"><path d="[^"]*C /);
    expect(plain.svg).toContain('<g data-wire-id="vertical"><polyline');
    expect(plain.svg).toMatch(/<g data-wire-id="horizontal"><path d="M 0 50 L 46 50 M 54 50 L 100 50"/);
    expect(hop.svg).toMatch(/data-net-label-id="label"[^>]+font-family="Consolas/);
    expect(hop.svg).toMatch(/font-family="Georgia[^>]+>[\s\S]*?注释/);
    const container = window.document.createElement("div");
    const viewer = mountReadonlySchematicViewer(container, restored, { resizeObserver: null });
    expect(container.querySelector('[data-wire-id="vertical"] path')?.getAttribute("d")).toContain("C ");
    expect(container.querySelector('[data-note-id="note"] text')?.getAttribute("font-family")).toMatch(/^Georgia/);
    expect(container.querySelector('[data-note-id="overridden"] text')?.getAttribute("font-family")).toMatch(/^"Inter"/);
    viewer.update({ ...restored, layerObjectStates: { horizontal: { visible: false } } });
    expect(container.querySelector('[data-wire-id="vertical"] path')).toBeNull();
    viewer.destroy();
    expect(serializeSchematicDocumentFile(restored)).toBe(serialized);
    expect(() => parseSchematicDocumentFile(serialized.replace('"hop"', '"invalid"'))).toThrow(/wireCrossings/);
    expect(() => parseSchematicDocumentFile(serialized.replace('"mono"', '"invalid"'))).toThrow(/fontFamily/);
  });
});
