import type { ComponentInstance, ComponentType } from "./types";

export const CONTROL_PROBE_KEY = "control:probe";
export const CONTROLLED_SOURCE_TYPES = ["vcvs", "vccs", "cccs", "ccvs"] as const;
export type ControlledSourceType = typeof CONTROLLED_SOURCE_TYPES[number];

export function isControlledSource(type: ComponentType): type is ControlledSourceType {
  return CONTROLLED_SOURCE_TYPES.some(source => source === type);
}

export function isCurrentControlled(type: ComponentType) {
  return type === "cccs" || type === "ccvs";
}

export function isControlProbe(type: ComponentType) {
  return type === "voltageProbe" || type === "iprobe" || type === "diffIProbe";
}

export function acceptsControlProbe(source: ComponentType, probe: ComponentType) {
  return isControlledSource(source) && (isCurrentControlled(source)
    ? probe === "iprobe" || probe === "diffIProbe" : probe === "voltageProbe");
}

export function probeReference(source: ComponentInstance) {
  return source.values[CONTROL_PROBE_KEY]?.trim() ?? "";
}

export function findControlProbe<T>(source: ComponentInstance, entries: readonly T[], instance: (entry: T) => ComponentInstance) {
  const name = probeReference(source).toLowerCase();
  if (!name) return;
  const matches = entries.filter(entry => {
    const probe = instance(entry);
    return !probe.temporarilyDeleted && probe.ref.toLowerCase() === name;
  });
  return matches.length === 1 && acceptsControlProbe(source.type, instance(matches[0]).type) ? matches[0] : undefined;
}

export function currentProbePinPairs(type: ComponentType): readonly (readonly [string, string])[] {
  return type === "diffIProbe" ? [["pPlus", "nPlus"], ["pMinus", "nMinus"]] : [["p", "n"]];
}

export function controlProbeDiagnostic(source: ComponentInstance) {
  const name = probeReference(source);
  const kind = isCurrentControlled(source.type) ? "current" : "voltage";
  return source.ref + (name
    ? " cannot find a unique " + kind + " probe named " + name + " on this sheet."
    : " needs a " + kind + " probe on this sheet.");
}
