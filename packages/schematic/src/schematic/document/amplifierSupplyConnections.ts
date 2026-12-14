import { isBehavioralAmplifier } from "../amplifierModel";
import { resolveStandardComponentDef } from "../catalog";
import { componentScale } from "../componentScaleModel";
import { connectionIdFactory, connectionNodes } from "../connectionGraph";
import { pointKey, samePoint, snap, transformPin } from "../geometry";
import { resolveShortPinGeometry, shortPinsEnabled } from "../shortPinModel";
import { GRID_SIZE, type ComponentInstance, type Point, type SchematicContent } from "../types";

type SupplyContent = Pick<SchematicContent, "components" | "wires" | "connections">;

function oldSupplyPoints(instance: ComponentInstance) {
  const normal = resolveStandardComponentDef({ ...instance, scale: 1 });
  const previous = { ...normal, pins: normal.pins.map(pin => pin.id === "vdd" || pin.id === "vss"
    ? { ...pin, x: pin.x - GRID_SIZE, y: Math.sign(pin.y) * 6 * GRID_SIZE } : pin) };
  const def = shortPinsEnabled(instance) ? resolveShortPinGeometry(instance, previous) : previous;
  const scale = componentScale(instance);
  return new Map(def.pins.filter(pin => pin.id === "vdd" || pin.id === "vss").map(pin => {
    const align = (value: number) => scale === 0.5 && pin.id === "vdd"
      ? Math.sign(value) * snap(Math.abs(value) * scale) : value * scale;
    return [pin.id, transformPin(instance, { ...pin, x: align(pin.x), y: align(pin.y) })] as const;
  }));
}

/** Extend saved supply connections from the former pin positions without moving shared wire vertices or labels. */
export function alignSavedAmplifierSupplyPins(content: SupplyContent) {
  const amplifiers = new Map(content.components.filter(part => isBehavioralAmplifier(part.type)
    && (content.connections.pins[part.id]?.vdd || content.connections.pins[part.id]?.vss)).map(part => [part.id, part]));
  if (!amplifiers.size) return;
  const previous = new Map([...amplifiers].map(([id, part]) => [id, oldSupplyPoints(part)]));
  let fresh: ReturnType<typeof connectionIdFactory> | undefined;
  const wireIds = new Set(content.wires.map(wire => wire.id));
  const layers = new Map(content.wires.map(wire => [wire.id, wire.layerId]));
  for (const node of connectionNodes(content, true).values()) {
    if (node.pins.every(pin => samePoint(pin.point, node.point))) continue;
    if (!node.pins.some(pin => previous.get(pin.componentId)?.has(pin.pinId))) continue;
    const otherPin = node.pins.find(pin => !previous.get(pin.componentId)?.has(pin.pinId));
    const firstPin = node.pins[0];
    const old = node.wires[0]?.point ?? otherPin?.point
      ?? (node.pins.length > 1 && firstPin ? previous.get(firstPin.componentId)?.get(firstPin.pinId) : undefined);
    if (!old || node.wires.some(wire => !samePoint(wire.point, old))) continue;
    const moved = node.pins.filter(pin => !samePoint(pin.point, old));
    if (!moved.length || moved.some(pin => {
      const oldPin = previous.get(pin.componentId)?.get(pin.pinId);
      return !oldPin || !samePoint(oldPin, old);
    })) continue;
    const destinations = new Map<string, string>();
    const layerId = layers.get(node.wires[0]?.wireId ?? "");
    for (const pin of moved) {
      const key = pointKey(pin.point);
      let end = destinations.get(key);
      if (!end) {
        fresh ??= connectionIdFactory(content.connections);
        end = fresh();
        destinations.set(key, end);
        const component = amplifiers.get(pin.componentId)!;
        const rotated = component.rotation % 180 !== 0;
        const bend: Point = rotated ? { x: old.x, y: pin.point.y } : { x: pin.point.x, y: old.y };
        const straight = samePoint(bend, old) || samePoint(bend, pin.point);
        let wireId = "wire-supply-" + pin.componentId + "-" + pin.pinId;
        while (wireIds.has(wireId)) wireId += "_";
        wireIds.add(wireId);
        content.wires.push({ id: wireId, points: straight ? [old, pin.point] : [old, bend, pin.point],
          routeMode: "orthogonal", ...(layerId ? { layerId } : {}) });
        content.connections.wires[wireId] = straight ? [node.id, end] : [node.id, fresh(), end];
      }
      content.connections.pins[pin.componentId][pin.pinId] = end;
    }
  }
}
