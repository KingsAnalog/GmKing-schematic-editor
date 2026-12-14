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
  return fields.some(({ field }) => amplifierValueKey(field) === key);
}

export function setAmplifierField(instance: ComponentInstance, key: string, value: string) {
  if (!validAmplifierField(instance, key) || typeof value !== "string" || value.trim().length > 128) {
    return { kind: "noop", reason: "invalid-value" } as const;
  }
  const next = value.trim();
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
  for (const { field, unit, fallback } of amplifierFields(instance.type, transient)) {
    const raw = overrides?.[field] ?? instance.values[amplifierValueKey(field)]?.trim();
    if (raw === undefined || raw === "off" || (raw === "" && overrides?.[field] === undefined)) continue;
    params[field] = read({ field, raw, unit, fallback });
  }
  const fail = (message: string): never => { throw new Error(instance.ref + ": " + message); };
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
