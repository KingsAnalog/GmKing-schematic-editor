import type { SchematicConnections, Wire } from "./types";
import { wireStrokeWidth } from "./wire/wireDecoration";

export function connectedLeadWidths(wires: readonly Wire[], connections?: SchematicConnections, busIds?: ReadonlySet<string>) {
  const result = new Map<string, ReadonlyMap<string, number>>();
  if (!connections) return result;
  const byNode = new Map<string, number>();
  for (const wire of wires) {
    if (wire.temporarilyDeleted) continue;
    const width = wireStrokeWidth(wire, busIds?.has(wire.id));
    for (const node of connections.wires[wire.id] ?? []) {
      if (node) byNode.set(node, Math.max(width, byNode.get(node) ?? 0));
    }
  }
  for (const [id, pins] of Object.entries(connections.pins)) {
    const widths = new Map<string, number>();
    for (const [pin, node] of Object.entries(pins)) {
      const width = byNode.get(node);
      if (width !== undefined) widths.set(pin, width);
    }
    if (widths.size) result.set(id, widths);
  }
  return result;
}

export function sameComponentLeadWidths(
  previous: ReadonlyMap<string, number> | undefined,
  next: ReadonlyMap<string, number> | undefined
) {
  return previous === next || (!!previous && previous.size === next?.size
    && [...previous].every(([pin, width]) => next.get(pin) === width));
}
