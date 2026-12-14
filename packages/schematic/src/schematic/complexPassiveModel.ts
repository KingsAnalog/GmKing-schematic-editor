import { parseEngineeringValue } from "../shared/engineeringUnits";
import type { ComponentInstance, ComponentType } from "./types";

const FIELDS = ["real", "imaginary", "frequency"] as const;
type Field = (typeof FIELDS)[number];
type Element = "rval" | "lval" | "cval";

export function isComplexPassive(type: ComponentType): type is "impedance" | "admittance" {
  return type === "impedance" || type === "admittance";
}

export function complexPassiveFields(type: "impedance" | "admittance") {
  const z = type === "impedance";
  const entries = z
    ? [["parameter.impedanceReal", "Impedance real part", "ZRE"], ["parameter.impedanceImaginary", "Impedance imaginary part", "ZIM"]]
    : [["parameter.admittanceReal", "Admittance real part", "YRE"], ["parameter.admittanceImaginary", "Admittance imaginary part", "YIM"]];
  return FIELDS.map((field, index) => {
    const [labelKey, label, placeholder] = entries[index] ?? ["parameter.referenceFrequency", "Frequency", "2.4G"];
    return { field, key: "complex:" + field, labelKey, label, placeholder, unit: field === "frequency" ? "Hz" : z ? "Ω" : "S" };
  });
}

export const COMPLEX_PASSIVE_VALUE_KEYS = FIELDS.map(field => "complex:" + field);

export function complexPassiveInput(instance: ComponentInstance, field: Field) {
  const explicit = instance.values["complex:" + field];
  if (explicit?.trim()) return explicit.trim();
  // Existing single-value devices were purely real.
  if (instance.values.main?.trim()) {
    if (field === "real") return instance.values.main.trim();
    if (field === "imaginary") return "0";
  }
  return "";
}

const symbol = /^([+-]?)([A-Za-z_][A-Za-z_0-9]*)$/;
const angularFrequencyFactor = String(2 * Math.PI);
const literal = (value: number) => String(Number(value.toPrecision(15)));

export function complexPassiveEquivalent(
  instance: ComponentInstance,
  parameter: (name: string, defaultValue: string) => string = name => name
) {
  const z = instance.type === "impedance";
  const type = z ? "impedance" : "admittance";
  const defaults: Record<Field, string> = { real: z ? "50" : "0.02", imaginary: z ? "1" : "0.001", frequency: "2.4e9" };
  const fields = complexPassiveFields(type);
  const read = (field: Field) => {
    const def = fields.find(entry => entry.field === field)!;
    const raw = complexPassiveInput(instance, field) || def.placeholder;
    const number = parseEngineeringValue(raw.replace(/Ω$/, ""), { baseUnit: def.unit });
    if (number !== null && Number.isFinite(number) && (field !== "frequency" || number > 0)) {
      return { number, negative: number < 0, magnitude: literal(Math.abs(number)) };
    }
    const match = symbol.exec(raw);
    if (match && (field !== "frequency" || match[1] !== "-")) {
      return { number: undefined, negative: match[1] === "-", magnitude: parameter(match[2], defaults[field]) };
    }
    throw new Error(`${instance.ref}: invalid ${def.label.toLowerCase()} "${raw}".`);
  };

  const real = read("real");
  const imaginary = read("imaginary");
  const frequency = imaginary.number === 0 ? null : read("frequency");
  const params: Partial<Record<Element, string>> = {};
  if (real.number !== 0) {
    const signedReal = (real.negative ? "-" : "") + real.magnitude;
    params.rval = z ? signedReal : real.number === undefined ? "1/(" + signedReal + ")" : literal(1 / real.number);
  }
  if (frequency) {
    const angular = `(${angularFrequencyFactor}*${frequency.magnitude})`;
    const element = z === imaginary.negative ? "cval" : "lval";
    // Z: +jωL or −j/(ωC) in series. Y: +jωC or −j/(ωL) in parallel.
    const direct = !imaginary.negative;
    const f = frequency.number;
    const reactance = imaginary.number === undefined ? undefined : Math.abs(imaginary.number);
    params[element] = f !== undefined && reactance !== undefined
      ? literal(direct ? reactance / (2 * Math.PI * f) : 1 / (2 * Math.PI * f * reactance))
      : direct ? `${imaginary.magnitude}/${angular}` : `1/(${angular}*${imaginary.magnitude})`;
  }
  if (Object.values(params).some(value => value === "0" || value === "Infinity" || value === "-Infinity")) {
    throw new Error(`${instance.ref}: equivalent RLC value is out of numeric range.`);
  }
  return { series: z, params };
}
