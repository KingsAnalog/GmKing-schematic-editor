import type { ComponentInstance, PinDef } from "./types";
import { logicSupplyPins } from "./logicGateModel";
import { isClockEdge, type ClockEdge } from "./clockModel";
import { parseEngineeringValue } from "../shared/engineeringUnits";

export type DffClockEdge = ClockEdge;
export type DffControlMode = "none" | "synchronous" | "asynchronous";
export type DffActiveLevel = "high" | "low";
export type DffSettingProperty =
  | "clockEdge"
  | "setMode"
  | "setActiveLevel"
  | "resetMode"
  | "resetActiveLevel";

export const DFF_TIMING_KEYS = ["tcq", "trise", "tfall", "tsetup", "thold"] as const;
export type DffTimingKey = (typeof DFF_TIMING_KEYS)[number];
export const DEFAULT_DFF_TIMING = "0";
export const DFF_TIMING_LABELS: Record<DffTimingKey, string> = {
  tcq: "Clock-to-Q delay",
  trise: "Rise time",
  tfall: "Fall time",
  tsetup: "Setup time",
  thold: "Hold time"
};

export interface DffSettings {
  clockEdge: DffClockEdge;
  setMode: DffControlMode;
  setActiveLevel: DffActiveLevel;
  resetMode: DffControlMode;
  resetActiveLevel: DffActiveLevel;
}

export const DFF_VALUE_KEYS: Record<DffSettingProperty, string> = {
  clockEdge: "dffClockEdge",
  setMode: "dffSetMode",
  setActiveLevel: "dffSetActiveLevel",
  resetMode: "dffResetMode",
  resetActiveLevel: "dffResetActiveLevel"
};

export const DEFAULT_DFF_SETTINGS: DffSettings = {
  clockEdge: "rising",
  setMode: "none",
  setActiveLevel: "high",
  resetMode: "none",
  resetActiveLevel: "high"
};

const CLOCK_OPTIONS = [{ value: "rising", label: "Rising" }, { value: "falling", label: "Falling" }] as const;
const MODE_OPTIONS = [{ value: "none", label: "Off" }, { value: "synchronous", label: "Sync" }, { value: "asynchronous", label: "Async" }] as const;
const LEVEL_OPTIONS = [{ value: "high", label: "High" }, { value: "low", label: "Low" }] as const;
export const DFF_SETTING_OPTIONS = {
  clockEdge: CLOCK_OPTIONS, setMode: MODE_OPTIONS, resetMode: MODE_OPTIONS,
  setActiveLevel: LEVEL_OPTIONS, resetActiveLevel: LEVEL_OPTIONS
} as const;

export const DFF_SIZE = { width: 140, height: 180 };

export function isDffClockEdge(value: unknown): value is DffClockEdge {
  return isClockEdge(value);
}

export function isDffControlMode(value: unknown): value is DffControlMode {
  return MODE_OPTIONS.some(option => option.value === value);
}

export function isDffActiveLevel(value: unknown): value is DffActiveLevel {
  return LEVEL_OPTIONS.some(option => option.value === value);
}

export function isDffSettingProperty(value: unknown): value is DffSettingProperty {
  return value === "clockEdge"
    || value === "setMode"
    || value === "setActiveLevel"
    || value === "resetMode"
    || value === "resetActiveLevel";
}

export function dffSettings(instance: Pick<ComponentInstance, "values">): DffSettings {
  return {
    clockEdge: isDffClockEdge(instance.values[DFF_VALUE_KEYS.clockEdge])
      ? instance.values[DFF_VALUE_KEYS.clockEdge] as DffClockEdge
      : DEFAULT_DFF_SETTINGS.clockEdge,
    setMode: isDffControlMode(instance.values[DFF_VALUE_KEYS.setMode])
      ? instance.values[DFF_VALUE_KEYS.setMode] as DffControlMode
      : DEFAULT_DFF_SETTINGS.setMode,
    setActiveLevel: isDffActiveLevel(instance.values[DFF_VALUE_KEYS.setActiveLevel])
      ? instance.values[DFF_VALUE_KEYS.setActiveLevel] as DffActiveLevel
      : DEFAULT_DFF_SETTINGS.setActiveLevel,
    resetMode: isDffControlMode(instance.values[DFF_VALUE_KEYS.resetMode])
      ? instance.values[DFF_VALUE_KEYS.resetMode] as DffControlMode
      : DEFAULT_DFF_SETTINGS.resetMode,
    resetActiveLevel: isDffActiveLevel(instance.values[DFF_VALUE_KEYS.resetActiveLevel])
      ? instance.values[DFF_VALUE_KEYS.resetActiveLevel] as DffActiveLevel
      : DEFAULT_DFF_SETTINGS.resetActiveLevel
  };
}

export function isDffTimingKey(key: string): key is DffTimingKey {
  return (DFF_TIMING_KEYS as readonly string[]).includes(key);
}

const DFF_TIME_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function validDffTimingValue(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length > 128 || /[\r\n]/.test(value)) return false;
  if (!trimmed) return true;
  const parsed = parseEngineeringValue(trimmed, { baseUnit: "s" });
  return (parsed !== null && Number.isFinite(parsed) && parsed >= 0) || DFF_TIME_IDENTIFIER.test(trimmed);
}

export function dffTimingValue(instance: ComponentInstance, key: DffTimingKey): string {
  return instance.values[key]?.trim() || DEFAULT_DFF_TIMING;
}

export function dffTimingValues(instance: ComponentInstance) {
  return {
    tcq: dffTimingValue(instance, "tcq"),
    trise: dffTimingValue(instance, "trise"),
    tfall: dffTimingValue(instance, "tfall"),
    tsetup: dffTimingValue(instance, "tsetup"),
    thold: dffTimingValue(instance, "thold")
  };
}

export function setDffTimingField(instance: ComponentInstance, key: DffTimingKey, value: string) {
  if (instance.type !== "dff" || !isDffTimingKey(key) || !validDffTimingValue(value)) {
    return { kind: "noop", reason: "invalid-value" } as const;
  }
  const next = value.trim();
  if (dffTimingValue(instance, key) === next) return { kind: "noop", reason: "unchanged" } as const;
  if (!next || next === DEFAULT_DFF_TIMING) delete instance.values[key];
  else instance.values[key] = next;
  return { kind: "changed" } as const;
}

export function dffTimingSuffix(tcq: number | null, trise: number | null, tfall: number | null): string {
  if (tcq === null || trise === null || tfall === null) return "_parametric";
  const ideal = trise === 0 && tfall === 0;
  if (ideal) return tcq === 0 ? "_ideal0" : "_ideal";
  const preRise = Math.max(0, tcq - 0.625 * trise);
  const preFall = Math.max(0, tcq - 0.625 * tfall);
  const common = Math.min(preRise, preFall);
  const delta = Math.abs(preRise - preFall);
  if (delta <= 1e-18) return common <= 1e-18 ? "_direct" : "_delay";
  if (preFall > preRise) return common <= 1e-18 ? "_stretch_high" : "_stretch_high_delay";
  return common <= 1e-18 ? "_stretch_low" : "_stretch_low_delay";
}

export function dffNetlistMaster(settings: DffSettings, timingSuffix: string): string {
  return `gmking_dff_${settings.clockEdge}_${settings.setMode}_${settings.setActiveLevel}_${settings.resetMode}_${settings.resetActiveLevel}${timingSuffix}`;
}

export function parseDffNetlistMaster(master: string): { settings: DffSettings; timingSuffix: string } | null {
  const match = /^gmking_dff_(rising|falling)_(none|synchronous|asynchronous)_(high|low)_(none|synchronous|asynchronous)_(high|low)(_.+)?$/.exec(master);
  if (!match) return null;
  return {
    settings: {
      clockEdge: match[1] as DffClockEdge,
      setMode: match[2] as DffControlMode,
      setActiveLevel: match[3] as DffActiveLevel,
      resetMode: match[4] as DffControlMode,
      resetActiveLevel: match[5] as DffActiveLevel
    },
    timingSuffix: match[6] ?? ""
  };
}

export function dffPins(settings: DffSettings): PinDef[] {
  const pins: PinDef[] = [
    { id: "d", label: "D", role: "in", x: -60, y: -20 },
    { id: "clk", label: "CLK", role: "clk", x: -60, y: 20 },
    { id: "q", label: "Q", role: "out", x: 60, y: -20 },
    { id: "qbar", label: "Q bar", role: "outN", x: 60, y: 20 }
  ];
  if (settings.setMode !== "none") {
    pins.push(settings.setMode === "synchronous"
      ? { id: "set", label: "SET", role: "set", x: -60, y: -40 }
      : { id: "set", label: "SET", role: "set", x: 0, y: -60 });
  }
  if (settings.resetMode !== "none") {
    pins.push(settings.resetMode === "synchronous"
      ? { id: "reset", label: "RST", role: "reset", x: -60, y: 40 }
      : { id: "reset", label: "RST", role: "reset", x: 0, y: 60 });
  }
  return [...pins, ...logicSupplyPins(20, 70)];
}

export function setDffSetting(
  instance: ComponentInstance,
  property: DffSettingProperty,
  value: string
) {
  if (instance.type !== "dff" || !isDffSettingValue(property, value)) {
    return { kind: "noop", reason: "unsupported" } as const;
  }
  const current = dffSettings(instance)[property];
  if (current === value) return { kind: "noop", reason: "unchanged" } as const;
  const key = DFF_VALUE_KEYS[property];
  if (value === DEFAULT_DFF_SETTINGS[property]) delete instance.values[key];
  else instance.values[key] = value;
  return { kind: "changed", property, value } as const;
}

export function isDffSettingValue(
  property: DffSettingProperty,
  value: unknown
): value is DffSettings[DffSettingProperty] {
  if (property === "clockEdge") return isDffClockEdge(value);
  if (property === "setMode" || property === "resetMode") return isDffControlMode(value);
  return isDffActiveLevel(value);
}
