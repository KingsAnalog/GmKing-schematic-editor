import {
  AMPLIFIER_PRIMARY_POLE_KEY,
  AMPLIFIER_SECONDARY_POLE_KEY,
  amplifierFields,
  amplifierValueKey,
  isAmplifierPrimaryPoleMode,
  isAmplifierSecondaryPoleMode,
  isBehavioralAmplifier
} from "../amplifierModel";
import { parseEngineeringValue } from "../../shared/engineeringUnits";
import { multiplyBiasRaw, multiplyPlan } from "../multiplyModel";
import type { AnalysisPortSelection, ComponentInstance, NetlistComponent } from "../types";
import { reservedAnalysisSymbol } from "../../shared/analysisSymbols";

export const MOS_SMALL_SIGNAL = { gm: "S", ro: "Ω", gmb: "S", Cgs: "F", Cgd: "F", Cgb: "F", Cdb: "F", Csb: "F" };
export const BJT_SMALL_SIGNAL = { gm: "S", rpi: "Ω", ro: "Ω", Cpi: "F", Cmu: "F" };
export const DIODE_SMALL_SIGNAL = { rd: "Ω", rs: "Ω", Cj: "F", Cd: "F" };

export function smallSignalParameterTex(name: string, ref: string) {
  const device = ref.replace(/[^a-zA-Z0-9]/g, "\\_");
  if (name === "left" || name === "top" || name === "bottom") {
    return "V_{0,\\mathrm{" + name[0].toUpperCase() + name.slice(1) + "}}(\\mathrm{" + device + "})";
  }
  const amplifierTex: Record<string, string> = { gbw: "\\mathrm{GBW}", fp1: "f_{p1}", fp2: "f_{p2}",
    r2: "R_2", c2: "C_2", cout: "C_{out}", vcm: "V_{CM}", rcm: "R_{CM}" };
  if (amplifierTex[name]) return amplifierTex[name] + "\\,(\\mathrm{" + device + "})";
  const index = name === "rpi" ? "\\pi" : name === "Cpi" ? "\\pi" : name === "Cmu" ? "\\mu" : name.slice(1);
  return name[0] + "_{" + index + "," + device + "}";
}

export function smallSignalParameters(
  device: ComponentInstance["type"] | ComponentInstance
): Record<string, string> | undefined {
  const type = typeof device === "string" ? device : device.type;
  if (type === "multiply") {
    if (typeof device === "string") return { left: "V", top: "V", bottom: "V" };
    return Object.fromEntries(multiplyPlan(device).inputPinIds.map(pinId => [pinId, "V"]));
  }
  if (type === "nmos" || type === "pmos") return MOS_SMALL_SIGNAL;
  if (type === "npn" || type === "pnp") return BJT_SMALL_SIGNAL;
  if (type === "diode") return DIODE_SMALL_SIGNAL;
  if (isBehavioralAmplifier(type)) {
    const primaryRaw = typeof device === "string" ? undefined : device.values[AMPLIFIER_PRIMARY_POLE_KEY]?.trim();
    const secondaryRaw = typeof device === "string" ? undefined : device.values[AMPLIFIER_SECONDARY_POLE_KEY]?.trim();
    const primary = primaryRaw && isAmplifierPrimaryPoleMode(primaryRaw) ? primaryRaw : undefined;
    const secondary = secondaryRaw && isAmplifierSecondaryPoleMode(secondaryRaw) ? secondaryRaw : undefined;
    const fields = amplifierFields(type).filter(({ field }) => {
      if (field === "gbw" || field === "fp1") {
        if (!primary) return true;
        return field === primary;
      }
      if (field === "fp2" || field === "r2" || field === "c2") {
        if (!secondary) return true;
        if (secondary === "off") return false;
        if (secondary === "fp2") return field === "fp2";
        return field === "r2" || field === "c2";
      }
      return true;
    });
    return Object.fromEntries(fields.map(({ field, unit }) => [field, unit]));
  }
}

export function isRequiredSmallSignalParameter(name: string) {
  return name === "gm" || name === "rpi" || name === "rd";
}

export function smallSignalSetting(device: ComponentInstance, settings: AnalysisPortSelection["smallSignal"], name: string) {
  if (device.type === "multiply") return multiplyBiasRaw(device, name, settings) ?? "";
  if (isBehavioralAmplifier(device.type)) {
    return settings?.[device.id]?.[name] ?? (device.values[amplifierValueKey(name)]?.trim() || "off");
  }
  return settings?.[device.id]?.[name] ?? (isRequiredSmallSignalParameter(name) || name === "ro" ? "" : "off");
}

export function exactNumber(value: number) {
  const [mantissa, exponent = "0"] = String(value).split("e");
  const [whole, fractional = ""] = mantissa.split(".");
  const power = Number(exponent) - fractional.length;
  const digits = BigInt(whole + fractional);
  return power >= 0 ? String(digits * 10n ** BigInt(power)) : String(digits) + "/" + String(10n ** BigInt(-power));
}

export function smallSignalValue(device: ComponentInstance, settings: AnalysisPortSelection["smallSignal"], name: string, unit: string) {
  const raw = smallSignalSetting(device, settings, name).trim();
  if (raw === "off" && !isRequiredSmallSignalParameter(name)) return null;
  if (!raw) return name + "_" + device.ref.replace(/[^a-zA-Z0-9]/g, "_");
  const value = parseEngineeringValue(raw.replace(/Ω$/, ""), { baseUnit: unit });
  if (value !== null && Number.isFinite(value) && (value > 0 || (value === 0 && unit !== "Ω"))) return exactNumber(value);
  if (value === null && /^[a-zA-Z][a-zA-Z0-9_]*$/.test(raw) && !/^(off|s)$/i.test(raw) && !reservedAnalysisSymbol(raw)) return raw;
  throw new Error(device.ref + "." + name + ": use a valid small-signal value or symbol.");
}

// Current flows from p to n and is controlled by V(cp) − V(cn).
export interface SmallSignalTerm { parameter: string; p: string; n: string; cp: string; cn: string; gain: string; resistance?: string }

export function smallSignalTerms(
  component: NetlistComponent, settings: AnalysisPortSelection["smallSignal"],
  diodeJunction = "@diode:" + component.instance.id
): SmallSignalTerm[] {
  const { instance, pins } = component;
  if (instance.type === "multiply") return [];
  const parameters = smallSignalParameters(instance);
  if (!parameters || isBehavioralAmplifier(instance.type)) return [];
  const terms: SmallSignalTerm[] = [];
  const add = (name: string, p: string, n: string, cp = p, cn = n) => {
    if (p === n || cp === cn) return;
    const unit = parameters[name];
    const value = smallSignalValue(instance, settings, name, unit);
    if (value === null) return;
    const gain = unit === "Ω" ? "1/(" + value + ")" : unit === "F" ? "s*(" + value + ")" : value;
    terms.push({ parameter: name, p, n, cp, cn, gain, resistance: unit === "Ω" ? value : undefined });
  };
  if (instance.type === "diode") {
    const { a, k } = pins;
    if (a === k) return terms;
    add("rs", a, diodeJunction);
    const junction = terms.length ? diodeJunction : a;
    add("rd", junction, k);
    add("Cj", junction, k);
    add("Cd", junction, k);
  } else if ("gmb" in parameters) {
    const { d, g, s } = pins;
    const b = component.def.pins.some(pin => pin.id === "b") ? pins.b : s;
    add("gm", d, s, g, s);
    add("ro", d, s);
    add("gmb", d, s, b, s);
    add("Cgs", g, s);
    add("Cgd", g, d);
    add("Cgb", g, b);
    add("Cdb", d, b);
    add("Csb", s, b);
  } else {
    const { c, b, e } = pins;
    add("gm", c, e, b, e);
    add("ro", c, e);
    add("rpi", b, e);
    add("Cpi", b, e);
    add("Cmu", b, c);
  }
  return terms;
}
