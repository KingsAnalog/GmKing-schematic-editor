import { getComponentDef, resolveComponentDef, resolveComponentPinOptions } from "./catalog";
import type { ComponentInstance, OperatorPinMode, PinRole } from "./types";

export type ComponentPinVisibilityMutationResult =
  | { kind: "noop"; reason: "unsupported" | "invalid-pin" | "unchanged" }
  | { kind: "changed"; pinId: string; visible: boolean };

export type ComponentPinModeMutationResult =
  | { kind: "noop"; reason: "unsupported" | "invalid-pin" | "invalid-mode" | "output-required" | "unchanged" }
  | { kind: "changed"; pinId: string; mode: OperatorPinMode };

export type ComponentPinSymbolVisibilityMutationResult =
  | { kind: "noop"; reason: "unsupported" | "invalid-pin" | "unchanged" }
  | { kind: "changed"; pinId: string; visible: boolean };

const PIN_VISIBILITY_VALUE_PREFIX = "pinVisible:";
const PIN_MODE_VALUE_PREFIX = "pinMode:";
const PIN_SYMBOL_VISIBILITY_VALUE_PREFIX = "pinSymbolVisible:";
const OPERATOR_PIN_MODES = new Set<OperatorPinMode>(["positive", "negative", "output"]);

export function componentPinVisible(instance: ComponentInstance, pinId: string) {
  return resolveComponentDef(instance).pins.some((pin) => pin.id === pinId);
}

export function setComponentPinVisibility(
  instance: ComponentInstance,
  pinId: string,
  visible: boolean
): ComponentPinVisibilityMutationResult {
  const def = resolveComponentDef(instance);
  if (!isPinVisibilityEditable(def, pinId)) return { kind: "noop", reason: "unsupported" };
  if (!hasPin(instance, pinId)) return { kind: "noop", reason: "invalid-pin" };
  if (componentPinVisible(instance, pinId) === visible) return { kind: "noop", reason: "unchanged" };

  writePinSetting(instance, pinVisibilityValueKey(pinId), String(visible), "true");
  return { kind: "changed", pinId, visible };
}

export function componentPinMode(instance: ComponentInstance, pinId: string, def = resolveComponentDef(instance)): OperatorPinMode {
  const mode = storedPinMode(instance, pinId, def);
  if (instance.type !== "plus") return mode;
  if (pinId === adderOutputPin(instance)) return "output";
  return mode === "output" ? "positive" : mode;
}

function storedPinMode(instance: ComponentInstance, pinId: string, def = resolveComponentDef(instance)): OperatorPinMode {
  const key = pinModeValueKey(pinId);
  const stored = instance.values[key];
  if (isOperatorPinMode(stored)) return stored;
  const configuredDefault = def.defaultValues?.[key];
  return isOperatorPinMode(configuredDefault) ? configuredDefault : "output";
}

function adderOutputPin(instance: ComponentInstance) {
  return getComponentDef("plus").pins.find(pin => instance.values[pinModeValueKey(pin.id)] === "output")?.id ?? "right";
}

export function setComponentPinMode(
  instance: ComponentInstance,
  pinId: string,
  mode: OperatorPinMode
): ComponentPinModeMutationResult {
  const def = resolveComponentDef(instance);
  if (!def.editablePinMode) return { kind: "noop", reason: "unsupported" };
  if (!hasPin(instance, pinId)) return { kind: "noop", reason: "invalid-pin" };
  if (!isOperatorPinMode(mode)) return { kind: "noop", reason: "invalid-mode" };
  const previous = componentPinMode(instance, pinId, def);
  const restoreSign = instance.type === "plus" && mode !== "output" && !componentPinSymbolVisible(instance, pinId, def);
  if (previous === mode && !restoreSign) return { kind: "noop", reason: "unchanged" };

  if (instance.type === "plus") {
    if (previous === "output") return { kind: "noop", reason: "output-required" };
    if (mode === "output") {
      const oldOutput = adderOutputPin(instance);
      for (const pin of getComponentDef("plus").pins) {
        if (pin.id === pinId) continue;
        const replacement = pin.id === oldOutput ? previous : componentPinMode(instance, pin.id, def);
        writePinSetting(instance, pinModeValueKey(pin.id), replacement, "output");
      }
      writePinSetting(instance, pinSymbolVisibilityValueKey(oldOutput), "true", "true");
    }
    writePinSetting(instance, pinSymbolVisibilityValueKey(pinId), "true", "true");
  }
  writePinSetting(instance, pinModeValueKey(pinId), mode, "output");
  return { kind: "changed", pinId, mode };
}

export function componentPinSymbolVisible(instance: ComponentInstance, pinId: string, def = resolveComponentDef(instance)) {
  if (!def.editablePinMode) return false;
  const key = pinSymbolVisibilityValueKey(pinId);
  return (instance.values[key] ?? def.defaultValues?.[key]) !== "false";
}

export function setComponentPinSymbolVisibility(
  instance: ComponentInstance,
  pinId: string,
  visible: boolean
): ComponentPinSymbolVisibilityMutationResult {
  const def = resolveComponentDef(instance);
  if (!def.editablePinMode) return { kind: "noop", reason: "unsupported" };
  if (!hasPin(instance, pinId)) return { kind: "noop", reason: "invalid-pin" };
  if (componentPinSymbolVisible(instance, pinId) === visible) return { kind: "noop", reason: "unchanged" };

  writePinSetting(instance, pinSymbolVisibilityValueKey(pinId), String(visible), "true");
  return { kind: "changed", pinId, visible };
}

export function componentPinNetlistRole(instance: ComponentInstance, pinId: string, fallback: PinRole): PinRole {
  if (!resolveComponentDef(instance).editablePinMode) return fallback;
  const mode = componentPinMode(instance, pinId);
  return mode === "positive" ? "p" : mode === "negative" ? "n" : "out";
}

function writePinSetting(instance: ComponentInstance, key: string, value: string, fallback: string) {
  const defaultValue = resolveComponentDef(instance).defaultValues?.[key] ?? fallback;
  if (value === defaultValue) {
    delete instance.values[key];
  } else {
    instance.values[key] = value;
  }
}

function hasPin(instance: ComponentInstance, pinId: string) {
  return resolveComponentPinOptions(instance).some((pin) => pin.id === pinId);
}

function isPinVisibilityEditable(def: ReturnType<typeof resolveComponentDef>, pinId: string) {
  if (!def.editablePinVisibility) return false;
  return !def.editablePinVisibilityIds || def.editablePinVisibilityIds.includes(pinId);
}

function isOperatorPinMode(value: unknown): value is OperatorPinMode {
  return typeof value === "string" && OPERATOR_PIN_MODES.has(value as OperatorPinMode);
}

function pinVisibilityValueKey(pinId: string) {
  return `${PIN_VISIBILITY_VALUE_PREFIX}${pinId}`;
}

function pinModeValueKey(pinId: string) {
  return `${PIN_MODE_VALUE_PREFIX}${pinId}`;
}

function pinSymbolVisibilityValueKey(pinId: string) {
  return `${PIN_SYMBOL_VISIBILITY_VALUE_PREFIX}${pinId}`;
}
