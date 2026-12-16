import { amplifierCircuit, isBehavioralAmplifier, isDifferentialAmplifier, isSingleInputAmplifier,
  singleInputAmplifierCircuitType, type AmplifierElement, type AmplifierParameters } from "../amplifierModel";
import type { NetlistDesign, NetlistFormat, NetlistInstance } from "./model";

export function amplifierDefinitions(design: NetlistDesign, format: NetlistFormat, usedNames: Iterable<string>) {
  const sheets = design.sheets ?? [design];
  const instances = sheets.flatMap(sheet => sheet.instances);
  const occupied = new Set([
    ...sheets.map(sheet => sheet.name.toLowerCase()), ...[...usedNames].map(name => name.toLowerCase()),
    ...instances.filter(instance => instance.kind !== "amplifier").map(instance => instance.master.toLowerCase())
  ]);
  const spice = format === "spice";
  const names = new Map<string, string>();
  const lines: string[] = [];
  for (const instance of instances) {
    if (instance.kind !== "amplifier" || names.has(instance.master)) continue;
    const singleInput = isSingleInputAmplifier(instance.type);
    const behavioralType = isBehavioralAmplifier(instance.type) ? instance.type : null;
    if (!singleInput && !behavioralType) continue;
    let name = instance.master;
    for (let suffix = 2; occupied.has(name.toLowerCase()); suffix++) name = instance.master + "_" + suffix;
    occupied.add(name.toLowerCase());
    names.set(instance.master, name);
    const differential = behavioralType ? isDifferentialAmplifier(behavioralType) : false;
    const ports = singleInput ? "in out" : differential ? "inp inn outp outn vdd vss" : "inp inn out vdd vss";
    const entries = Object.keys(instance.params);
    const defaults = entries.map(key => key + "=1").join(" ");
    if (spice) lines.push(".subckt " + name + " " + ports + " " + defaults);
    else lines.push("subckt " + name + " (" + ports + ")", "  parameters " + defaults);
    const circuitType = singleInput
      ? singleInputAmplifierCircuitType(instance.type as Parameters<typeof singleInputAmplifierCircuitType>[0])
      : behavioralType!;
    const circuitParams = Object.fromEntries(entries.map(key => [key, key])) as AmplifierParameters;
    if (singleInput) circuitParams.gain = "polarity*gain";
    const elements = amplifierCircuit(circuitType, circuitParams,
      singleInput
        ? { inp: "in", inn: "0", outp: "out", outn: "0", vdd: "0", vss: "0" }
        : { inp: "inp", inn: "inn", outp: differential ? "outp" : "out", outn: differential ? "outn" : "vss", vdd: "vdd", vss: "vss" },
      key => "n_" + key);
    lines.push(...elements.map(element => "  " + amplifierElement(element, spice, entries)));
    lines.push((spice ? ".ends " : "ends ") + name, "");
  }
  return { names, lines };
}

function amplifierElement(el: AmplifierElement, spice: boolean, parameters: readonly string[]) {
  const nodes = (p: string, n: string) => spice ? p + " " + n : "(" + p + " " + n + ")";
  const parameter = (value: string) => spice && value !== "1" ? "{" + value + "}" : value;
  const dynamic = (value: string) => spice
    ? value.replace(/[A-Za-z_][A-Za-z0-9_]*/g, word => parameters.includes(word) ? "{" + word + "}" : word)
    : value;
  const voltage = (p: string, n: string) => "v(" + p + "," + n + ")";
  const behavioral = (quantity: "v" | "i", expression: string) =>
    "B" + quantity + "_" + el.name + " " + nodes(el.p, el.n) + (spice ? " " : " bsource ") + quantity + "=" + expression;
  const terminals = nodes(el.p, el.n);
  switch (el.kind) {
    case "r": case "c": {
      const master = el.kind === "r" ? "resistor" : "capacitor";
      return el.kind.toUpperCase() + "_" + el.name + " " + terminals
        + (spice ? " " : " " + master + " " + el.kind + "=") + parameter(el.value);
    }
    case "dc": {
      return "V_" + el.name + " " + terminals + (spice ? " DC " : " vsource dc=") + parameter(el.value);
    }
    case "e": case "g": {
      if (el.kind === "e" && el.limit !== undefined) {
        const value = dynamic(el.value) + "*" + voltage(el.cp, el.cn)
          + (el.offset ? "+" + voltage(el.offset, el.n) : "");
        const margin = dynamic(el.limit);
        return behavioral("v", "min(max(" + value + "," + margin + ")," + voltage("vdd", "vss") + "-" + margin + ")");
      }
      const p = el.p;
      const n = el.offset ?? el.n;
      const all = spice ? [p, n, el.cp, el.cn].join(" ") : "(" + [p, n, el.cp, el.cn].join(" ") + ")";
      return el.kind.toUpperCase() + "_" + el.name + " " + all
        + (spice ? " " : el.kind === "e" ? " vcvs gain=" : " vccs gm=") + parameter(el.value);
    }
    case "slew": {
      const error = dynamic(el.value) + "*" + voltage(el.cp, el.cn) + "-" + voltage(el.p, el.n);
      const limit = dynamic(el.limit);
      return behavioral("i", "-min(max(" + error + ",-(" + limit + "))," + limit + ")");
    }
    case "clamp": {
      const v = voltage(el.p, el.n);
      const margin = dynamic(el.value);
      const upper = voltage("vdd", "vss") + "-" + margin;
      // A 1-ohm shunt outside the swing limits keeps a Norton output loadable.
      return behavioral("i", "max(" + v + "-(" + upper + "),0)+min(" + v + "-" + margin + ",0)");
    }
  }
}

export function printAmplifierInstance(instance: NetlistInstance, names: ReadonlyMap<string, string>, format: NetlistFormat,
  value: (raw: string) => string) {
  const nodes = instance.nodes.join(" ");
  return [instance.ref, format === "spice" ? nodes : "(" + nodes + ")", names.get(instance.master),
    ...Object.entries(instance.params).map(([key, raw]) => key + "=" + value(raw))].join(" ");
}
