import { resolveComponentDef } from "./catalog";
import { isLogicGateType } from "./logicGateModel";
import { normalizeComparatorLevels } from "./symbols/amplifierSymbols";
import { parseEngineeringValue } from "../shared/engineeringUnits";
import type { ComponentInstance, ComponentType } from "./types";

export const DIGITAL_TIMING_KEYS = ["td", "trise", "tfall"] as const;
export type DigitalTimingKey = (typeof DIGITAL_TIMING_KEYS)[number];
export const DEFAULT_DIGITAL_TIMING = "0";
export const DIGITAL_TIMING_LABELS: Record<DigitalTimingKey, string> = {
  td: "Propagation delay",
  trise: "Rise time",
  tfall: "Fall time"
};
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export type DigitalKind = "logic" | "dff" | "comparator" | "diffComparator" | "slicer" | "adc" | "dac" | "transmissionGate";

export function digitalKind(type: ComponentType): DigitalKind | null {
  if (type === "inverter" || type === "digitalBuffer" || isLogicGateType(type)) return "logic";
  if (type === "dff") return "dff";
  if (type === "transmissionGate") return "transmissionGate";
  if (type === "comparator") return "comparator";
  if (type === "diffComparator") return "diffComparator";
  if (type === "slicer") return "slicer";
  if (type === "adc") return "adc";
  if (type === "dac") return "dac";
  return null;
}

export function isDigitalLogicType(type: ComponentType): boolean {
  return type === "inverter" || type === "digitalBuffer" || isLogicGateType(type);
}

export function isDigitalTimingKey(key: string): key is DigitalTimingKey {
  return (DIGITAL_TIMING_KEYS as readonly string[]).includes(key);
}

export function supportsDigitalTiming(type: ComponentType, key: DigitalTimingKey): boolean {
  return isDigitalLogicType(type)
    || ((type === "comparator" || type === "diffComparator" || type === "adc" || type === "dac")
      && DIGITAL_TIMING_KEYS.includes(key))
    || (type === "transmissionGate" && key === "td");
}

export function validDigitalTimingValue(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length > 128 || /[\r\n]/.test(value)) return false;
  if (!trimmed) return true;
  const parsed = parseEngineeringValue(trimmed, { baseUnit: "s" });
  return (parsed !== null && Number.isFinite(parsed) && parsed >= 0) || IDENTIFIER.test(trimmed);
}

export function setDigitalTimingField(instance: ComponentInstance, key: DigitalTimingKey, value: string) {
  if (!supportsDigitalTiming(instance.type, key) || !isDigitalTimingKey(key)
    || !validDigitalTimingValue(value)) return { kind: "noop", reason: "invalid-value" } as const;
  const next = value.trim();
  if (digitalTimingValue(instance, key) === next) return { kind: "noop", reason: "unchanged" } as const;
  if (!next || next === DEFAULT_DIGITAL_TIMING) delete instance.values[key];
  else instance.values[key] = next;
  return { kind: "changed" } as const;
}

export function digitalTimingValue(instance: ComponentInstance, key: DigitalTimingKey): string {
  return instance.values[key]?.trim() || DEFAULT_DIGITAL_TIMING;
}

export function digitalTimingValues(instance: ComponentInstance) {
  return {
    td: digitalTimingValue(instance, "td"),
    trise: digitalTimingValue(instance, "trise"),
    tfall: digitalTimingValue(instance, "tfall")
  };
}

export function digitalInputPinIds(instance: ComponentInstance): string[] {
  const def = resolveComponentDef(instance);
  if (instance.type === "inverter" || instance.type === "digitalBuffer") {
    return def.pins.some(pin => pin.id === "in") ? ["in"] : [];
  }
  if (isLogicGateType(instance.type)) {
    return def.pins.filter(pin => pin.role === "in").map(pin => pin.id);
  }
  if (instance.type === "comparator" || instance.type === "diffComparator") return ["inp", "inn"];
  if (instance.type === "slicer") return ["in"];
  if (instance.type === "transmissionGate") return ["a", "en", "enbar"];
  if (instance.type === "dff") {
    return def.pins
      .filter(pin => pin.role === "in" || pin.role === "clk" || pin.role === "set" || pin.role === "reset")
      .map(pin => pin.id);
  }
  return [];
}

export function digitalOutputPinIds(instance: ComponentInstance): string[] {
  if (instance.type === "dff") return ["q", "qbar"];
  if (instance.type === "transmissionGate") return ["b"];
  return instance.type === "diffComparator" ? ["outp", "outn"] : ["out"];
}

export function digitalSupplyPinIds(instance: ComponentInstance) {
  const def = resolveComponentDef(instance);
  return {
    vdd: def.pins.some(pin => pin.id === "vdd"),
    gnd: def.pins.some(pin => pin.id === "gnd"),
    vss: def.pins.some(pin => pin.id === "vss")
  };
}

export function digitalClockDiagnostic(_instance: ComponentInstance): string | null {
  return null;
}

export function slicerLevelCount(instance: ComponentInstance): number {
  return Math.max(1, normalizeComparatorLevels(instance.values.levels));
}
