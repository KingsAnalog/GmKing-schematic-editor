import {
  amplifierParameters,
  isSingleInputAmplifier,
  singleInputAmplifierCircuitType,
  type AmplifierParameters,
  type BehavioralAmplifier
} from "./amplifierModel";
import type { ComponentInstance } from "./types";

type AmplifierRead = Parameters<typeof amplifierParameters>[1];

export interface SingleInputAmplifierPlan {
  circuitType: BehavioralAmplifier;
  params: AmplifierParameters;
  /** Sign selected by the component's gain polarity setting. */
  sign: "1" | "-1";
}

export function isNonlinearAnalogBuffer(instance: Pick<ComponentInstance, "type" | "variantId">) {
  return instance.type === "analogBuffer" && instance.variantId === "nonlinear";
}

export function nonlinearAnalogBufferDiagnostic(ref: string) {
  return `${ref}: the nonlinear BUF mode needs explicit limit parameters and a specified operating point; use the Linear mode for symbolic analysis and netlist export.`;
}

export function singleInputAmplifierPolarity(instance: Pick<ComponentInstance, "values">): "1" | "-1" {
  return instance.values.gainPolarity === "negative" ? "-1" : "1";
}

export function singleInputAmplifierGainRaw(instance: ComponentInstance) {
  if (instance.type === "analogBuffer") return "1";
  return instance.values.main?.trim() || instance.ref;
}

/**
 * Reuse the existing linear amplifier macro-model. The unit-gain buffer uses a
 * fixed gain of one, while AMP and GM read their main value; polarity is kept
 * separate so analysis and export can apply the same signed gain.
 */
export function singleInputAmplifierParameters(
  instance: ComponentInstance,
  read: AmplifierRead
): SingleInputAmplifierPlan {
  if (!isSingleInputAmplifier(instance.type)) {
    throw new Error(`${instance.ref}: ${instance.type} is not a single-input amplifier.`);
  }
  const circuitType = singleInputAmplifierCircuitType(instance.type);
  const base = {
    ...instance,
    type: circuitType,
    values: { ...instance.values, main: singleInputAmplifierGainRaw(instance) }
  } as ComponentInstance & { type: BehavioralAmplifier };
  return {
    circuitType,
    params: amplifierParameters(base, read),
    sign: singleInputAmplifierPolarity(instance)
  };
}
