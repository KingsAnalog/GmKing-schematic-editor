import { GRID_SIZE, SYMBOL_GRID_SIZE } from "./types";
import type { ComponentInstance } from "./types";

export const CONVERTER_BITS_VALUE_KEY = "bits";
export const DEFAULT_CONVERTER_BITS = "8";
export const CONVERTER_REF_LOW_VALUE_KEY = "vrefLow";
export const CONVERTER_REF_HIGH_VALUE_KEY = "vrefHigh";
export const DEFAULT_CONVERTER_REF_LOW = "0";
export const DEFAULT_CONVERTER_REF_HIGH = "VDD";
export const MAX_CONVERTER_BITS = 32;
export const DEFAULT_QUANTIZER_LEVELS = 4;
export const MAX_EXPLICIT_QUANTIZER_BITS = 5;
export const CONVERTER_CLOCK_PIN_Y = 2 * SYMBOL_GRID_SIZE;
export const CONVERTER_SUPPLY_PIN_Y = 4 * GRID_SIZE;
export const ADC_CLOCK_PIN_X = GRID_SIZE;
export const DAC_CLOCK_PIN_X = -GRID_SIZE;
export const ADC_SUPPLY_PIN_X = 0;
export const DAC_SUPPLY_PIN_X = 0;

export function converterBitsValue(instance: Pick<ComponentInstance, "values">) {
  const raw = (instance.values[CONVERTER_BITS_VALUE_KEY] ?? "").trim();
  if (!raw) return DEFAULT_CONVERTER_BITS;
  return raw;
}

export function converterBitsLabel(bits: unknown) {
  const raw = typeof bits === "string" ? bits.trim() : "";
  if (!raw) return "";
  return /^\d+$/.test(raw) ? `${raw}b` : `${raw} b`;
}

export function converterBitsResolution(bits: unknown) {
  const raw = typeof bits === "string" ? bits.trim() : "";
  if (!raw) {
    return { bits: 8, raw: DEFAULT_CONVERTER_BITS, valid: true as const };
  }
  if (/^[1-9]\d*$/.test(raw)) {
    const value = Number(raw);
    if (Number.isSafeInteger(value) && value <= MAX_CONVERTER_BITS) {
      return { bits: value, raw, valid: true as const };
    }
  }
  return {
    bits: null, raw, valid: false as const,
    message: `Use a positive integer from 1 to ${MAX_CONVERTER_BITS} bits.`
  };
}

export function converterBitCount(instance: Pick<ComponentInstance, "values">) {
  const resolution = converterBitsResolution(converterBitsValue(instance));
  return resolution.valid ? resolution.bits : null;
}

export function converterBusName(bits: unknown) {
  const resolution = converterBitsResolution(typeof bits === "string" ? bits : "");
  if (!resolution.valid) return "D<?>";
  return resolution.bits === 1 ? "D<0>" : `D<${resolution.bits - 1}:0>`;
}

export function converterReferenceValue(
  instance: Pick<ComponentInstance, "values">,
  key: typeof CONVERTER_REF_LOW_VALUE_KEY | typeof CONVERTER_REF_HIGH_VALUE_KEY
) {
  const raw = (instance.values[key] ?? "").trim();
  if (raw) return raw;
  return key === CONVERTER_REF_LOW_VALUE_KEY
    ? DEFAULT_CONVERTER_REF_LOW
    : DEFAULT_CONVERTER_REF_HIGH;
}

export function setConverterReferenceValue(
  instance: ComponentInstance,
  key: typeof CONVERTER_REF_LOW_VALUE_KEY | typeof CONVERTER_REF_HIGH_VALUE_KEY,
  value: string
) {
  if (instance.type !== "adc" && instance.type !== "dac") return { kind: "noop", reason: "unsupported" } as const;
  if (key !== CONVERTER_REF_LOW_VALUE_KEY && key !== CONVERTER_REF_HIGH_VALUE_KEY) {
    return { kind: "noop", reason: "unsupported" } as const;
  }
  const next = value.trim();
  const fallback = key === CONVERTER_REF_LOW_VALUE_KEY ? DEFAULT_CONVERTER_REF_LOW : DEFAULT_CONVERTER_REF_HIGH;
  if (converterReferenceValue(instance, key) === next) return { kind: "noop", reason: "unchanged" } as const;
  if (!next || next === fallback) delete instance.values[key];
  else instance.values[key] = next;
  return { kind: "changed" } as const;
}

export function quantizerLevelCount(bits: unknown) {
  const resolution = converterBitsResolution(bits);
  if (!resolution.valid || resolution.bits > MAX_EXPLICIT_QUANTIZER_BITS) return DEFAULT_QUANTIZER_LEVELS;
  return 2 ** resolution.bits;
}
