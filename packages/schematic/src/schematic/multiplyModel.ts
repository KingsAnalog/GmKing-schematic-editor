import { resolveComponentDef, resolveComponentPinOptions } from "./catalog";
import type { AnalysisPortSelection, ComponentInstance } from "./types";

export interface MultiplyIssue {
  message: string;
  pinId?: string;
}

export interface MultiplyPlan {
  outputPinId?: string;
  inputPinIds: string[];
  errors: MultiplyIssue[];
}

/** Read the effective multiplier pins. Hidden pins leave the product. */
export function multiplyPlan(instance: ComponentInstance): MultiplyPlan {
  if (instance.type !== "multiply") {
    return { inputPinIds: [], errors: [{ message: `${instance.ref}: ${instance.type} is not a multiplier.` }] };
  }
  const errors: MultiplyIssue[] = [];
  const visible = new Set(resolveComponentDef(instance).pins.map(pin => pin.id));
  const allPins = resolveComponentPinOptions(instance);
  const outputPin = allPins.find(pin => pin.role === "out") ?? allPins.find(pin => pin.id === "right");
  if (!outputPin) {
    errors.push({ message: `${instance.ref}: no multiplier output pin is available.` });
  } else if (!visible.has(outputPin.id)) {
    errors.push({
      message: `${instance.ref}: the multiplier output pin ${outputPin.label} is disabled; enable it or choose another output pin.`,
      pinId: outputPin.id
    });
  }
  const outputEnabled = !!outputPin && visible.has(outputPin.id);
  const inputPinIds = allPins
    .filter(pin => visible.has(pin.id) && pin.id !== outputPin?.id && pin.role !== "out")
    .map(pin => pin.id);
  if (outputEnabled && inputPinIds.length === 0) {
    errors.push({ message: `${instance.ref}: the multiplier has no enabled input pins.` });
  }
  return {
    outputPinId: outputEnabled ? outputPin!.id : undefined,
    inputPinIds,
    errors
  };
}

/** K in v_out = K * product(v_i). `main` is canonical; `gain` is accepted for older drawings. */
export function multiplyGainRaw(instance: Pick<ComponentInstance, "values">): string {
  return (instance.values.main ?? instance.values.gain ?? "").trim() || "1";
}

/**
 * Read one DC operating point from the Analysis panel.
 * Pin-id spelled keys are canonical; a few spelling aliases keep older workspaces usable.
 * An explicitly stored "0" is a valid operating point and is not treated as missing.
 */
export function multiplyBiasRaw(
  instance: ComponentInstance,
  pinId: string,
  settings: AnalysisPortSelection["smallSignal"]
): string | undefined {
  const source = settings?.[instance.id];
  if (!source) return undefined;
  const pin = resolveComponentPinOptions(instance).find(candidate => candidate.id === pinId);
  const keys = [
    pinId,
    `v:${pinId}`,
    `v_${pinId}`,
    `v${pinId}`,
    `V${pinId}`,
    `bias:${pinId}`,
    `v0_${pinId}`,
    `V0_${pinId}`,
    ...(pin?.label ? [pin.label.toLowerCase(), pin.label] : [])
  ];
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
  }
  return undefined;
}
