import { amplifierDefinitions, printAmplifierInstance } from "./amplifierPrint";
import { functionBlockDefinitions, printFunctionBlockInstance } from "./functionBlockPrint";
import { digitalDefinitions, printDigitalInstance } from "./digitalPrint";
import { fixedSwitchDefinitions, printGeneratedBlockInstance, sumDefinitions } from "./generatedBlockPrint";
import type { NetlistDesign, NetlistFormat, NetlistInstance } from "./model";
import { diodeGeometry } from "../diodeGeometry";
import { BUILTIN_MODEL_SPECS, builtinModelSpec, diodeModelFormat } from "./profiles";

export function printNetlist(design: NetlistDesign, format: NetlistFormat) {
  if (design.sheets) {
    const spice = format === "spice";
    const lines = spice ? ["* analog-tools hierarchical netlist"] : ["// analog-tools hierarchical netlist", "simulator lang=spectre"];
    const globals = design.globalNets?.filter(name => name !== "0").sort() ?? [];
    const globalAliases = spice ? spiceNodeAliases(globals) : new Map<string, string>();
    if (globals.length) lines.push(`${spice ? ".global" : "global"} ${globals.map(name => globalAliases.get(name) ?? name).join(" ")}`);
    const equivalents = complexPassiveDefinitions(design, format);
    const amplifiers = addAmplifierDefinitions(design, format, equivalents.names);
    const functionBlocks = addFunctionBlockDefinitions(design, format, equivalents.names);
    const digitals = addDigitalDefinitions(design, format, equivalents.names);
    const switches = spice ? switchDefinitions(design) : undefined;
    const fixedSwitches = addFixedSwitchDefinitions(design, format, equivalents.names);
    const sums = addSumDefinitions(design, format, equivalents.names);
    const models = builtinModelDefinitions(design, format);
    const top = design.sheets.find(sheet => sheet.name === design.topSheetName);
    const sheets = top ? [top, ...design.sheets.filter(sheet => sheet !== top)] : design.sheets;
    for (const source of sheets) {
      const sheet = spice ? spiceNodes(source, globalAliases) : source;
      const header = spice ? subcktHeader(sheet, ".subckt")
        : sheet.ports.length ? `subckt ${sheet.name} (${sheet.ports.join(" ")})` : `subckt ${sheet.name}`;
      lines.push(header);
      if (sheet.parameters.length) lines.push(
        `  ${spice ? ".param" : "parameters"} ${sheet.parameters.map(p => `${p.name}=${spice ? spiceLiteral(p.value) : p.value}`).join(" ")}`
      );
      for (const instance of sheet.instances) lines.push(`  ${spice
        ? spiceInstance(instance, sheet, equivalents.names, switches!.names)
        : spectreInstance(instance, sheet, equivalents.names)}`);
      lines.push(`${spice ? ".ends" : "ends"} ${sheet.name}`, "");
    }
    lines.push(...equivalents.lines, ...amplifiers, ...functionBlocks, ...digitals, ...fixedSwitches, ...sums,
      ...(switches?.lines ?? []), ...models);
    return lines.join("\n");
  }
  return format === "spice" ? printSpice(design) : printSpectre(design);
}

export function printSpice(source: NetlistDesign) {
  const design = spiceNodes(source);
  const lines = ["* analog-tools structural netlist"];
  if (design.parameters.length > 0) {
    lines.push(`.param ${design.parameters.map(parameter => `${parameter.name}=${spiceLiteral(parameter.value)}`).join(" ")}`);
  }
  const equivalents = complexPassiveDefinitions(design, "spice");
  const amplifiers = addAmplifierDefinitions(design, "spice", equivalents.names);
  const functionBlocks = addFunctionBlockDefinitions(design, "spice", equivalents.names);
  const digitals = addDigitalDefinitions(design, "spice", equivalents.names);
  const switches = switchDefinitions(design);
  const fixedSwitches = addFixedSwitchDefinitions(design, "spice", equivalents.names);
  const sums = addSumDefinitions(design, "spice", equivalents.names);
  const models = builtinModelDefinitions(design, "spice");
  lines.push(subcktHeader(design, ".subckt"));
  design.instances.forEach((instance) => lines.push(`  ${spiceInstance(instance, design, equivalents.names, switches.names)}`));
  lines.push(`.ends ${design.name}`);
  const definitions = [...equivalents.lines, ...amplifiers, ...functionBlocks, ...digitals, ...fixedSwitches, ...sums, ...switches.lines, ...models];
  if (definitions.length) lines.push("", ...definitions.slice(0, -1));
  return `${lines.join("\n")}\n`;
}

/** SPICE resolves node names without case. Keep each editor net unique at export. */
function spiceNodeAliases(names: readonly string[], inherited = new Map<string, string>(), groundPort?: string) {
  const aliases = new Map(inherited);
  if (groundPort) aliases.set(groundPort, groundPort);
  const used = new Set([...aliases.values()].map(name => name.toLowerCase()));
  // ngspice treats any spelling of gnd as node 0.
  used.add("gnd");
  const reserved = new Set([...names.map(name => name.toLowerCase()), ...used]);
  for (const name of names) {
    if (aliases.has(name)) continue;
    let alias = name;
    if (used.has(name.toLowerCase())) {
      let suffix = 2;
      do {
        alias = `${name}_${suffix++}`;
      } while (reserved.has(alias.toLowerCase()));
    }
    aliases.set(name, alias);
    used.add(alias.toLowerCase());
    reserved.add(alias.toLowerCase());
  }
  return aliases;
}

function spiceNodes(design: NetlistDesign, globals?: Map<string, string>): NetlistDesign {
  const aliases = spiceNodeAliases([...design.ports, ...design.instances.flatMap(instance => instance.secondToneNode ? [...instance.nodes, instance.secondToneNode] : instance.nodes)], globals, design.groundPort);
  const emitted = (name: string) => aliases.get(name) ?? name;
  return { ...design, ports: design.ports.map(emitted), instances: design.instances.map(instance => ({
    ...instance, nodes: instance.nodes.map(emitted),
    ...(instance.secondToneNode ? { secondToneNode: emitted(instance.secondToneNode) } : {})
  })) };
}

export function printSpectre(design: NetlistDesign) {
  const lines = ["// analog-tools structural netlist", "simulator lang=spectre"];
  if (design.parameters.length > 0) {
    lines.push(`parameters ${design.parameters.map(parameter => `${parameter.name}=${parameter.value}`).join(" ")}`);
  }
  const equivalents = complexPassiveDefinitions(design, "spectre");
  const amplifiers = addAmplifierDefinitions(design, "spectre", equivalents.names);
  const functionBlocks = addFunctionBlockDefinitions(design, "spectre", equivalents.names);
  const digitals = addDigitalDefinitions(design, "spectre", equivalents.names);
  const fixedSwitches = addFixedSwitchDefinitions(design, "spectre", equivalents.names);
  const sums = addSumDefinitions(design, "spectre", equivalents.names);
  const models = builtinModelDefinitions(design, "spectre");
  lines.push(design.ports.length ? `subckt ${design.name} (${design.ports.join(" ")})` : `subckt ${design.name}`);
  design.instances.forEach((instance) => lines.push(`  ${spectreInstance(instance, design, equivalents.names)}`));
  lines.push(`ends ${design.name}`);
  const definitions = [...equivalents.lines, ...amplifiers, ...functionBlocks, ...digitals, ...fixedSwitches, ...sums, ...models];
  if (definitions.length) lines.push("", ...definitions.slice(0, -1));
  return `${lines.join("\n")}\n`;
}

function addAmplifierDefinitions(design: NetlistDesign, format: NetlistFormat, names: Map<string, string>) {
  const amplifiers = amplifierDefinitions(design, format, names.values());
  for (const [key, name] of amplifiers.names) names.set(key, name);
  return amplifiers.lines;
}

function addFunctionBlockDefinitions(design: NetlistDesign, format: NetlistFormat, names: Map<string, string>) {
  const blocks = functionBlockDefinitions(design, format, names.values());
  for (const [key, name] of blocks.names) names.set(key, name);
  return blocks.lines;
}

function addDigitalDefinitions(design: NetlistDesign, format: NetlistFormat, names: Map<string, string>) {
  const digital = digitalDefinitions(design, format, names.values());
  for (const [key, name] of digital.names) names.set(key, name);
  return digital.lines;
}

function addFixedSwitchDefinitions(design: NetlistDesign, format: NetlistFormat, names: Map<string, string>) {
  const fixedSwitches = fixedSwitchDefinitions(design, format, names.values());
  for (const [key, name] of fixedSwitches.names) names.set(key, name);
  return fixedSwitches.lines;
}

function addSumDefinitions(design: NetlistDesign, format: NetlistFormat, names: Map<string, string>) {
  const sums = sumDefinitions(design, format, names.values());
  for (const [key, name] of sums.names) names.set(key, name);
  return sums.lines;
}

const RLC_ELEMENTS = {
  rval: { ref: "R1", primitive: "resistor", parameter: "r" },
  lval: { ref: "L1", primitive: "inductor", parameter: "l" },
  cval: { ref: "C1", primitive: "capacitor", parameter: "c" }
} as const;
const RLC_KEYS = Object.keys(RLC_ELEMENTS) as (keyof typeof RLC_ELEMENTS)[];

function complexPassiveDefinitions(design: NetlistDesign, format: NetlistFormat) {
  const sheets = design.sheets ?? [design];
  const instances = sheets.flatMap(sheet => sheet.instances);
  const names = new Map<string, string>();
  const occupied = new Set([
    ...sheets.map(sheet => sheet.name.toLowerCase()),
    ...instances.filter(instance => instance.kind !== "complexPassive").map(instance => instance.master.toLowerCase())
  ]);
  const lines: string[] = [];
  for (const instance of instances) {
    if (instance.kind !== "complexPassive" || names.has(instance.master)) continue;
    let name = instance.master;
    for (let suffix = 2; occupied.has(name.toLowerCase()); suffix++) name = instance.master + "_" + suffix;
    occupied.add(name.toLowerCase());
    names.set(instance.master, name);

    const spice = format === "spice";
    const series = instance.type === "impedance";
    const keys = RLC_KEYS.filter(key => key in instance.params);
    const defaults = keys.map(key => key + "=1").join(" ");
    if (spice) lines.push(`.subckt ${name} p n${defaults ? " " + defaults : ""}`);
    else {
      lines.push(`subckt ${name} (p n)`);
      if (defaults) lines.push("  parameters " + defaults);
    }
    if (!keys.length) {
      lines.push(series
        ? spice ? "  Vshort p n 0" : "  Vshort (p n) vsource dc=0"
        : spice ? "  Iopen p n 0" : "  Iopen (p n) isource dc=0");
    }
    keys.forEach((key, index) => {
      const a = !series || index === 0 ? "p" : "mid" + index;
      const b = !series || index === keys.length - 1 ? "n" : "mid" + (index + 1);
      const { ref, primitive, parameter } = RLC_ELEMENTS[key];
      lines.push(spice ? `  ${ref} ${a} ${b} {${key}}` : `  ${ref} (${a} ${b}) ${primitive} ${parameter}=${key}`);
    });
    lines.push(`${spice ? ".ends" : "ends"} ${name}`, "");
  }
  return { names, lines };
}

function complexPassiveInstance(instance: NetlistInstance, names: ReadonlyMap<string, string>, format: NetlistFormat) {
  const spice = format === "spice";
  const nodes = instance.nodes.join(" ");
  const parameters = Object.entries(instance.params).map(([key, value]) => {
    const numeric = Number.isFinite(Number(value));
    return key + "=" + (numeric ? value : spice ? "{" + value + "}" : "(" + value + ")");
  });
  return [instance.ref, spice ? nodes : "(" + nodes + ")", names.get(instance.master), ...parameters].join(" ");
}

function switchModelKey(instance: NetlistInstance) {
  const { ron, roff, vt, vh } = instance.params;
  return `ron=${ron} roff=${roff} vt=${vt} vh=${vh}`;
}

function switchDefinitions(design: NetlistDesign) {
  const instances = (design.sheets ?? [design]).flatMap(sheet => sheet.instances);
  const occupied = new Set(instances.map(instance => instance.master.toLowerCase()));
  const names = new Map<string, string>();
  const lines: string[] = [];
  let index = 1;
  for (const instance of instances) {
    if (instance.kind !== "switch") continue;
    const key = switchModelKey(instance);
    if (names.has(key)) continue;
    let name: string;
    do { name = "gmking_sw_" + index++; } while (occupied.has(name));
    names.set(key, name);
    lines.push(`.model ${name} SW(${key})`);
  }
  if (lines.length) lines.push("");
  return { names, lines };
}

function builtinModelDefinitions(design: NetlistDesign, format: NetlistFormat) {
  const referenced = new Set(
    (design.sheets ?? [design]).flatMap(sheet => sheet.instances)
      .filter(instance => instance.kind === "diode" || instance.kind === "mos" || instance.kind === "bjt")
      .map(instance => instance.master)
  );
  const lines: string[] = [];
  for (const spec of BUILTIN_MODEL_SPECS) {
    if (!referenced.has(spec.name)) continue;
    const parameters = Object.entries(format === "spice" ? spec.parameters : spec.spectreParameters ?? spec.parameters)
      .map(([key, value]) => `${key}=${format === "spice" ? spiceLiteral(value) : value}`)
      .join(" ");
    lines.push(format === "spice"
      ? `.model ${spec.name} ${spec.spiceType}(${parameters})`
      : `model ${spec.name} ${spec.spectreType} ${parameters}`);
  }
  if (lines.length) lines.push("");
  return lines;
}

function passiveValue(instance: NetlistInstance, design: NetlistDesign, format: NetlistFormat) {
  const { value, divisor } = instance.params;
  if (!divisor) return formatValue(design, value, format);
  const divided = value + "/" + divisor;
  return format === "spice" ? "{" + divided + "}" : "(" + divided + ")";
}

function multiplyInstance(instance: NetlistInstance, format: NetlistFormat) {
  const [output, ...inputs] = instance.nodes;
  const factors = inputs.map(net => `v(${net},0)`).join("*");
  const expression = factors ? `${instance.params.gain}*${factors}` : instance.params.gain;
  return format === "spice"
    ? `${instance.ref} ${output} 0 v={${expression}}`
    : `${instance.ref} (${output} 0) bsource v=${expression}`;
}

function subcktHeader(design: NetlistDesign, keyword: string) {
  return `${keyword} ${design.name}${design.ports.length ? ` ${design.ports.join(" ")}` : ""}`;
}

function spiceInstance(instance: NetlistInstance, design: NetlistDesign, equivalents: ReadonlyMap<string, string>,
  switches: ReadonlyMap<string, string>) {
  const nodes = instance.nodes.join(" ");
  if (instance.kind === "mutual") {
    return [instance.ref, ...instance.coupledRefs!, formatValue(design, instance.params.k, "spice")].join(" ");
  }
  if (instance.kind === "switch") return `${instance.ref} ${nodes} ${switches.get(switchModelKey(instance))}`;
  if (instance.kind === "fixedSwitch" || instance.kind === "sum") {
    return printGeneratedBlockInstance(instance, equivalents, "spice");
  }
  if (instance.kind === "complexPassive") return complexPassiveInstance(instance, equivalents, "spice");
  if (instance.kind === "amplifier") return printAmplifierInstance(instance, equivalents, "spice",
    value => formatValue(design, value, "spice"));
  if (instance.kind === "functionBlock") return printFunctionBlockInstance(instance, equivalents, "spice",
    value => formatValue(design, value, "spice"));
  if (instance.kind === "multiply") return multiplyInstance(instance, "spice");
  if (instance.kind === "digital") return printDigitalInstance(instance, equivalents, "spice",
    value => formatValue(design, value, "spice"));
  if (instance.kind === "subckt") {
    const ref = instance.ref.toUpperCase().startsWith("X") ? instance.ref : `X${instance.ref}`;
    return [ref, nodes, instance.master].filter(Boolean).join(" ");
  }
  if (instance.kind === "mos") {
    const builtin = builtinModelSpec(instance.master);
    const native = builtin?.device === "nmos" || builtin?.device === "pmos";
    const ref = native
      ? instance.ref.toUpperCase().startsWith("M") ? instance.ref : `M${instance.ref}`
      : instance.ref.toUpperCase().startsWith("X") ? instance.ref : `X${instance.ref}`;
    // Level-1 MOS in ngspice supports W/L/M but not NF. W is per finger, so fold NF into M.
    if (native && instance.params.nf !== undefined) {
      const m = BigInt(instance.params.m ?? "1") * BigInt(instance.params.nf);
      const params = { ...instance.params };
      if (m === 1n) delete params.m;
      else params.m = m.toString();
      return `${ref} ${nodes} ${instance.master} ${formatParams(design, params, ["w", "l", "m"], "spice")}`;
    }
    const keys = native ? ["w", "l", "m"] : ["w", "l", "m", "nf"];
    return `${ref} ${nodes} ${instance.master} ${formatParams(design, instance.params, keys, "spice")}`;
  }
  if (instance.kind === "bjt") {
    return `${instance.ref} ${nodes} ${instance.master}`;
  }
  if (instance.kind === "diode") return diodeInstance(instance, design, "spice");
  if (instance.kind === "controlled") return controlledSourceInstance(instance, design, "spice");
  if (instance.kind === "modeledPassive") {
    const ref = instance.ref.toUpperCase().startsWith("X") ? instance.ref : `X${instance.ref}`;
    const key = passiveParam(instance);
    return `${ref} ${nodes} ${instance.master} ${key}=${formatValue(design, instance.params[key], "spice")}`;
  }
  if (instance.kind === "probe") {
    return `${instance.ref} ${nodes} 0`;
  }
  if (instance.type === "resistor" || instance.type === "capacitor" || instance.type === "inductor") {
    return `${instance.ref} ${nodes} ${passiveValue(instance, design, "spice")}`;
  }
  if (instance.kind === "source") {
    if (instance.secondToneNode && instance.secondToneRef) {
      const value = (key: string) => formatValue(design, instance.params[key], "spice");
      return `${instance.ref} ${instance.nodes[0]} ${instance.secondToneNode} ${spiceSource(instance, design)}\n  ${instance.secondToneRef} ${instance.secondToneNode} ${instance.nodes[1]} ${spiceSine("0", value("va2"), value("freq2"), value("td"), value("phase2"))}`;
    }
    return `${instance.ref} ${nodes} ${spiceSource(instance, design)}`;
  }
  return `${instance.ref} ${nodes}`;
}

function controlledSourceInstance(instance: NetlistInstance, design: NetlistDesign, format: NetlistFormat) {
  const { ref, nodes, master, controlRefs, params } = instance;
  const terminals = nodes.join(" ");
  const gain = formatValue(design, params.gain, format);
  const spice = format === "spice";
  if (spice) return [ref, terminals, controlRefs?.[0], gain].filter(Boolean).join(" ");
  const parameter = master === "vccs" ? "gm" : master === "ccvs" ? "rm" : "gain";
  return [ref, "(" + terminals + ")", master, controlRefs ? "probe=" + controlRefs[0] : "",
    parameter + "=" + gain].filter(Boolean).join(" ");
}

function diodeInstance(instance: NetlistInstance, design: NetlistDesign, format: NetlistFormat) {
  const { master, params } = instance;
  const spice = format === "spice";
  const modelFormat = diodeModelFormat(master);
  const nodes = instance.nodes.join(" ");
  const suffix = formatParams(design, params, ["m"], format);
  if (modelFormat === "ihp") {
    const ref = spice ? "X" + instance.ref : instance.ref;
    return [ref, spice ? nodes : "(" + nodes + ")", master,
      formatParams(design, params, ["w", "l"], format), suffix].join(" ");
  }
  // The generic model uses a unit junction of 1 µm²; the PDKs define their own geometry units.
  const units = modelFormat === "gf180" ? "meters" : "micrometers";
  const geometry = diodeGeometry(params.w, params.l, units);
  const term = (value: string) => geometry?.symbolic ? (spice ? "{" + value + "}" : "(" + value + ")") : value;
  const area = "area=" + term(geometry?.area ?? "1");
  const perimeter = geometry && (modelFormat === "sky130" || modelFormat === "gf180")
    ? (spice ? "pj=" : "perim=") + term(geometry.perimeter)
    : "";
  return [instance.ref, spice ? nodes : "(" + nodes + ")", master, area, perimeter, suffix].filter(Boolean).join(" ");
}

function spiceSine(offset: string, amplitude: string, frequency: string, delay: string, phase: string) {
  return "SIN(" + [offset, amplitude, frequency, delay, "0", ...(phase === "0" ? [] : [phase])].join(" ") + ")";
}

function waveformValues(
  waveform: NonNullable<NetlistInstance["waveform"]>,
  design: NetlistDesign,
  format: NetlistFormat
) {
  return waveform.flatMap(point => {
    let time: string;
    if (typeof point.time === "string") time = formatValue(design, point.time, format);
    else if (format === "spice") time = "{" + point.time.map(spiceLiteral).join("+") + "}";
    else time = "(" + point.time.join("+") + ")";
    return [time, formatValue(design, point.value, format)];
  }).join(" ");
}

function spiceSource(instance: NetlistInstance, design: NetlistDesign) {
  const params = instance.params;
  const value = (key: string) => formatValue(design, params[key], "spice");
  if (params.dc !== undefined) return `DC ${value("dc")}`;
  if (instance.sourceKind === "sine") {
    return spiceSine(value("vo"), value("va"), value("freq"), value("td"), value("phase"));
  }
  if (instance.sourceKind === "pulse") {
    return `PULSE(${value("v1")} ${value("v2")} ${value("td")} ${value("tr")} ${value("tf")} ${value("pw")} ${value("per")})`;
  }
  if (instance.sourceKind === "exp") {
    return `EXP(${value("v1")} ${value("v2")} ${value("td1")} ${value("tau1")} ${value("td2")} ${value("tau2")})`;
  }
  if (instance.waveform) return "PWL(" + waveformValues(instance.waveform, design, "spice") + ")";
  return "DC 0";
}

function spectreInstance(instance: NetlistInstance, design: NetlistDesign, equivalents: ReadonlyMap<string, string>) {
  const nodes = instance.nodes.join(" ");
  if (instance.kind === "mutual") {
    const [first, second] = instance.coupledRefs!;
    return `${instance.ref} mutual_inductor coupling=${instance.params.k} ind1=${first} ind2=${second}`;
  }
  if (instance.kind === "switch") {
    const { ron, roff, vt, vh } = instance.params;
    return `${instance.ref} (${nodes}) relay rclosed=${ron} ropen=${roff} vt1=${Number(vt) - Number(vh)} vt2=${Number(vt) + Number(vh)}`;
  }
  if (instance.kind === "fixedSwitch" || instance.kind === "sum") {
    return printGeneratedBlockInstance(instance, equivalents, "spectre");
  }
  if (instance.kind === "complexPassive") return complexPassiveInstance(instance, equivalents, "spectre");
  if (instance.kind === "amplifier") return printAmplifierInstance(instance, equivalents, "spectre",
    value => formatValue(design, value, "spectre"));
  if (instance.kind === "functionBlock") return printFunctionBlockInstance(instance, equivalents, "spectre",
    value => formatValue(design, value, "spectre"));
  if (instance.kind === "multiply") return multiplyInstance(instance, "spectre");
  if (instance.kind === "digital") return printDigitalInstance(instance, equivalents, "spectre",
    value => formatValue(design, value, "spectre"));
  if (instance.kind === "subckt") return `${instance.ref} (${nodes}) ${instance.master}`;
  if (instance.kind === "mos") {
    return `${instance.ref} (${nodes}) ${instance.master} ${formatParams(design, instance.params, ["w", "l", "m", "nf"], "spectre")}`;
  }
  if (instance.kind === "bjt") {
    return `${instance.ref} (${nodes}) ${instance.master}`;
  }
  if (instance.kind === "diode") return diodeInstance(instance, design, "spectre");
  if (instance.kind === "controlled") return controlledSourceInstance(instance, design, "spectre");
  if (instance.kind === "modeledPassive") {
    const key = passiveParam(instance);
    return `${instance.ref} (${nodes}) ${instance.master} ${key}=${formatValue(design, instance.params[key], "spectre")}`;
  }
  if (instance.kind === "probe") {
    return `${instance.ref} (${nodes}) vsource dc=0`;
  }
  if (instance.type === "resistor") {
    return `${instance.ref} (${nodes}) resistor r=${formatValue(design, instance.params.value, "spectre")}`;
  }
  if (instance.type === "capacitor") {
    return `${instance.ref} (${nodes}) capacitor c=${formatValue(design, instance.params.value, "spectre")}`;
  }
  if (instance.type === "inductor") {
    return `${instance.ref} (${nodes}) inductor l=${passiveValue(instance, design, "spectre")}`;
  }
  if (instance.kind === "source") {
    return `${instance.ref} (${nodes}) ${instance.type === "currentSource" ? "isource" : "vsource"} ${spectreSource(instance, design)}`;
  }
  return `${instance.ref} (${nodes})`;
}

function spectreSource(instance: NetlistInstance, design: NetlistDesign) {
  const params = instance.params;
  const value = (key: string) => formatValue(design, params[key], "spectre");
  if (params.dc !== undefined) return `dc=${value("dc")}`;
  if (instance.sourceKind === "sine") {
    const first = `type=sine dc=${value("vo")} ampl=${value("va")} freq=${value("freq")} delay=${value("td")} sinephase=${value("phase")}`
      + (params.fundname ? ` fundname="${params.fundname}"` : "");
    return params.freq2 === undefined ? first : first
      + ` freq2=${value("freq2")} ampl2=${value("va2")} sinephase2=${value("phase2")}`
      + (params.fundname2 ? ` fundname2="${params.fundname2}"` : "");

  }
  if (instance.sourceKind === "pulse") {
    return `pulse val0=${value("v1")} val1=${value("v2")} delay=${value("td")} rise=${value("tr")} fall=${value("tf")} width=${value("pw")} period=${value("per")}`;
  }
  if (instance.sourceKind === "exp") {
    return `exp val0=${value("v1")} val1=${value("v2")} delay1=${value("td1")} tau1=${value("tau1")} delay2=${value("td2")} tau2=${value("tau2")}`;
  }
  if (instance.waveform) return "type=pwl wave=[" + waveformValues(instance.waveform, design, "spectre") + "]";
  return "dc=0";
}

function passiveParam(instance: NetlistInstance) {
  return instance.type === "capacitor" ? "c" : instance.type === "inductor" ? "l" : "r";
}

function formatParams(
  design: NetlistDesign,
  values: Record<string, string>,
  order: readonly string[],
  format: "spice" | "spectre"
) {
  return order
    .filter(key => values[key] !== undefined)
    .map(key => `${key}=${formatValue(design, values[key], format)}`)
    .join(" ");
}

function formatValue(design: NetlistDesign, value: string | undefined, format: "spice" | "spectre") {
  if (value === undefined) return "";
  if (format === "spice" && design.parameters.some(parameter => parameter.name === value)) {
    return `{${value}}`;
  }
  return format === "spice" ? spiceLiteral(value) : value;
}

function spiceLiteral(value: string) {
  // The editor's uppercase M is mega, while SPICE treats both M and m as milli.
  return value.replace(/([0-9.])M$/, "$1meg");
}
