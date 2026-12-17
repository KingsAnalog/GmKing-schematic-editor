import { describe, expect, it } from "vitest";
import { transformSingleComponentOrientationDocumentOp } from "../../../src/schematic/document/documentOps";
import { applyNormalizedDocumentWires } from "../../../src/schematic/document/documentWires";
import { pointKey, transformPin } from "../../../src/schematic/geometry";
import { resolveSchematicNets } from "../../../src/schematic/netResolution";
import { junctionId } from "../../../src/schematic/renderer";
import { projectSchematicSelection, remapSelectedJunctionIds } from "../../../src/schematic/selection/selectionProjection";
import { setMixedSelection } from "../../../src/schematic/selection/selectionModel";
import {
  transformSelectionDocumentGeometry,
  transformSelectionPoint,
  type GroupTransformKind
} from "../../../src/schematic/selection/selectionTransformModel";
import { componentVisualBounds, noteVisualBounds, type Rect } from "../../../src/schematic/view-geometry";
import { normalizeWirePath } from "../../../src/schematic/wire/wireGeometry";
import type { PinDef, Point, SchematicDocument } from "../../../src/schematic/types";
import { fixtureDocument } from "../support/fixtureDocument";
import { emptyDoc, fixtureComponent, mixedSelectionDoc } from "../support/fixtures";

describe("schematic selection transform model", () => {
  it("rotates mixed component, wire, note, and selected junction-intent geometry", () => {
    const document = mixedSelectionDoc();
    document.junctionAppearances = [
      { point: { x: 280, y: 200 }, color: "#ff0000" },
      { point: { x: 320, y: 200 }, color: "#ff0000" },
      { point: { x: 500, y: 500 }, color: "#ff0000" }
    ];
    const selectionState = setMixedSelection(["R1", "w-mixed", junctionId({ x: 280, y: 200 })], ["note-1"]);
    const selection = projectSchematicSelection(document, selectionState);
    const transform = transformFor(selection.transformBounds!, "rotate");
    const component = document.components.find((candidate) => candidate.id === "R1")!;
    const wire = document.wires.find((candidate) => candidate.id === "w-mixed")!;
    const note = document.notes![0];
    const previousComponentCenter = rectCenter(componentVisualBounds(component));
    const previousWirePoints = wire.points.map((point) => ({ ...point }));
    const previousNoteBox = noteVisualBounds(note);

    const result = transformSelectionDocumentGeometry({ document, selection, kind: "rotate" });

    expect(result.changed).toBe(true);
    expect(component).toMatchObject({ rotation: 90, mirrored: false });
    expect(rectCenter(componentVisualBounds(component))).toEqual(transform(previousComponentCenter));
    expect(wire.points).toEqual(normalizeWirePath(previousWirePoints.map(transform)));
    expect(rectCenter(noteVisualBounds(note))).toEqual(transform(rectCenter(previousNoteBox)));
    expect(note).toMatchObject({ width: previousNoteBox.width, height: previousNoteBox.height });

    const transformedSelectedJunction = transform({ x: 280, y: 200 });
    const transformedAffectedWireIntent = transform({ x: 320, y: 200 });
    expect(junctionColorKeys(document)).toEqual([
      pointKey(transformedAffectedWireIntent), "500,500", pointKey(transformedSelectedJunction)
    ].sort());
    expect(result.transformedJunctionIds).toEqual([
      junctionId(transformedSelectedJunction)
    ]);

    const remappedSelection = new Set(remapSelectedJunctionIds(selectionState.selectedIds, result.transformedJunctionIds));
    expect(Array.from(remappedSelection).sort()).toEqual(["R1", "w-mixed", junctionId(transformedSelectedJunction)].sort());
  });

  it("mirrors mixed component, wire, note, and selected junction-intent geometry", () => {
    const document = mixedSelectionDoc();
    document.junctionAppearances = [
      { point: { x: 280, y: 200 }, color: "#ff0000" },
      { point: { x: 320, y: 200 }, color: "#ff0000" }
    ];
    const selectionState = setMixedSelection(["C1", "w-mixed", junctionId({ x: 280, y: 200 })], ["note-1"]);
    const selection = projectSchematicSelection(document, selectionState);
    const transform = transformFor(selection.transformBounds!, "mirror-x");
    const component = document.components.find((candidate) => candidate.id === "C1")!;
    const wire = document.wires.find((candidate) => candidate.id === "w-mixed")!;
    const note = document.notes![0];
    const previousComponentCenter = rectCenter(componentVisualBounds(component));
    const previousWirePoints = wire.points.map((point) => ({ ...point }));
    const previousNoteBox = noteVisualBounds(note);
    const anchor = { x: note.x, y: note.y };

    const result = transformSelectionDocumentGeometry({ document, selection, kind: "mirror-x" });

    expect(result.changed).toBe(true);
    expect(component).toMatchObject({ rotation: 270, mirrored: true });
    expect(rectCenter(componentVisualBounds(component))).toEqual(transform(previousComponentCenter));
    expect(wire.points).toEqual(normalizeWirePath(previousWirePoints.map(transform)));
    expect({ x: note.x, y: note.y }).toEqual(transform(anchor));
    expect(note).toMatchObject({ width: previousNoteBox.width, height: previousNoteBox.height });

    const transformedSelectedJunction = transform({ x: 280, y: 200 });
    const transformedAffectedWireIntent = transform({ x: 320, y: 200 });
    expect(junctionColorKeys(document)).toEqual([
      pointKey(transformedAffectedWireIntent), pointKey(transformedSelectedJunction)
    ].sort());
    expect(result.transformedJunctionIds).toEqual([junctionId(transformedSelectedJunction)]);
  });

  it("mirrors mixed component, wire, note, and selected junction-intent geometry across y", () => {
    const document = mixedSelectionDoc();
    document.junctionAppearances = [{ point: { x: 320, y: 200 }, color: "#ff0000" }];
    const selectionState = setMixedSelection(["R1", "w-mixed", junctionId({ x: 280, y: 200 })], ["note-1"]);
    const selection = projectSchematicSelection(document, selectionState);
    const transform = transformFor(selection.transformBounds!, "mirror-y");
    const component = document.components.find((candidate) => candidate.id === "R1")!;
    const wire = document.wires.find((candidate) => candidate.id === "w-mixed")!;
    const note = document.notes![0];
    const previousComponentCenter = rectCenter(componentVisualBounds(component));
    const previousWirePoints = wire.points.map((point) => ({ ...point }));
    const previousNoteBox = noteVisualBounds(note);
    const anchor = { x: note.x, y: note.y };

    const result = transformSelectionDocumentGeometry({ document, selection, kind: "mirror-y" });

    expect(result.changed).toBe(true);
    expect(component).toMatchObject({ rotation: 180, mirrored: true });
    expect(rectCenter(componentVisualBounds(component))).toEqual(transform(previousComponentCenter));
    expect(wire.points).toEqual(normalizeWirePath(previousWirePoints.map(transform)));
    expect({ x: note.x, y: note.y }).toEqual(transform(anchor));
    expect(note).toMatchObject({ width: previousNoteBox.width, height: previousNoteBox.height });

    const transformedSelectedJunction = transform({ x: 280, y: 200 });
    const transformedAffectedWireIntent = transform({ x: 320, y: 200 });
    expect(junctionColorKeys(document)).toEqual([pointKey(transformedAffectedWireIntent)]);
    expect(result.transformedJunctionIds).toEqual([junctionId(transformedSelectedJunction)]);
  });

  it.each(["rotate", "mirror-x", "mirror-y"] as const)(
    "keeps an attached bus label on its unselected carrier wire for %s",
    kind => {
      const document = fixtureDocument({
        components: [fixtureComponent("resistor", "R1", 260, 180)],
        wires: [{ id: "carrier", points: [{ x: 0, y: 0 }, { x: 80, y: 0 }], routeMode: "orthogonal" }],
        netLabels: [{
          id: "data",
          name: "DATA<3>",
          attachment: { wireId: "carrier", point: { x: 40, y: 0 } }
        }],
        junctionAppearances: [],
        notes: []
      });
      const wire = document.wires[0];
      const label = document.netLabels[0];
      const previousPoint = { ...label.attachment.point };
      const previousWirePoints = wire.points.map(point => ({ ...point }));
      const previousState = resolveSchematicNets(document).labelStates.get(label.id);
      const selection = projectSchematicSelection(document, setMixedSelection(["R1", label.id], []));
      const center = rectCenter(selection.transformBounds!);
      expect(center.x).not.toBe(previousPoint.x);

      transformSelectionDocumentGeometry({ document, selection, kind });
      applyNormalizedDocumentWires(document);

      expect(center).not.toEqual(previousPoint);
      expect(wire.points).toEqual(previousWirePoints);
      expect(label.attachment).toEqual({ wireId: "carrier", point: previousPoint });
      expect(label.name).toBe("DATA<3>");
      expect(resolveSchematicNets(document).labelStates.get(label.id)).toMatchObject({
        status: "valid",
        netName: "DATA<3>",
        netNames: ["DATA<3>"]
      });
      expect(previousState?.status).toBe("valid");
      if (kind === "rotate") {
        expect(label.rotation).toBe(90);
        expect(label.mirrored).toBeUndefined();
      } else if (kind === "mirror-x") {
        expect(label.rotation).toBeUndefined();
        expect(label.mirrored).toBe(true);
      } else {
        expect(label.rotation).toBe(180);
        expect(label.mirrored).toBe(true);
      }
    }
  );

  it("moves a selected label with its selected carrier wire and survives normalization", () => {
    const document = fixtureDocument({
      components: [],
      wires: [
        { id: "main", points: [{ x: 0, y: 0 }, { x: 80, y: 0 }], routeMode: "orthogonal" },
        { id: "branch", points: [{ x: 40, y: 0 }, { x: 40, y: 40 }], routeMode: "orthogonal" }
      ],
      netLabels: [{
        id: "data",
        name: "DATA<3>",
        attachment: { wireId: "main", point: { x: 60, y: 0 } }
      }],
      junctionAppearances: [],
      notes: []
    });
    const label = document.netLabels[0];
    const selection = projectSchematicSelection(document, setMixedSelection(["main", label.id], []));
    const transform = transformFor(selection.transformBounds!, "rotate");
    const transformedPoint = transform(label.attachment.point);

    transformSelectionDocumentGeometry({ document, selection, kind: "rotate" });
    expect(label.attachment).toEqual({ wireId: "main", point: transformedPoint });
    applyNormalizedDocumentWires(document);

    expect(label.attachment.point).toEqual(transformedPoint);
    expect(label.attachment.wireId).toBe("branch");
    expect(document.wires.map(wire => wire.id)).toEqual(["branch"]);
    expect(label.rotation).toBe(90);
    expect(resolveSchematicNets(document).labelStates.get(label.id)).toMatchObject({
      status: "valid",
      netName: "DATA<3>",
      netNames: ["DATA<3>"]
    });
  });

  it("moves a label with its selected carrier wire without changing its orientation", () => {
    const document = fixtureDocument({
      components: [],
      wires: [{ id: "carrier", points: [{ x: 0, y: 0 }, { x: 80, y: 0 }], routeMode: "orthogonal" }],
      netLabels: [{
        id: "data",
        name: "DATA<3>",
        rotation: 90,
        mirrored: true,
        attachment: { wireId: "carrier", point: { x: 60, y: 0 } }
      }],
      junctionAppearances: [],
      notes: []
    });
    const label = document.netLabels[0];
    const selection = projectSchematicSelection(document, setMixedSelection(["carrier"], []));
    const transform = transformFor(selection.transformBounds!, "mirror-x");
    const transformedPoint = transform(label.attachment.point);

    transformSelectionDocumentGeometry({ document, selection, kind: "mirror-x" });
    applyNormalizedDocumentWires(document);

    expect(label.attachment.point).toEqual(transformedPoint);
    expect(label).toMatchObject({ rotation: 90, mirrored: true });
    expect(label.name).toBe("DATA<3>");
    expect(resolveSchematicNets(document).labelStates.get(label.id)?.status).toBe("valid");
  });

  it("does not change an empty selection", () => {
    const document = emptyDoc();
    const before = snapshotDocument(document);
    const selection = projectSchematicSelection(document, setMixedSelection([], []));

    const result = transformSelectionDocumentGeometry({ document, selection, kind: "rotate" });

    expect(result).toEqual({ changed: false, transformedJunctionIds: [] });
    expect(snapshotDocument(document)).toBe(before);
  });

  it("rotates a single component orientation without changing mirrored state", () => {
    const component = { ...fixtureComponent("resistor", "R1", 0, 0, 270), mirrored: true };

    transformSingleComponentOrientationDocumentOp([component], "rotate");

    expect(component).toMatchObject({ rotation: 0, mirrored: true });
  });

  it.each([
    { kind: "mirror-x", rotation: 0, mirrored: false },
    { kind: "mirror-y", rotation: 0, mirrored: false },
    { kind: "mirror-x", rotation: 90, mirrored: true },
    { kind: "mirror-y", rotation: 90, mirrored: true }
  ] as const)("reflects a single component's canvas pin positions for $kind at $rotation degrees", ({ kind, rotation, mirrored }) => {
    const component = { ...fixtureComponent("resistor", "R1", 100, 200, rotation), mirrored };
    const pin: PinDef = { id: "test-pin", label: "P", role: "p", x: 30, y: 10 };
    const before = transformPin(component, pin);

    transformSingleComponentOrientationDocumentOp([component], kind);

    const expected = kind === "mirror-x" ? { x: 200 - before.x, y: before.y } : { x: before.x, y: 400 - before.y };
    expect(transformPin(component, pin)).toEqual(expected);
    expect(component).toMatchObject({ x: 100, y: 200, mirrored: !mirrored });

    transformSingleComponentOrientationDocumentOp([component], kind);
    expect(component).toMatchObject({ rotation, mirrored });
  });
});

function transformFor(bounds: Rect, kind: GroupTransformKind) {
  const center = {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2
  };
  return (point: Point) => transformSelectionPoint(point, center, kind);
}

function rectCenter(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

function junctionColorKeys(document: SchematicDocument) {
  return document.junctionAppearances.map(appearance => pointKey(appearance.point)).sort();
}

function snapshotDocument(document: SchematicDocument) {
  return JSON.stringify(document);
}
