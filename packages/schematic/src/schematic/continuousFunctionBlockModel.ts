import {
  functionBlockGain,
  functionBlockTimeDomainForInstance,
  isFunctionBlockType,
  type FilterKind
} from "./functionBlockModel";
import { DEFAULT_DELAY_PADE_ORDER, DELAY_PADE_ORDER_KEY, DELAY_PADE_ORDER_OPTIONS } from "./delayModel";
import type { ComponentInstance, ComponentType } from "./types";

export const FUNCTION_BLOCK_LEAK_FREQUENCY_KEY = "leak";
export const DIFFERENTIATOR_HIGH_FREQUENCY_KEY = "fh";
export const FILTER_F0_VALUE_KEY = "f0";
export const FILTER_Q_VALUE_KEY = "q";

export const DEFAULT_FUNCTION_BLOCK_LEAK_FREQUENCY = "0";
export const DEFAULT_DIFFERENTIATOR_HIGH_FREQUENCY = "1G";
export const DEFAULT_FILTER_F0 = "1k";
export const DEFAULT_FILTER_Q = "0.7071";

const TWO_PI = "6.283185307179586";
const ZERO = "0";
const ONE = "1";

export type ContinuousFunctionBlockType = Extract<ComponentType, "integrator" | "differentiator" | "filter">;

export function isContinuousFunctionBlockType(type: ComponentType): type is ContinuousFunctionBlockType {
  return type === "integrator" || type === "differentiator" || type === "filter";
}

export function functionBlockFieldKeys(type: ComponentType): readonly string[] {
  if (type === "integrator") return ["gain", FUNCTION_BLOCK_LEAK_FREQUENCY_KEY];
  if (type === "differentiator") return ["gain", DIFFERENTIATOR_HIGH_FREQUENCY_KEY];
  if (type === "filter") return ["gain", FILTER_F0_VALUE_KEY, FILTER_Q_VALUE_KEY];
  if (type === "delay") return [DELAY_PADE_ORDER_KEY];
  return [];
}

export function functionBlockFieldValue(instance: Pick<ComponentInstance, "values">, key: string) {
  const stored = instance.values[key]?.trim();
  if (key === "gain") return stored || functionBlockGain(instance);
  if (key === FUNCTION_BLOCK_LEAK_FREQUENCY_KEY) return stored || DEFAULT_FUNCTION_BLOCK_LEAK_FREQUENCY;
  if (key === DIFFERENTIATOR_HIGH_FREQUENCY_KEY) return stored || DEFAULT_DIFFERENTIATOR_HIGH_FREQUENCY;
  if (key === FILTER_F0_VALUE_KEY) return stored || DEFAULT_FILTER_F0;
  if (key === FILTER_Q_VALUE_KEY) return stored || DEFAULT_FILTER_Q;
  if (key === DELAY_PADE_ORDER_KEY) {
    const raw = instance.values[DELAY_PADE_ORDER_KEY]?.trim();
    return raw && (DELAY_PADE_ORDER_OPTIONS as readonly string[]).includes(raw) ? raw : DEFAULT_DELAY_PADE_ORDER;
  }
  return stored || "";
}

export function isFunctionBlockFieldKey(key: string) {
  return key === "gain"
    || key === FUNCTION_BLOCK_LEAK_FREQUENCY_KEY
    || key === DIFFERENTIATOR_HIGH_FREQUENCY_KEY
    || key === FILTER_F0_VALUE_KEY
    || key === FILTER_Q_VALUE_KEY
    || key === DELAY_PADE_ORDER_KEY;
}

export function setFunctionBlockField(instance: ComponentInstance, key: string, value: string) {
  if (!isFunctionBlockType(instance.type)
    || !functionBlockFieldKeys(instance.type).includes(key)
    || typeof value !== "string" || value.length > 128 || /[\r\n]/.test(value)) {
    return { kind: "noop", reason: "invalid-value" } as const;
  }
  const next = value.trim();
  if (functionBlockFieldValue(instance, key) === next) return { kind: "noop", reason: "unchanged" } as const;
  if (next) instance.values[key] = next;
  else delete instance.values[key];
  return { kind: "changed" } as const;
}

export function continuousFunctionBlockDiagnostic(instance: Pick<ComponentInstance, "type" | "ref" | "values">): string | null {
  if (!isContinuousFunctionBlockType(instance.type)) {
    return `${instance.ref}: ${instance.type} has no continuous-time transfer model.`;
  }
  if (functionBlockTimeDomainForInstance(instance) !== "continuous") {
    return `${instance.ref}: discrete-time ${instance.type} is not supported by symbolic analysis or the structural netlist.`;
  }
  return null;
}

export interface ContinuousFunctionBlockValues {
  gain: string;
  [FUNCTION_BLOCK_LEAK_FREQUENCY_KEY]?: string;
  [DIFFERENTIATOR_HIGH_FREQUENCY_KEY]?: string;
  [FILTER_F0_VALUE_KEY]?: string;
  [FILTER_Q_VALUE_KEY]?: string;
}

export interface ContinuousFunctionBlockResponse {
  order: 1 | 2;
  /** Ascending powers of s: [n0, n1, ...]. */
  numerator: string[];
  /** Ascending powers of s: [d0, d1, ...]. */
  denominator: string[];
  transfer: string;
}

export function continuousFunctionBlockResponse(
  type: ContinuousFunctionBlockType,
  filterKind: FilterKind,
  values: ContinuousFunctionBlockValues
): ContinuousFunctionBlockResponse {
  let numerator: string[];
  let denominator: string[];
  let order: 1 | 2;
  if (type === "integrator") {
    order = 1;
    const leak = values[FUNCTION_BLOCK_LEAK_FREQUENCY_KEY]?.trim() || DEFAULT_FUNCTION_BLOCK_LEAK_FREQUENCY;
    const a = leak === ZERO || leak === "" ? ZERO : mul(TWO_PI, leak);
    numerator = [values.gain];
    denominator = [a, ONE];
  } else if (type === "differentiator") {
    order = 1;
    const frequency = values[DIFFERENTIATOR_HIGH_FREQUENCY_KEY]?.trim() || DEFAULT_DIFFERENTIATOR_HIGH_FREQUENCY;
    const wh = mul(TWO_PI, frequency);
    numerator = [ZERO, mul(values.gain, wh)];
    denominator = [wh, ONE];
  } else {
    order = 2;
    const frequency = values[FILTER_F0_VALUE_KEY]?.trim() || DEFAULT_FILTER_F0;
    const q = values[FILTER_Q_VALUE_KEY]?.trim() || DEFAULT_FILTER_Q;
    const w0 = mul(TWO_PI, frequency);
    const a0 = mul(w0, w0);
    const a1 = div(w0, q);
    denominator = [a0, a1, ONE];
    if (filterKind === "lowpass") numerator = [mul(values.gain, a0), ZERO, ZERO];
    else if (filterKind === "highpass") numerator = [ZERO, ZERO, values.gain];
    else if (filterKind === "bandpass") numerator = [ZERO, mul(values.gain, a1), ZERO];
    else numerator = [mul(values.gain, a0), ZERO, values.gain];
  }
  return {
    order,
    numerator,
    denominator,
    transfer: `(${polynomial(numerator)})/(${polynomial(denominator)})`
  };
}

export type ContinuousFunctionBlockElement =
  | { kind: "r"; name: string; p: string; n: string; value: string }
  | { kind: "c"; name: string; p: string; n: string; value: string }
  | { kind: "e"; name: string; p: string; n: string; cp: string; cn: string; value: string }
  | { kind: "g"; name: string; p: string; n: string; cp: string; cn: string; value: string };

/**
 * Controllable canonical realization using only ideal controlled sources and
 * unit capacitors. Node 0 is the analysis/global ground used by the block's
 * single-ended input and output pins.
 */
export function continuousFunctionBlockCircuit(response: ContinuousFunctionBlockResponse): ContinuousFunctionBlockElement[] {
  const order = response.order;
  const a = response.denominator.slice(0, order);
  const b = Array.from({ length: order + 1 }, (_, index) => response.numerator[index] ?? ZERO);
  const states = Array.from({ length: order }, (_, index) => `x${index + 1}`);
  const elements: ContinuousFunctionBlockElement[] = [];
  states.forEach((node, index) => {
    elements.push({ kind: "c", name: `c${index + 1}`, p: node, n: ZERO, value: ONE });
  });
  for (let index = 0; index < order - 1; index += 1) {
    elements.push({
      kind: "g", name: `g${index + 1}`, p: ZERO, n: states[index], cp: states[index + 1], cn: ZERO, value: ONE
    });
  }
  elements.push({
    kind: "g", name: "gu", p: ZERO, n: states[order - 1], cp: "in", cn: ZERO, value: ONE
  });
  for (let index = 0; index < order; index += 1) {
    if (a[index] === ZERO) continue;
    elements.push({
      kind: "g", name: `ga${index + 1}`, p: states[order - 1], n: ZERO, cp: states[index], cn: ZERO, value: a[index]
    });
  }
  const lead = b[order];
  const terms: Array<{ cp: string; value: string }> = [];
  if (lead !== ZERO) terms.push({ cp: "in", value: lead });
  for (let index = 0; index < order; index += 1) {
    const coefficient = lead === ZERO ? b[index] : sub(b[index], mul(lead, a[index]));
    if (coefficient !== ZERO) terms.push({ cp: states[index], value: coefficient });
  }
  if (terms.length === 0) {
    elements.push({ kind: "e", name: "e1", p: "out", n: ZERO, cp: "in", cn: ZERO, value: ZERO });
    return elements;
  }
  let previous = "out";
  terms.forEach((term, index) => {
    const next = index === terms.length - 1 ? ZERO : `y${index + 1}`;
    elements.push({
      kind: "e", name: `e${index + 1}`, p: previous, n: next, cp: term.cp, cn: ZERO, value: term.value
    });
    previous = next;
  });
  return elements;
}

function polynomial(coefficients: readonly string[]) {
  const terms = coefficients.flatMap((coefficient, index) => {
    if (coefficient === ZERO) return [];
    if (index === 0) return [coefficient];
    const variable = index === 1 ? "s" : `s^${index}`;
    if (coefficient === ONE) return [variable];
    if (coefficient === "-1") return [`-${variable}`];
    return [`(${coefficient})*${variable}`];
  });
  if (terms.length === 0) return ZERO;
  return terms.map((term, index) => index === 0 || term.startsWith("-") ? term : `+${term}`).join("");
}

function sub(left: string, right: string) {
  if (right === ZERO) return left;
  if (left === ZERO) return neg(right);
  if (left === right) return ZERO;
  return `(${left})-(${right})`;
}

function neg(value: string) {
  if (value === ZERO) return ZERO;
  return `-(${value})`;
}

function mul(left: string, right: string) {
  if (left === ZERO || right === ZERO) return ZERO;
  if (left === ONE) return right;
  if (right === ONE) return left;
  return `(${left})*(${right})`;
}

function div(left: string, right: string) {
  if (left === ZERO) return ZERO;
  if (right === ONE) return left;
  return `(${left})/(${right})`;
}
