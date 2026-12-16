import {
  continuousFunctionBlockCircuit,
  continuousFunctionBlockResponse,
  isContinuousFunctionBlockType,
  type ContinuousFunctionBlockElement,
  type ContinuousFunctionBlockValues
} from "../continuousFunctionBlockModel";
import type { FilterKind } from "../functionBlockModel";
import type { NetlistDesign, NetlistFormat, NetlistInstance } from "./model";

export function functionBlockDefinitions(design: NetlistDesign, format: NetlistFormat, usedNames: Iterable<string>) {
  const sheets = design.sheets ?? [design];
  const instances = sheets.flatMap(sheet => sheet.instances);
  const occupied = new Set([
    ...sheets.map(sheet => sheet.name.toLowerCase()), ...[...usedNames].map(name => name.toLowerCase()),
    ...instances.filter(instance => instance.kind !== "functionBlock").map(instance => instance.master.toLowerCase())
  ]);
  const spice = format === "spice";
  const names = new Map<string, string>();
  const lines: string[] = [];
  for (const instance of instances) {
    if (instance.kind !== "functionBlock" || names.has(instance.master)
      || (!isContinuousFunctionBlockType(instance.type) && instance.type !== "delay")) continue;
    let name = instance.master;
    for (let suffix = 2; occupied.has(name.toLowerCase()); suffix++) name = instance.master + "_" + suffix;
    occupied.add(name.toLowerCase());
    names.set(instance.master, name);
    const type = instance.type;
    if (type === "delay") {
      const entries = Object.keys(instance.params);
      const defaults = entries.map(key => key + "=" + definitionDefault(key)).join(" ");
      if (spice) lines.push(".subckt " + name + " in out" + (defaults ? " " + defaults : ""));
      else lines.push("subckt " + name + " (in out)", "  parameters " + defaults);
      lines.push(...delayElements(spice));
      lines.push((spice ? ".ends " : "ends ") + name, "");
      continue;
    }
    const filterKind = (type === "filter"
      ? instance.master.slice(instance.master.lastIndexOf("_") + 1)
      : "lowpass") as FilterKind;
    const values: ContinuousFunctionBlockValues = { gain: "gain" };
    if (type === "integrator") values.leak = "leak";
    else if (type === "differentiator") values.fh = "fh";
    else {
      values.f0 = "f0";
      values.q = "q";
    }
    const response = continuousFunctionBlockResponse(type, filterKind, values);
    const elements = continuousFunctionBlockCircuit(response);
    const entries = Object.keys(instance.params);
    const defaults = entries.map(key => key + "=" + definitionDefault(key)).join(" ");
    if (spice) lines.push(".subckt " + name + " in out" + (defaults ? " " + defaults : ""));
    else lines.push("subckt " + name + " (in out)", "  parameters " + defaults);
    const idealIntegrator = type === "integrator" && instances.some(candidate =>
      candidate.kind === "functionBlock" && candidate.master === instance.master && candidate.params.leak === "0");
    if (idealIntegrator) lines.push(spice
      ? "  * leak=0 is an ideal integrator with an origin pole; no leakage is inserted. Provide DC feedback/initial conditions or set leak > 0."
      : "  // leak=0 is an ideal integrator with an origin pole; no leakage is inserted. Provide DC feedback/initial conditions or set leak > 0.");
    lines.push(...elements.map(element => "  " + functionBlockElement(element, spice)));
    lines.push((spice ? ".ends " : "ends ") + name, "");
  }
  return { names, lines };
}

export function printFunctionBlockInstance(
  instance: NetlistInstance,
  names: ReadonlyMap<string, string>,
  format: NetlistFormat,
  value: (raw: string) => string
) {
  const nodes = instance.nodes.join(" ");
  return [instance.ref, format === "spice" ? nodes : "(" + nodes + ")", names.get(instance.master),
    ...Object.entries(instance.params).map(([key, raw]) => key + "=" + value(raw))].join(" ");
}

function definitionDefault(key: string) {
  if (key === "leak") return "0";
  if (key === "delay") return "0";
  if (key === "fh") return "1G";
  if (key === "f0") return "1k";
  if (key === "q") return "0.7071";
  return "1";
}

function delayElements(spice: boolean) {
  const value = spice ? "{delay}" : "delay";
  if (spice) {
    return [
      "  E_in in_buf 0 in 0 1",
      `  T_delay in_buf 0 tl_out 0 Z0=50 TD=${value}`,
      "  R_term tl_out 0 50",
      "  E_out out 0 tl_out 0 1"
    ];
  }
  return [
    "  E_in (in_buf 0 in 0) vcvs gain=1",
    `  T_delay (in_buf 0 tl_out 0) tline z0=50 td=${value}`,
    "  R_term (tl_out 0) resistor r=50",
    "  E_out (out 0 tl_out 0) vcvs gain=1"
  ];
}

function functionBlockElement(element: ContinuousFunctionBlockElement, spice: boolean) {
  const value = (raw: string) => spice && raw !== "1" ? "{" + raw + "}" : raw;
  if (element.kind === "r" || element.kind === "c") {
    const primitive = element.kind === "r" ? "resistor" : "capacitor";
    const parameter = element.kind === "r" ? "r" : "c";
    return `${element.kind.toUpperCase()}_${element.name} `
      + (spice ? `${element.p} ${element.n} ${value(element.value)}`
        : `(${element.p} ${element.n}) ${primitive} ${parameter}=${value(element.value)}`);
  }
  const nodes = spice
    ? `${element.p} ${element.n} ${element.cp} ${element.cn}`
    : `(${element.p} ${element.n} ${element.cp} ${element.cn})`;
  const master = element.kind === "e" ? "vcvs" : "vccs";
  const parameter = element.kind === "e" ? "gain" : "gm";
  return `${element.kind.toUpperCase()}_${element.name} ${nodes} `
    + (spice ? value(element.value) : `${master} ${parameter}=${value(element.value)}`);
}
