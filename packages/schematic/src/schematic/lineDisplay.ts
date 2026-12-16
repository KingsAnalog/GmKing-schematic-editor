import { pointOnSegment } from "./geometry";
import type { ComponentType, Point, SchematicDisplaySettings, Wire } from "./types";
import { wireStrokeWidth } from "./wire/wireDecoration";

export function lineEndAttrs(ends: SchematicDisplaySettings["lineEnds"] = "round") {
  return { strokeLinecap: ends, strokeLinejoin: ends === "square" ? "miter" : "round" };
}

export function accentLineEndAttrs(type: ComponentType, ends: SchematicDisplaySettings["lineEnds"]) {
  if (type === "comparator" || type === "diffComparator") return lineEndAttrs(ends);
  return { strokeLinecap: type === "slicer" ? "round" : "butt" };
}

export function junctionRadius(size: SchematicDisplaySettings["junctionSize"] = "medium", width = 2) {
  const small = width / Math.SQRT2 + 0.35;
  const large = Math.max(5, small + 2);
  return size === "small" ? small : size === "large" ? large : (small + large) / 2;
}

export function junctionDisplayRadii(
  junctions: readonly Point[],
  wires: readonly Wire[],
  size?: SchematicDisplaySettings["junctionSize"],
  busIds?: ReadonlySet<string>
) {
  if (!junctions.length) return [];
  const visible = wires.filter(wire => !wire.temporarilyDeleted)
    .map(wire => ({ points: wire.points, width: wireStrokeWidth(wire, busIds?.has(wire.id)) }))
    .sort((a, b) => b.width - a.width);
  return junctions.map(point => junctionRadius(size, visible.find(({ points }) =>
    points.some((end, i) => i > 0 && pointOnSegment(point, points[i - 1], end)))?.width));
}
