import { describe, expect, it } from "vitest";
import { resolveComponentAnalysisModel } from "../../../src/schematic/analysis/componentAnalysisRegistry";
import { getComponentVariants, resolveComponentDef } from "../../../src/schematic/catalog";
import { componentPinPoint } from "../../../src/schematic/netlist";
import { rotatePoint } from "../../../src/schematic/geometry";
import { makeComponentCell } from "../../../src/schematic/renderer";
import { renderComponentSvg } from "../../../src/schematic/componentSvgRenderer";
import {
  bjtBaseSymbol,
  bjtMarkerSymbol,
  parseBjtSymbol
} from "../../../src/schematic/symbols/bjtSymbols";
import { symbolMarkerPath } from "../../../src/schematic/symbols/symbolRegistry";
import { circlePath, SYMBOL_STROKE_WIDTH } from "../../../src/schematic/symbols/symbolPrimitives";
import { transistorCirclePath } from "../../../src/schematic/symbols/transistorSymbols";
import { componentFrameBox } from "../../../src/schematic/view-geometry";
import { component } from "../support/testHelpers";

describe("schematic BJT and transistor-circle symbols", () => {
  it("defines NPN and PNP with MOS-aligned pins and Q references", () => {
    const npn = resolveComponentDef("npn");
    const pnp = resolveComponentDef("pnp");

    expect(npn).toMatchObject({ valuePrefix: "Q", size: { width: 100, height: 100 } });
    expect(pnp).toMatchObject({ valuePrefix: "Q", size: { width: 100, height: 100 } });
    expect(npn.valueKey).toBeUndefined();
    expect(pnp.valueKey).toBeUndefined();
    expect(npn.pins.map(({ id, role, x, y }) => ({ id, role, x, y }))).toEqual([
      { id: "c", role: "collector", x: 0, y: -40 },
      { id: "b", role: "base", x: -40, y: 0 },
      { id: "e", role: "emitter", x: 0, y: 40 }
    ]);
    expect(pnp.pins.map(({ id, role, x, y }) => ({ id, role, x, y }))).toEqual([
      { id: "e", role: "emitter", x: 0, y: -40 },
      { id: "b", role: "base", x: -40, y: 0 },
      { id: "c", role: "collector", x: 0, y: 40 }
    ]);
    expect(resolveComponentAnalysisModel({ type: "npn" })).toBe("bjt");
    expect(resolveComponentAnalysisModel({ type: "pnp" })).toBe("bjt");
  });

  it("uses an 18a by 2a base and the shared 6a by 7a solid arrow", () => {
    const a = SYMBOL_STROKE_WIDTH;
    const npn = resolveComponentDef("npn");
    const pnp = resolveComponentDef("pnp");
    const basePath = bjtBaseSymbol(npn.size.width, npn.size.height, a);
    const npnView = parseBjtSymbol(npn.symbol)!;
    const pnpView = parseBjtSymbol(pnp.symbol)!;
    const npnMarker = bjtMarkerSymbol(npn.size.width, npn.size.height, npnView, a);
    const pnpMarker = bjtMarkerSymbol(pnp.size.width, pnp.size.height, pnpView, a);

    const [baseStartX, baseStartY, baseEndX, baseEndY] = basePath.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
    expect(baseStartX).toBe(baseEndX);
    expect(baseEndY - baseStartY).toBe(18 * a);
    expect(makeComponentCell(component("npn", "Q1", 100, 120)).attr("symbolAccent/strokeWidth")).toBe(2 * a);
    expect(symbolMarkerPath(npn.symbol, npn.size.width, npn.size.height)).toBe(npnMarker);
    expect(symbolMarkerPath(pnp.symbol, pnp.size.width, pnp.size.height)).toBe(pnpMarker);
    expect(triangleDimensions(npnMarker).base).toBeCloseTo(6 * a);
    expect(triangleDimensions(npnMarker).height).toBeCloseTo(7 * a);
    expect(triangleDimensions(pnpMarker).base).toBeCloseTo(6 * a);
    expect(triangleDimensions(pnpMarker).height).toBeCloseTo(7 * a);
    expect(triangleTip(npnMarker).x).toBeGreaterThan(triangleBaseCenter(npnMarker).x);
    expect(triangleTip(pnpMarker).x).toBeLessThan(triangleBaseCenter(pnpMarker).x);
  });

  it.each(["npn", "pnp"] as const)("adds clearance around %s while keeping its body and pins fixed", type => {
    const a = SYMBOL_STROKE_WIDTH;
    const instance = component(type, "Q1", 0, 0);
    const normal = resolveComponentDef(instance);
    const before = makeComponentCell(instance);
    const circle = circlePath(37, 50, 27);
    instance.values.transistorCircle = "true";
    const circled = resolveComponentDef(instance);
    const after = makeComponentCell(instance);

    expect(circled.symbol).toBe(type + "-circle");
    expect(circled.pins).toEqual(normal.pins);
    expect(transistorCirclePath(100, 100, a)).toBe(circle);
    expect(after.attr("symbolBody/d")).toBe(before.attr("symbolBody/d") + " " + circle);
    expect(after.attr("symbolAccent/d")).toBe(before.attr("symbolAccent/d"));
    expect(after.attr("symbolMarker/d")).toBe(before.attr("symbolMarker/d"));
    expect(componentFrameBox(circled)).toEqual({ x: 10, y: 10, width: 60, height: 80 });
    expect(renderComponentSvg(instance)).toContain(circle);
  });

  it.each(["nmos", "pmos"] as const)("encloses the full-size %s without moving its pins", type => {
    const circle = circlePath(33, 50, 23);
    for (const variant of getComponentVariants(type)) {
      for (const rotation of [0, 90, 180, 270]) {
        for (const mirrored of [false, true]) {
          const instance = { ...component(type, "M1", 200, 200, rotation), variantId: variant.id, mirrored };
          const def = resolveComponentDef(instance);
          const before = makeComponentCell(instance);
          const pins = def.pins.map(({ id }) => componentPinPoint(instance, id));
          instance.values.transistorCircle = "true";
          const circledDef = resolveComponentDef(instance);
          const after = makeComponentCell(instance);
          expect(circledDef.pins).toEqual(def.pins);
          expect(circledDef.pins.map(({ id }) => componentPinPoint(instance, id))).toEqual(pins);
          expect(after.attr("symbolBody/d")).toBe(`${before.attr("symbolBody/d")} ${circle}`);
          expect(after.attr("symbolAccent/d")).toBe(before.attr("symbolAccent/d"));
          expect(after.attr("symbolMarker/d")).toBe(before.attr("symbolMarker/d"));
          expect(componentFrameBox(circledDef)).toEqual({ x: 10, y: 10, width: 50, height: 80 });
          expect(renderComponentSvg(instance)).toContain(circle);
        }
      }
    }
  });

  it("keeps every BJT pin on grid after rotation and mirroring", () => {
    for (const type of ["npn", "pnp"] as const) {
      for (const rotation of [0, 90, 180, 270]) {
        for (const mirrored of [false, true]) {
          const instance = { ...component(type, `${type}-${rotation}-${mirrored}`, 200, 200, rotation), mirrored };
          resolveComponentDef(instance).pins.forEach((pin) => {
            const point = componentPinPoint(instance, pin.id);
            expect(point.x % 20).toBe(0);
            expect(point.y % 20).toBe(0);
          });
        }
      }
    }
  });

  it("keeps transistor name centers between control and source pins through rotation and mirroring", () => {
    const baselineOffset = 11 * 0.35;
    for (const type of ["nmos", "pmos", "npn", "pnp"] as const) {
      const biasedPinIsAbove = type === "pmos" || type === "pnp";
      for (const rotation of [0, 90, 180, 270]) {
        for (const mirrored of [false, true]) {
          const instance = {
            ...component(type, "M1", 200, 200, rotation),
            mirrored
          };
          const cell = makeComponentCell(instance);
          const anchorX = Number(cell.attr("refLabel/x"));
          const anchorY = Number(cell.attr("refLabel/y")) - baselineOffset;
          expect(anchorX, `${type} ${rotation} mirrored=${mirrored}`).toBe(20);
          expect(anchorY, `${type} ${rotation} mirrored=${mirrored}`).toBe(biasedPinIsAbove ? 12 : 68);
          expect(cell.attr("refLabel/textAnchor")).toBe("middle");
          const position = cell.position();
          const size = cell.size();
          const offset = rotatePoint({ x: anchorX - size.width / 2, y: anchorY - size.height / 2 }, rotation);
          const center = { x: position.x + size.width / 2 + offset.x, y: position.y + size.height / 2 + offset.y };
          const def = resolveComponentDef(instance);
          const control = componentPinPoint(instance, def.pins.find(pin => pin.role === "gate" || pin.role === "base")!.id)!;
          const source = componentPinPoint(instance, def.pins.find(pin => pin.role === "source" || pin.role === "emitter")!.id)!;
          for (const axis of ["x", "y"] as const) {
            expect(center[axis]).toBeGreaterThan(Math.min(control[axis], source[axis]));
            expect(center[axis]).toBeLessThan(Math.max(control[axis], source[axis]));
          }
          instance.values.transistorCircle = "true";
          const circledCell = makeComponentCell(instance);
          if (type === "nmos" || type === "pmos") {
            expect(circledCell.attr("refLabel/x")).toBe(mirrored ? 27 : 23);
            expect(circledCell.attr("refLabel/y")).toBe((biasedPinIsAbove ? 10.5 : 69.5) + baselineOffset);
          } else {
            expect(circledCell.attr("refLabel/x")).toBe(mirrored ? 33 : 27);
            expect(circledCell.attr("refLabel/y")).toBe((biasedPinIsAbove ? 6.5 : 73.5) + baselineOffset);
          }
        }
      }
    }
  });
});

function trianglePoints(path: string) {
  const values = path.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  return [
    { x: values[0], y: values[1] },
    { x: values[2], y: values[3] },
    { x: values[4], y: values[5] }
  ];
}

function triangleTip(path: string) {
  return trianglePoints(path)[0];
}

function triangleBaseCenter(path: string) {
  const [, first, second] = trianglePoints(path);
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
}

function triangleDimensions(path: string) {
  const [tip, first, second] = trianglePoints(path);
  const center = triangleBaseCenter(path);
  return {
    base: Math.hypot(first.x - second.x, first.y - second.y),
    height: Math.hypot(tip.x - center.x, tip.y - center.y)
  };
}
