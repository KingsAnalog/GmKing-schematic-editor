import { parseEngineeringValue } from "../shared/engineeringUnits";
import type { ComponentInstance, ComponentType } from "./types";

const AMPLIFIERS = ["opAmp", "ota", "diffAmp", "diffOta"] as const;
export type BehavioralAmplifier = typeof AMPLIFIERS[number];
export function isBehavioralAmplifier(type: ComponentType): type is BehavioralAmplifier {
  return (AMPLIFIERS as readonly string[]).includes(type);
}
const SINGLE_INPUT_AMPLIFIERS = ["analogBuffer", "amp", "gm"] as const;
export type SingleInputAmplifierType = typeof SINGLE_INPUT_AMPLIFIERS[number];
export function isSingleInputAmplifier(type: ComponentType): type is SingleInputAmplifierType {
  return (SINGLE_INPUT_AMPLIFIERS as readonly string[]).includes(type);
}
export function singleInputAmplifierCircuitType(type: SingleInputAmplifierType): BehavioralAmplifier {
  return type === "gm" ? "ota" : "opAmp";
}
export function singleInputAmplifierFields(type: SingleInputAmplifierType) {
  return amplifierFields(singleInputAmplifierCircuitType(type), false);
}
export const isCurrentAmplifier = (type: BehavioralAmplifier) => type === "ota" || type === "diffOta";
export const isDifferentialAmplifier = (type: BehavioralAmplifier) => type === "diffAmp" || type === "diffOta";
export const amplifierValueKey = (field: string) => "amp:" + field;

export const AMPLIFIER_PRIMARY_POLE_KEY = "amp:primaryPole";
export const AMPLIFIER_SECONDARY_POLE_KEY = "amp:secondaryPole";
export const AMPLIFIER_PRIMARY_POLE_MODES = ["off", "gbw", "fp1"] as const;
export const AMPLIFIER_SECONDARY_POLE_MODES = ["off", "fp2", "rc"] as const;
export type AmplifierPrimaryPoleMode = typeof AMPLIFIER_PRIMARY_POLE_MODES[number];
export type AmplifierSecondaryPoleMode = typeof AMPLIFIER_SECONDARY_POLE_MODES[number];

export function isAmplifierPrimaryPoleMode(value: string): value is AmplifierPrimaryPoleMode {
  return (AMPLIFIER_PRIMARY_POLE_MODES as readonly string[]).includes(value);
}

export function isAmplifierSecondaryPoleMode(value: string): value is AmplifierSecondaryPoleMode {
  return (AMPLIFIER_SECONDARY_POLE_MODES as readonly string[]).includes(value);
}

export interface AmplifierPoleModes {
  primary: AmplifierPrimaryPoleMode;
  secondary: AmplifierSecondaryPoleMode;
  errors: string[];
}

function amplifierEffectiveField(
  instance: Pick<ComponentInstance, "values">, field: string, overrides?: Record<string, string>
) {
  const override = overrides?.[field]?.trim();
  return override !== undefined ? override : instance.values[amplifierValueKey(field)]?.trim();
}

function amplifierFieldPresent(
  instance: Pick<ComponentInstance, "values">, field: string, overrides?: Record<string, string>
) {
  const raw = amplifierEffectiveField(instance, field, overrides);
  return raw !== undefined && raw !== "" && raw !== "off";
}

/** Infer missing legacy mode keys from filled fields; explicit mode keys remain the source of truth. */
export function amplifierPoleModes(
  instance: Pick<ComponentInstance, "values" | "ref">, overrides?: Record<string, string>
): AmplifierPoleModes {
  const errors: string[] = [];
  const primaryRaw = instance.values[AMPLIFIER_PRIMARY_POLE_KEY]?.trim();
  const gbw = amplifierFieldPresent(instance, "gbw", overrides);
  const fp1 = amplifierFieldPresent(instance, "fp1", overrides);
  let primary: AmplifierPrimaryPoleMode;
  if (primaryRaw) {
    if (!isAmplifierPrimaryPoleMode(primaryRaw)) {
      errors.push(`${instance.ref}: invalid dominant-pole mode "${primaryRaw}"; use off, gbw, or fp1.`);
      primary = "off";
    } else primary = primaryRaw;
  } else if (gbw && fp1) {
    errors.push(`${instance.ref}: Set GBW or the dominant pole, one at a time.`);
    primary = "gbw";
  } else primary = gbw ? "gbw" : fp1 ? "fp1" : "off";

  const secondaryRaw = instance.values[AMPLIFIER_SECONDARY_POLE_KEY]?.trim();
  const fp2 = amplifierFieldPresent(instance, "fp2", overrides);
  const r2 = amplifierFieldPresent(instance, "r2", overrides);
  const c2 = amplifierFieldPresent(instance, "c2", overrides);
  let secondary: AmplifierSecondaryPoleMode;
  if (secondaryRaw) {
    if (!isAmplifierSecondaryPoleMode(secondaryRaw)) {
      errors.push(`${instance.ref}: invalid second-pole mode "${secondaryRaw}"; use off, fp2, or rc.`);
      secondary = "off";
    } else secondary = secondaryRaw;
  } else if (fp2 && (r2 || c2)) {
    errors.push(`${instance.ref}: Set the second pole as a frequency or as R and C, one at a time.`);
    secondary = "fp2";
  } else secondary = fp2 ? "fp2" : r2 || c2 ? "rc" : "off";
  return { primary, secondary, errors };
}

export function isDbGainAmplifier(type: ComponentType): type is "opAmp" | "diffAmp" {
  return type === "opAmp" || type === "diffAmp";
}

export function isAmplifierGainSymbol(raw: string) {
  const text = raw.trim();
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(text) && !/^(?:off|db)$/i.test(text);
}

function compactNumber(value: number) {
  return Number(value.toPrecision(12)).toString();
}

export function amplifierGainDisplay(raw: string) {
  const value = raw.trim();
  if (!value) return { value: "", inverting: false, symbolic: false };
  if (isAmplifierGainSymbol(value)) return { value, inverting: false, symbolic: true };
  const linear = parseEngineeringValue(value);
  if (linear === null || !Number.isFinite(linear)) return { value, inverting: false, symbolic: false };
  if (linear === 0) return { value: "-∞", inverting: false, symbolic: false };
  return {
    value: compactNumber(20 * Math.log10(Math.abs(linear))),
    inverting: linear < 0,
    symbolic: false
  };
}

/** Convert a dB property edit back to the linear numeric main value stored in the document. */
export function amplifierGainValueFromDb(raw: string, previous: string | undefined): string | null {
  let text = raw.trim();
  if (!text) return "";
  text = text.replace(/\s*dB$/i, "").trim();
  const db = parseEngineeringValue(text);
  if (db !== null && Number.isFinite(db)) {
    const linear = 10 ** (db / 20);
    if (!Number.isFinite(linear)) return null;
    const prior = previous?.trim() ?? "";
    const priorNumeric = prior && !isAmplifierGainSymbol(prior) ? parseEngineeringValue(prior) : null;
    const signed = priorNumeric !== null && priorNumeric < 0 ? -linear : linear;
    return compactNumber(signed);
  }
  if (isAmplifierGainSymbol(text)) return text;
  return null;
}

const linearFields = {
  rin: ["Input resistance", "Ω", "1G"],
  ro: ["Output resistance", "Ω", "100"],
  gbw: ["GBW", "Hz", "1M"],
  fp1: ["Dominant pole", "Hz", "10"],
  fp2: ["Second pole", "Hz", "10M"],
  r2: ["Second-pole resistance", "Ω", "1k"],
  c2: ["Second-pole capacitance", "F", "1p"],
  cout: ["Output capacitance", "F", "1p"],
  vcm: ["Output common-mode voltage", "V", "0.5"],
  rcm: ["Common-mode control resistance", "Ω", "1k"]
} as const;
const transientFields = {
  slew: ["Slew rate", "V/s", "1M"],
  headroom: ["Output swing headroom", "V", "0.1"]
} as const;

type Field = keyof typeof linearFields | keyof typeof transientFields;
export type AmplifierParameters = Partial<Record<Field, string>> & { gain: string };

export function amplifierFields(type: BehavioralAmplifier, transient = false) {
  const fields: { field: Field; label: string; unit: string; fallback: string }[] = [];
  for (const [key, [label, unit, fallback]] of Object.entries(linearFields)) {
    const field = key as Field;
    if (field === "vcm" && !isDifferentialAmplifier(type) || field === "rcm" && type !== "diffOta") continue;
    fields.push({ field, label, unit, fallback });
  }
  if (transient) for (const [key, [label, unit, fallback]] of Object.entries(transientFields)) {
    fields.push({ field: key as Field, label, unit: key === "slew" && isCurrentAmplifier(type) ? "A/s" : unit, fallback });
  }
  return fields;
}

export function validAmplifierField(instance: ComponentInstance, key: string) {
  const fields = isBehavioralAmplifier(instance.type)
    ? amplifierFields(instance.type, true)
    : isSingleInputAmplifier(instance.type)
      ? singleInputAmplifierFields(instance.type)
      : [];
  return fields.some(({ field }) => amplifierValueKey(field) === key)
    || (fields.length > 0 && (key === AMPLIFIER_PRIMARY_POLE_KEY || key === AMPLIFIER_SECONDARY_POLE_KEY));
}

export function setAmplifierField(instance: ComponentInstance, key: string, value: string) {
  if (!validAmplifierField(instance, key) || typeof value !== "string" || value.trim().length > 128) {
    return { kind: "noop", reason: "invalid-value" } as const;
  }
  const next = value.trim();
  if (key === AMPLIFIER_PRIMARY_POLE_KEY && !isAmplifierPrimaryPoleMode(next)) {
    return { kind: "noop", reason: "invalid-value" } as const;
  }
  if (key === AMPLIFIER_SECONDARY_POLE_KEY && !isAmplifierSecondaryPoleMode(next)) {
    return { kind: "noop", reason: "invalid-value" } as const;
  }
  if ((instance.values[key] ?? "") === next) return { kind: "noop", reason: "unchanged" } as const;
  if (next) instance.values[key] = next;
  else delete instance.values[key];
  return { kind: "changed" } as const;
}

type ParameterInput = { field: Field | "gain"; raw: string; unit: string; fallback: string };
export function amplifierParameters(
  instance: ComponentInstance & { type: BehavioralAmplifier },
  read: (input: ParameterInput) => string,
  overrides?: Record<string, string>,
  transient = false
): AmplifierParameters {
  const current = isCurrentAmplifier(instance.type);
  const rawGain = instance.values.main?.trim() || instance.ref;
  const params: AmplifierParameters = { gain: read({ field: "gain", raw: rawGain, unit: current ? "S" : "", fallback: current ? "1m" : "100k" }) };
  const fail = (message: string): never => { throw new Error(instance.ref + ": " + message); };
  const modes = amplifierPoleModes(instance, overrides);
  if (modes.errors.length > 0) throw new Error(modes.errors[0]);
  const metadata = new Map(amplifierFields(instance.type, transient).map(field => [field.field, field]));
  const valueFor = (field: string) => {
    const override = overrides?.[field]?.trim();
    return {
      raw: override !== undefined ? override : instance.values[amplifierValueKey(field)]?.trim(),
      overridden: override !== undefined
    };
  };
  const readField = (field: Field, raw: string) => {
    const meta = metadata.get(field);
    if (!meta) throw new Error(`${instance.ref}: unsupported amplifier field ${field}.`);
    return read({ field, raw, unit: meta.unit, fallback: meta.fallback });
  };
  const include = (field: Field) => {
    const { raw, overridden } = valueFor(field);
    if (raw === undefined || raw === "off" || (raw === "" && !overridden)) return;
    params[field] = readField(field, raw);
  };
  const required = (field: Field, missing: string) => {
    const { raw, overridden } = valueFor(field);
    if (overridden && raw === "off") return undefined;
    if (raw === undefined || raw === "" || raw === "off") fail(missing);
    return readField(field, raw!);
  };
  const poleFields = new Set<Field>(["gbw", "fp1", "fp2", "r2", "c2"]);
  for (const field of metadata.keys()) {
    if (!poleFields.has(field)) include(field);
  }
  if (modes.primary === "gbw") {
    const value = required("gbw", "Set GBW for the selected dominant-pole mode.");
    if (value !== undefined) params.gbw = value;
  } else if (modes.primary === "fp1") {
    const value = required("fp1", "Set the dominant pole frequency for the selected dominant-pole mode.");
    if (value !== undefined) params.fp1 = value;
  }
  if (modes.secondary === "fp2") {
    const value = required("fp2", "Set the second-pole frequency for the selected second-pole mode.");
    if (value !== undefined) params.fp2 = value;
  } else if (modes.secondary === "rc") {
    const r2OverrideOff = overrides?.r2?.trim() === "off";
    const c2OverrideOff = overrides?.c2?.trim() === "off";
    const r2 = valueFor("r2");
    const c2 = valueFor("c2");
    if (!(r2OverrideOff && c2OverrideOff) && !(r2.raw === "off" && c2.raw === "off")) {
      const r2Value = required("r2", "Set both second-pole R and C.");
      const c2Value = required("c2", "Set both second-pole R and C.");
      if (r2Value === undefined || c2Value === undefined) fail("Set both second-pole R and C.");
      params.r2 = r2Value;
      params.c2 = c2Value;
    }
  }
  if (params.gbw !== undefined && params.fp1 !== undefined) fail("Set GBW or the dominant pole, one at a time.");
  if (params.gbw !== undefined && current && params.ro === undefined) fail("OTA GBW requires a finite output resistance.");
  if ((params.r2 === undefined) !== (params.c2 === undefined)) fail("Set both second-pole R and C.");
  if (params.fp2 !== undefined && params.r2 !== undefined) fail("Set the second pole as a frequency or as R and C, one at a time.");
  const poles = Number(params.gbw !== undefined || params.fp1 !== undefined)
    + Number(params.fp2 !== undefined || params.r2 !== undefined) + Number(params.cout !== undefined && (current || params.ro !== undefined));
  if (poles > 2) fail("At most two poles per amplifier. Remove the internal second pole or the output capacitance.");
  if (params.slew !== undefined && params.gbw === undefined && params.fp1 === undefined) fail("Slew rate needs a dominant pole (GBW or frequency).");
  if (params.rcm !== undefined && params.vcm === undefined) fail("Set VCM to enable the common-mode control resistance.");
  if (params.headroom !== undefined && isDifferentialAmplifier(instance.type) && params.vcm === undefined) {
    fail("Differential output swing limits require VCM.");
  }
  return params;
}

export function amplifierNumber(raw: string, unit: string) {
  const text = raw.replace(/meg(?=$|Hz$)/i, "M");
  return unit.endsWith("/s") ? parseEngineeringValue(text.endsWith(unit) ? text.slice(0, -unit.length) : text)
    : parseEngineeringValue(text.replace(/Ω$/, ""), { baseUnit: unit });
}

export function validAmplifierNumber(field: ParameterInput["field"], value: number) {
  return Number.isFinite(value) && (field === "gain" || field === "vcm" || (field === "headroom" ? value >= 0 : value > 0));
}

type Ports = { inp: string; inn: string; outp: string; outn: string; vdd: string; vss: string };
export type AmplifierElement =
  | { kind: "r" | "c" | "dc"; name: string; p: string; n: string; value: string }
  | { kind: "e" | "g"; name: string; p: string; n: string; cp: string; cn: string; value: string; offset?: string; limit?: string }
  | { kind: "slew"; name: string; p: string; n: string; cp: string; cn: string; value: string; limit: string }
  | { kind: "clamp"; name: string; p: string; n: string; value: string };

export function amplifierCircuit(type: BehavioralAmplifier, params: AmplifierParameters, ports: Ports, internal: (name: string) => string) {
  const { inp, inn, outp, outn, vss } = ports;
  const { gain, rin, ro, gbw, fp1, fp2, r2, c2, cout, vcm, rcm, slew, headroom } = params;
  const diff = isDifferentialAmplifier(type);
  const current = isCurrentAmplifier(type);
  const elements: AmplifierElement[] = [];
  const element = (kind: "r" | "c" | "dc", name: string, p: string, n: string, value: string) =>
    elements.push({ kind, name, p, n, value });
  const controlled = (kind: "e" | "g", name: string, p: string, n: string, cp: string, cn: string, value: string,
    offset?: string, limit?: string) => elements.push({ kind, name, p, n, cp, cn, value, offset, limit });
  if (rin !== undefined) element("r", "in", inp, inn, rin);
  const poleTau = (frequency: string) => "1/(6.283185307179586*(" + frequency + "))";
  const primary = fp1 !== undefined ? poleTau(fp1) : gbw !== undefined
    ? "(abs(" + gain + ")" + (current ? "*(" + ro + ")" : "") + ")*(" + poleTau(gbw) + ")" : undefined;
  const secondary = fp2 !== undefined ? poleTau(fp2) : r2 !== undefined ? "(" + r2 + ")*(" + c2 + ")" : undefined;
  let cp = inp;
  let cn = inn;
  let drive = gain;
  for (const [name, tau] of [["p1", primary], ["p2", secondary]] as const) {
    if (tau === undefined) continue;
    const state = internal(name);
    if (name === "p1" && slew !== undefined) {
      elements.push({ kind: "slew", name, p: state, n: vss, cp, cn, value: drive, limit: "(" + slew + ")*(" + tau + ")" });
    } else {
      element("r", name, state, vss, "1");
      controlled("g", name, vss, state, cp, cn, drive);
    }
    element("c", name, state, vss, tau);
    cp = state;
    cn = vss;
    drive = "1";
  }
  if (cout !== undefined) element("c", "out", outp, outn, cout);
  const cm = vcm !== undefined ? internal("cm") : undefined;
  if (cm !== undefined) element("dc", "cm", cm, vss, vcm!);
  if (current) {
    if (ro !== undefined) element("r", "out", outp, outn, ro);
    controlled("g", "out", outp, outn, cp, cn, drive);
    if (cm !== undefined) {
      const gcm = "1/(2*(" + (rcm ?? "1e3") + "))";
      for (const [name, node] of [["p", outp], ["n", outn]] as const) {
        controlled("g", "cm_" + name + "p", node, vss, outp, cm, gcm);
        controlled("g", "cm_" + name + "n", node, vss, outn, cm, gcm);
      }
    }
    if (headroom !== undefined) {
      elements.push({ kind: "clamp", name: "outp", p: outp, n: vss, value: headroom });
      if (diff) elements.push({ kind: "clamp", name: "outn", p: outn, n: vss, value: headroom });
    }
    return elements;
  }
  const wp = ro === undefined ? outp : internal("drivep");
  const wn = ro === undefined || !diff ? outn : internal("driven");
  if (ro !== undefined) {
    const leg = diff ? "(" + ro + ")/2" : ro;
    element("r", "outp", wp, outp, leg);
    if (diff) element("r", "outn", wn, outn, leg);
  }
  if (cm !== undefined) {
    controlled("e", "outp", wp, vss, cp, cn, "(" + drive + ")/2", cm, headroom);
    controlled("e", "outn", wn, vss, cp, cn, "-(" + drive + ")/2", cm, headroom);
  } else {
    controlled("e", "out", wp, wn, cp, cn, drive, undefined, headroom);
  }
  return elements;
}
