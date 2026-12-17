import { resolveComponentDef, resolveComponentPinOptions } from "./catalog";
import { componentPinMode } from "./pinConfigurationModel";
import type { ComponentInstance } from "./types";

export interface SumTerm {
  pinId: string;
  sign: "1" | "-1";
}

export interface SumPlan {
  outputPinId?: string;
  terms: SumTerm[];
  errors: string[];
}

/** Read the effective SUM pin roles, ignoring disabled pins. */
export function sumPlan(instance: ComponentInstance): SumPlan {
  const errors: string[] = [];
  if (instance.type !== "plus") {
    return { terms: [], errors: [`${instance.ref}: ${instance.type} is not a SUM block.`] };
  }
  const visible = new Set(resolveComponentDef(instance).pins.map(pin => pin.id));
  const allPins = resolveComponentPinOptions(instance);
  const outputPin = allPins.find(pin => componentPinMode(instance, pin.id) === "output");
  if (!outputPin) {
    errors.push(`${instance.ref}: no SUM output pin is configured.`);
  } else if (!visible.has(outputPin.id)) {
    errors.push(`${instance.ref}: the SUM output pin ${outputPin.label} is disabled; enable it or choose another output pin.`);
  }
  const outputEnabled = !!outputPin && visible.has(outputPin.id);
  const terms: SumTerm[] = allPins.flatMap(pin => {
    if (!visible.has(pin.id) || pin.id === outputPin?.id) return [];
    const mode = componentPinMode(instance, pin.id);
    return mode === "positive" || mode === "negative"
      ? [{ pinId: pin.id, sign: (mode === "positive" ? "1" : "-1") as SumTerm["sign"] }]
      : [];
  });
  if (outputEnabled && terms.length === 0) {
    errors.push(`${instance.ref}: the SUM has no enabled input pins.`);
  }
  return { outputPinId: outputEnabled ? outputPin!.id : undefined, terms, errors };
}
