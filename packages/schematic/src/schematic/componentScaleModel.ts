import { snap } from "./geometry";
import type { ComponentDef, ComponentInstance, ComponentType } from "./types";

export type ComponentScale = 0.5 | 1 | 2;
export const COMPONENT_SCALES = [0.5, 1, 2] as const;

export function componentScale(instance: Pick<ComponentInstance, "scale">): ComponentScale {
  return instance.scale ?? 1;
}

export function supportsComponentScale(type: ComponentType, scale: unknown): scale is ComponentScale {
  if (type === "sheetPort" || type === "sheetBlock") return scale === 1;
  return COMPONENT_SCALES.some(value => value === scale)
    && (scale !== 0.5 || !["rectangle", "triangle", "polyline", "arc", "polygon", "spntSwitch"].includes(type));
}

export function setComponentScale(instance: ComponentInstance, scale: unknown) {
  if (!supportsComponentScale(instance.type, scale)) return { kind: "noop", reason: "unsupported" } as const;
  if (componentScale(instance) === scale) return { kind: "noop", reason: "unchanged" } as const;
  if (scale === 1) delete instance.scale;
  else instance.scale = scale;
  return { kind: "changed" } as const;
}

/** Catalog geometry stays in design units; resolved geometry uses document units. */
export function scaleComponentDefinition(def: ComponentDef, scale: number): ComponentDef {
  if (scale === 1) return def;
  // Preserve the grid for terminals at odd grid offsets when drawing at half size.
  const alignOutput = scale === 0.5 && (def.type === "ota" || def.type === "diffOta" || def.type === "digitalBuffer");
  const alignSupply = scale === 0.5 && def.editablePinVisibilityIds?.includes("vdd");
  const scaleSupplyCoordinate = (value: number) => Math.sign(value) * snap(Math.abs(value) * scale);
  return {
    ...def,
    geometryScale: (def.geometryScale ?? 1) * scale,
    size: { width: def.size.width * scale, height: def.size.height * scale },
    pins: def.pins.map(pin => {
      if (alignSupply && (pin.id === "vdd" || pin.id === "gnd" || pin.id === "vss")) {
        return { ...pin, x: scaleSupplyCoordinate(pin.x), y: scaleSupplyCoordinate(pin.y) };
      }
      const output = pin.role === "out" || pin.role === "outP" || pin.role === "outN";
      return { ...pin, x: alignOutput && output ? snap(pin.x * scale) : pin.x * scale, y: pin.y * scale };
    }),
    ...(def.bodyPolygon ? { bodyPolygon: def.bodyPolygon.map(point => ({ x: point.x * scale, y: point.y * scale })) } : {}),
    ...(def.bodyPolyline ? { bodyPolyline: def.bodyPolyline.map(point => ({ x: point.x * scale, y: point.y * scale })) } : {}),
    ...(def.bodyArc ? { bodyArc: def.bodyArc.map(point => ({ x: point.x * scale, y: point.y * scale })) } : {})
  };
}
