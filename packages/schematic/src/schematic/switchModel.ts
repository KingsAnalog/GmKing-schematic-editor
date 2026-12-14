import type { ComponentInstance } from "./types";
import { parseEngineeringValue } from "../shared/engineeringUnits";

export const SWITCH_CONTROL_POSITION_KEY = "switch:ctrlPosition";
export type SwitchControlPosition = "top" | "bottom";
export const SWITCH_FIXED_STATE_VALUE_KEY = "switch:state";
export type SwitchFixedState = "on" | "off";

export function switchFixedState(component: Pick<ComponentInstance, "values">): SwitchFixedState | undefined {
  const state = component.values[SWITCH_FIXED_STATE_VALUE_KEY];
  return state === "on" || state === "off" ? state : undefined;
}

export function setSwitchFixedState(component: ComponentInstance, state: SwitchFixedState | "auto") {
  if (component.type !== "transmissionGate") return { kind: "noop", reason: "unsupported" } as const;
  if (state !== "on" && state !== "off" && state !== "auto") return { kind: "noop", reason: "invalid-value" } as const;
  if ((switchFixedState(component) ?? "auto") === state) return { kind: "noop", reason: "unchanged" } as const;
  if (state === "auto") delete component.values[SWITCH_FIXED_STATE_VALUE_KEY];
  else component.values[SWITCH_FIXED_STATE_VALUE_KEY] = state;
  return { kind: "changed" } as const;
}

export function switchControlPosition(component: ComponentInstance): SwitchControlPosition {
  return component.values[SWITCH_CONTROL_POSITION_KEY] === "bottom" ? "bottom" : "top";
}

export function setSwitchControlPosition(component: ComponentInstance, position: SwitchControlPosition) {
  if (component.type !== "switch") return { kind: "noop", reason: "unsupported" } as const;
  if (position !== "top" && position !== "bottom") return { kind: "noop", reason: "invalid-value" } as const;
  if (switchControlPosition(component) === position) return { kind: "noop", reason: "unchanged" } as const;
  if (position === "top") delete component.values[SWITCH_CONTROL_POSITION_KEY];
  else component.values[SWITCH_CONTROL_POSITION_KEY] = position;
  return { kind: "changed" } as const;
}

export const SWITCH_PARAMETERS = [
  { key: "switch:ron", label: "Closed resistance", unit: "Ω", defaultValue: "1" },
  { key: "switch:roff", label: "Open resistance", unit: "Ω", defaultValue: "1T" },
  { key: "switch:vt", label: "Turn-on voltage", unit: "V", defaultValue: "2.5" },
  { key: "switch:vh", label: "Hysteresis voltage", unit: "V", defaultValue: "0" }
] as const;

export function switchNetlistParameters(instance: ComponentInstance, controlled: boolean, invalid: (label: string, value: string) => void) {
  function read(index: number) {
    const { key, unit, label, defaultValue } = SWITCH_PARAMETERS[index];
    const raw = instance.values[key]?.trim() || defaultValue;
    const valueText = raw.endsWith(unit) ? raw.slice(0, -unit.length).trim() : raw;
    const tera = valueText.endsWith("T");
    const parsed = parseEngineeringValue(tera ? valueText.slice(0, -1) : valueText);
    const value = parsed === null ? NaN : parsed * (tera ? 1e12 : 1);
    if (Number.isFinite(value) && (index < 2 ? value > 0 : index === 3 ? value >= 0 : true)) return value;
    invalid(label, raw);
    return defaultValue === "1T" ? 1e12 : Number(defaultValue);
  }
  // With hidden control, distinguish ground from a positive VDD, even at low supply voltages.
  return {
    ron: String(read(0)), roff: String(read(1)),
    vt: String(controlled ? read(2) : 0.001), vh: String(controlled ? read(3) : 0)
  };
}
