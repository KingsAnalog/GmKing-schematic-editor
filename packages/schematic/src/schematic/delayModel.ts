import { parseEngineeringValue } from "../shared/engineeringUnits";
import { reservedAnalysisSymbol } from "./analysis/analysisSymbols";
import { delayValue, functionBlockTimeDomainForInstance } from "./functionBlockModel";
import type { ComponentInstance } from "./types";

export const DELAY_PADE_ORDER_KEY = "pade";
export const DELAY_PADE_ORDER_OPTIONS = ["off", "1", "2", "3", "4"] as const;
export const DEFAULT_DELAY_PADE_ORDER = "off";

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ZERO = "0";
const ONE = "1";

export interface DelayAnalysisPlan {
  delayRaw: string;
  delay: string;
  padeOrder: number | null;
  numerator?: string[];
  denominator?: string[];
  transfer?: string;
  error?: string;
}

export interface DelayPadeResponse {
  order: number;
  numerator: string[];
  denominator: string[];
  transfer: string;
}

function exactNumber(value: number) {
  const [mantissa, exponent = "0"] = String(value).split("e");
  const [whole, fractional = ""] = mantissa.split(".");
  const power = Number(exponent) - fractional.length;
  const digits = BigInt(whole + fractional);
  return power >= 0 ? String(digits * 10n ** BigInt(power)) : String(digits) + "/" + String(10n ** BigInt(-power));
}

function factorial(value: number): number {
  let result = 1;
  for (let index = 2; index <= value; index += 1) result *= index;
  return result;
}

function gcd(left: number, right: number): number {
  let a = Math.abs(left);
  let b = Math.abs(right);
  while (b) [a, b] = [b, a % b];
  return a || 1;
}

function fraction(numerator: number, denominator: number) {
  const divisor = gcd(numerator, denominator);
  const upper = numerator / divisor;
  const lower = denominator / divisor;
  if (lower === 1) return String(upper);
  return upper + "/" + lower;
}

function padeCoefficient(order: number, power: number) {
  return fraction(
    factorial(2 * order - power) * factorial(order),
    factorial(2 * order) * factorial(power) * factorial(order - power)
  );
}

function mul(left: string, right: string) {
  if (left === ZERO || right === ZERO) return ZERO;
  if (left === ONE) return right;
  if (right === ONE) return left;
  return `(${left})*(${right})`;
}

function term(coefficient: string, delay: string, power: number, negative: boolean) {
  if (coefficient === ZERO) return ZERO;
  const factor = power === 0 ? ONE
    : power === 1 ? `(s)*(${delay})`
      : `(s)^${power}*(${delay})^${power}`;
  const positive = mul(coefficient, factor);
  if (positive === ZERO) return ZERO;
  return negative ? `-(${positive})` : positive;
}

function sumTerms(terms: string[]) {
  const nonZero = terms.filter(value => value !== ZERO);
  if (nonZero.length === 0) return ZERO;
  return nonZero.map((value, index) => index === 0 || value.startsWith("-") ? value : "+" + value).join("");
}

/** Read the explicit Padé selection. Padé is off by default. */
export function delayPadeSetting(instance: Pick<ComponentInstance, "values">): { order: number | null; error?: string } {
  const raw = (
    instance.values[DELAY_PADE_ORDER_KEY]
    ?? instance.values.delayPade
    ?? instance.values.padeOrder
    ?? instance.values.delayPadeOrder
    ?? ""
  ).trim();
  if (!raw || raw === "off" || raw === "false" || raw === "exact") return { order: null };
  const match = /^(?:pade(?:\((\d+)\))?|(\d+))$/i.exec(raw);
  const order = match ? Number(match[1] ?? match[2]) : NaN;
  if (!Number.isInteger(order) || order < 1 || order > 4) {
    return { order: null, error: `Padé order "${raw}" is invalid; choose off or 1 to 4.` };
  }
  return { order };
}

/** Continuous-time delay value in seconds, or an explicit model symbol. */
export function delayTimeValue(instance: Pick<ComponentInstance, "values">): string {
  return delayValue(instance).trim();
}

export function delayDiagnostic(instance: Pick<ComponentInstance, "type" | "ref" | "values">): string | null {
  if (instance.type !== "delay") return `${instance.ref}: ${instance.type} is not a delay block.`;
  if (functionBlockTimeDomainForInstance(instance) !== "continuous") {
    return `${instance.ref}: discrete-time delay is not supported by symbolic analysis or the structural netlist.`;
  }
  const raw = delayTimeValue(instance);
  if (!raw) return `${instance.ref}.delay: enter a delay value.`;
  const numeric = parseEngineeringValue(raw, { baseUnit: "s" });
  if (numeric !== null) {
    if (!Number.isFinite(numeric) || numeric < 0) return `${instance.ref}.delay: delay must be a nonnegative time.`;
    return null;
  }
  if (IDENTIFIER.test(raw) && !reservedAnalysisSymbol(raw)) return null;
  return `${instance.ref}.delay: invalid delay "${raw}"; use a nonnegative time or a symbol.`;
}

export function delayPadeResponse(delay: string, order: number): DelayPadeResponse {
  const numerator: string[] = [];
  const denominator: string[] = [];
  for (let power = 0; power <= order; power += 1) {
    const coefficient = padeCoefficient(order, power);
    numerator.push(term(coefficient, delay, power, power % 2 === 1));
    denominator.push(term(coefficient, delay, power, false));
  }
  return {
    order,
    numerator,
    denominator,
    transfer: `(${sumTerms(numerator)})/(${sumTerms(denominator)})`
  };
}

/** Build the transfer model used by the symbolic solver and the netlist note. */
export function delayAnalysisPlan(instance: ComponentInstance): DelayAnalysisPlan {
  if (instance.type !== "delay") {
    return { delayRaw: "", delay: ZERO, padeOrder: null, error: `${instance.ref}: ${instance.type} is not a delay block.` };
  }
  const diagnostic = delayDiagnostic(instance);
  if (diagnostic) return { delayRaw: delayTimeValue(instance), delay: ZERO, padeOrder: null, error: diagnostic };
  const delayRaw = delayTimeValue(instance);
  const parsed = parseEngineeringValue(delayRaw, { baseUnit: "s" });
  const delay = parsed !== null ? exactNumber(parsed) : delayRaw;
  const pade = delayPadeSetting(instance);
  if (pade.error) return { delayRaw, delay, padeOrder: null, error: `${instance.ref}.${DELAY_PADE_ORDER_KEY}: ${pade.error}` };
  if (pade.order === null) {
    return {
      delayRaw,
      delay,
      padeOrder: null,
      transfer: parsed === 0 ? ONE : `exp(-s*(${delay}))`
    };
  }
  if (parsed === 0) {
    return { delayRaw, delay, padeOrder: pade.order, numerator: [ONE], denominator: [ONE], transfer: ONE };
  }
  const response = delayPadeResponse(delay, pade.order);
  return {
    delayRaw,
    delay,
    padeOrder: pade.order,
    numerator: response.numerator,
    denominator: response.denominator,
    transfer: response.transfer
  };
}

export function delayPadeNote(instance: ComponentInstance): string | null {
  const plan = delayAnalysisPlan(instance);
  if (!plan.padeOrder || plan.error) return null;
  return `${instance.ref}: Padé(${plan.padeOrder}) approximation of delay ${plan.delayRaw}.`;
}

/** Exact small-signal response of a pure continuous-time delay at a frequency. */
export function delayExactFrequencyResponse(delaySeconds: number, frequencyHz: number) {
  const phaseRadians = -2 * Math.PI * frequencyHz * delaySeconds;
  return {
    real: Math.cos(phaseRadians),
    imaginary: Math.sin(phaseRadians),
    magnitude: 1,
    phaseRadians,
    phaseDegrees: phaseRadians * 180 / Math.PI
  };
}
