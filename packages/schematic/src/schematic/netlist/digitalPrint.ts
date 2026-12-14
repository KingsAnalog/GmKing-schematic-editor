import { digitalKind } from "../digitalModel";
import { isLogicGateType, type LogicGateType } from "../logicGateModel";
import type { NetlistDesign, NetlistFormat, NetlistInstance } from "./model";

export function digitalDefinitions(design: NetlistDesign, format: NetlistFormat, usedNames: Iterable<string>) {
  const sheets = design.sheets ?? [design];
  const instances = sheets.flatMap(sheet => sheet.instances);
  const occupied = new Set([
    ...sheets.map(sheet => sheet.name.toLowerCase()),
    ...[...usedNames].map(name => name.toLowerCase()),
    ...instances.filter(instance => instance.kind !== "digital").map(instance => instance.master.toLowerCase())
  ]);
  const names = new Map<string, string>();
  const lines: string[] = [];
  for (const instance of instances) {
    if (instance.kind !== "digital" || names.has(instance.master) || !digitalKind(instance.type)) continue;
    let name = instance.master;
    for (let suffix = 2; occupied.has(name.toLowerCase()); suffix += 1) name = instance.master + "_" + suffix;
    occupied.add(name.toLowerCase());
    names.set(instance.master, name);
    lines.push(...digitalDefinition(instance, name, format), "");
  }
  return { names, lines };
}

export function printDigitalInstance(
  instance: NetlistInstance,
  names: ReadonlyMap<string, string>,
  format: NetlistFormat,
  value: (raw: string) => string
) {
  const nodes = instance.nodes.join(" ");
  const master = names.get(instance.master) ?? instance.master;
  const params = Object.entries(instance.params).map(([key, raw]) => key + "=" + value(raw));
  return [
    format === "spice" ? instance.ref : `${instance.ref} (${nodes})`,
    ...(format === "spice" ? [nodes] : []),
    master,
    ...params
  ].join(" ");
}

function digitalDefinition(instance: NetlistInstance, name: string, format: NetlistFormat) {
  const spice = format === "spice";
  const kind = digitalKind(instance.type);
  if (kind === "logic") return logicDefinition(instance, name, spice);
  if (kind === "comparator") return comparatorDefinition(name, spice);
  if (kind === "diffComparator") return differentialComparatorDefinition(name, spice);
  return slicerDefinition(instance, name, spice);
}

function logicDefinition(instance: NetlistInstance, name: string, spice: boolean) {
  const type = instance.type;
  const oneInput = type === "inverter" || type === "digitalBuffer";
  const inputCount = instance.nodes.length - 3;
  const inputs = oneInput ? ["in"] : Array.from({ length: inputCount }, (_, index) => "in" + (index + 1));
  const ports = ["out", ...inputs, "vdd", "vss"];
  const params = ["td", "trise", "tfall"];
  const header = spice
    ? `.subckt ${name} ${ports.join(" ")} ${params.map(key => key + "=0").join(" ")}`
    : [`subckt ${name} (${ports.join(" ")})`, `  parameters ${params.map(key => key + "=0").join(" ")}`];
  const lines: string[] = Array.isArray(header) ? [...header] : [header];
  const threshold = "((v(vdd)+v(vss))/2)";
  const bit = (port: string) => `((v(${port})>${threshold})?1:0)`;
  const bits = inputs.map(bit);
  const logic = logicExpression(type, bits);
  const target = `v(vss)+(v(vdd)-v(vss))*(${logic})`;
  lines.push(spice
    ? `  B_tgt n_tgt 0 v=${target}`
    : `  B_tgt (n_tgt 0) bsource v=${target}`);
  if (instance.master.endsWith("_ideal0")) {
    if (spice) lines.push("  E_out out 0 n_tgt 0 1");
    else lines.push("  E_out (out 0 n_tgt 0) vcvs gain=1");
  } else if (instance.master.endsWith("_ideal")) {
    if (spice) {
      lines.push(
        "  T_delay n_tgt 0 n_del 0 Z0=50 TD={max(td,0)}",
        "  R_term n_del 0 50",
        "  E_out out 0 n_del 0 1"
      );
    } else {
      lines.push(
        "  T_delay (n_tgt 0 n_del 0) tline z0=50 td=max(td,0)",
        "  R_term (n_del 0) resistor r=50",
        "  E_out (out 0 n_del 0) vcvs gain=1"
      );
    }
  } else if (instance.master.endsWith("_parametric")) {
      const preRise = "max(0,td-0.625*trise)";
      const preFall = "max(0,td-0.625*tfall)";
      const common = `min(${preRise},${preFall})`;
      const delta = `abs((${preRise})-(${preFall}))`;
      const safeDelta = `max(${delta},1e-18)`;
      const step = "(v(vdd)-v(vss))";
      const discharge = `1n*${step}/(2*${safeDelta})`;
      const highCurrent = `((${delta})>1e-18)?(((${preFall})>(${preRise}))?((v(n_tgt)>${threshold})?(1000*(v(vdd)-v(n_state_h))):(v(n_state_h)>v(vss)?-(${discharge}):0)):0):0`;
      const lowCurrent = `((${delta})>1e-18)?(((${preRise})>(${preFall}))?((v(n_tgt)<${threshold})?(1000*(v(vdd)-v(n_state_l))):(v(n_state_l)>v(vss)?-(${discharge}):0)):0):0`;
      const highShape = `(v(n_state_h)>${threshold})?v(vdd):v(vss)`;
      const lowShape = `(v(n_state_l)>${threshold})?v(vss):v(vdd)`;
      const shape = `(((${preFall})-(${preRise}))>1e-18)?${highShape}:(((${preRise})-(${preFall}))>1e-18)?${lowShape}:v(n_tgt)`;
      if (spice) lines.push(
        `  B_str_h vss n_state_h i=${highCurrent}`,
        "  C_str_h n_state_h vss 1n",
        "  R_str_h n_state_h vss 1G",
        `  B_str_l vss n_state_l i=${lowCurrent}`,
        "  C_str_l n_state_l vss 1n",
        "  R_str_l n_state_l vss 1G",
        `  B_shape n_shape 0 v=${shape}`,
        `  B_line_in n_line_in 0 v=((${common})>1e-18)?v(n_shape):0`,
        `  T_common n_line_in 0 n_line_out 0 Z0=50 TD={max(${common},1e-12)}`,
        "  R_term n_line_out 0 50",
        `  B_del n_del 0 v=((${common})>1e-18)?v(n_line_out):v(n_shape)`
      );
      else lines.push(
        `  B_str_h (vss n_state_h) bsource i=${highCurrent}`,
        "  C_str_h (n_state_h vss) capacitor c=1n",
        "  R_str_h (n_state_h vss) resistor r=1G",
        `  B_str_l (vss n_state_l) bsource i=${lowCurrent}`,
        "  C_str_l (n_state_l vss) capacitor c=1n",
        "  R_str_l (n_state_l vss) resistor r=1G",
        `  B_shape (n_shape 0) bsource v=${shape}`,
        `  B_line_in (n_line_in 0) bsource v=((${common})>1e-18)?v(n_shape):0`,
        `  T_common (n_line_in 0 n_line_out 0) tline z0=50 td=max(${common},1e-12)`,
        "  R_term (n_line_out 0) resistor r=50",
        `  B_del (n_del 0) bsource v=((${common})>1e-18)?v(n_line_out):v(n_shape)`
      );
      const riseCurrent = `0.8*${step}*1n/max(trise,1e-12)`;
      const fallCurrent = `0.8*${step}*1n/max(tfall,1e-12)`;
      const slew = `min(max((v(n_del)-v(n_cap))*1000,-(${fallCurrent})),(${riseCurrent}))`;
      if (spice) lines.push(
        "  C_slew n_cap 0 1n",
        "  R_slew n_cap 0 1G",
        `  B_slew 0 n_cap i=${slew}`,
        "  E_out out 0 n_cap 0 1"
      );
      else lines.push(
        "  C_slew (n_cap 0) capacitor c=1n",
        "  R_slew (n_cap 0) resistor r=1G",
        `  B_slew (0 n_cap) bsource i=${slew}`,
        "  E_out (out 0 n_cap 0) vcvs gain=1"
      );
  } else {
    const step = "(v(vdd)-v(vss))";
    const riseCurrent = `0.8*${step}*1n/max(trise,1e-12)`;
    const fallCurrent = `0.8*${step}*1n/max(tfall,1e-12)`;
    const slew = `min(max((v(n_del)-v(n_cap))*1000,-(${fallCurrent})),(${riseCurrent}))`;
    if (instance.master.endsWith("_branches")) {
      if (spice) {
        lines.push(
          "  T_rise n_tgt 0 n_tr 0 Z0=50 TD={max(0,td-0.625*trise)}",
          "  T_fall n_tgt 0 n_tf 0 Z0=50 TD={max(0,td-0.625*tfall)}",
          "  R_tr n_tr 0 50",
          "  R_tf n_tf 0 50",
          `  B_sel n_del 0 v=(v(n_tgt)>${threshold})?v(n_tr):v(n_tf)`
        );
      } else {
        lines.push(
          "  T_rise (n_tgt 0 n_tr 0) tline z0=50 td=max(0,td-0.625*trise)",
          "  T_fall (n_tgt 0 n_tf 0) tline z0=50 td=max(0,td-0.625*tfall)",
          "  R_tr (n_tr 0) resistor r=50",
          "  R_tf (n_tf 0) resistor r=50",
          `  B_sel (n_del 0) bsource v=(v(n_tgt)>${threshold})?v(n_tr):v(n_tf)`
        );
      }
    } else {
      const stretchHigh = instance.master.includes("_stretch_high");
      const stretchLow = instance.master.includes("_stretch_low");
      const useDelay = instance.master.endsWith("_delay");
      const preRise = "max(0,td-0.625*trise)";
      const preFall = "max(0,td-0.625*tfall)";
      const common = `min(${preRise},${preFall})`;
      const delta = `abs((${preRise})-(${preFall}))`;
      let source = "n_tgt";
      if (stretchHigh || stretchLow) {
        const charging = stretchHigh ? `v(n_tgt)>${threshold}` : `v(n_tgt)<${threshold}`;
        const charge = "1000*(v(vdd)-v(n_state))";
        const discharge = `1n*${step}/(2*(${delta}))`;
        const current = `(${charging})?(${charge}):(v(n_state)>v(vss)?-(${discharge}):0)`;
        const shape = stretchHigh
          ? `(v(n_state)>${threshold})?v(vdd):v(vss)`
          : `(v(n_state)>${threshold})?v(vss):v(vdd)`;
        if (spice) lines.push(
          `  B_str vss n_state i=${current}`,
          "  C_str n_state vss 1n",
          "  R_str n_state vss 1G",
          `  B_shape n_shape 0 v=${shape}`
        );
        else lines.push(
          `  B_str (vss n_state) bsource i=${current}`,
          "  C_str (n_state vss) capacitor c=1n",
          "  R_str (n_state vss) resistor r=1G",
          `  B_shape (n_shape 0) bsource v=${shape}`
        );
        source = "n_shape";
      }
      if (useDelay) {
        if (spice) lines.push(
          `  T_common ${source} 0 n_del 0 Z0=50 TD={${common}}`,
          "  R_term n_del 0 50"
        );
        else lines.push(
          `  T_common (${source} 0 n_del 0) tline z0=50 td=${common}`,
          "  R_term (n_del 0) resistor r=50"
        );
      } else if (spice) lines.push(`  B_del n_del 0 v=v(${source})`);
      else lines.push(`  B_del (n_del 0) bsource v=v(${source})`);
    }
    if (spice) {
      lines.push(
        "  C_slew n_cap 0 1n",
        "  R_slew n_cap 0 1G",
        `  B_slew 0 n_cap i=${slew}`,
        "  E_out out 0 n_cap 0 1"
      );
    } else {
      lines.push(
        "  C_slew (n_cap 0) capacitor c=1n",
        "  R_slew (n_cap 0) resistor r=1G",
        `  B_slew (0 n_cap) bsource i=${slew}`,
        "  E_out (out 0 n_cap 0) vcvs gain=1"
      );
    }
  }
  lines.push(spice ? `.ends ${name}` : `ends ${name}`);
  return lines;
}

function logicExpression(type: NetlistInstance["type"], bits: string[]) {
  if (type === "inverter") return `1-(${bits[0]})`;
  if (type === "digitalBuffer") return bits[0];
  if (isLogicGateType(type)) return gateExpression(type, bits);
  return "0";
}

function gateExpression(type: LogicGateType, bits: string[]) {
  const all = bits.map(bit => `(${bit})`).join("*");
  if (type === "and") return all;
  if (type === "nand") return `1-(${all})`;
  if (type === "or") return `1-${bits.map(bit => `(1-(${bit}))`).join("*")}`;
  if (type === "nor") return bits.map(bit => `(1-(${bit}))`).join("*");
  const xor = bits.slice(1).reduce((left, right) => `abs((${left})-(${right}))`, bits[0]);
  return type === "xor" ? xor : `1-(${xor})`;
}

function comparatorDefinition(name: string, spice: boolean) {
  const ports = ["out", "inp", "inn", "vdd"];
  const header = spice ? `.subckt ${name} ${ports.join(" ")}` : `subckt ${name} (${ports.join(" ")})`;
  const expression = `(v(inp)>v(inn))?v(vdd):0`;
  return [
    header,
    spice ? `  B_cmp out 0 v=${expression}` : `  B_cmp (out 0) bsource v=${expression}`,
    spice ? `.ends ${name}` : `ends ${name}`
  ];
}

function differentialComparatorDefinition(name: string, spice: boolean) {
  const ports = ["outp", "outn", "inp", "inn", "vdd"];
  const header = spice ? `.subckt ${name} ${ports.join(" ")}` : `subckt ${name} (${ports.join(" ")})`;
  return [
    header,
    spice ? "  B_cmpp outp 0 v=(v(inp)>v(inn))?v(vdd):0" : "  B_cmpp (outp 0) bsource v=(v(inp)>v(inn))?v(vdd):0",
    spice ? "  B_cmpn outn 0 v=(v(inp)>v(inn))?0:v(vdd)" : "  B_cmpn (outn 0) bsource v=(v(inp)>v(inn))?0:v(vdd)",
    spice ? `.ends ${name}` : `ends ${name}`
  ];
}

function slicerDefinition(instance: NetlistInstance, name: string, spice: boolean) {
  const ports = ["out", "in", "vdd"];
  const header = spice ? `.subckt ${name} ${ports.join(" ")}` : `subckt ${name} (${ports.join(" ")})`;
  const levels = Math.max(1, Number(/^gmking_slicer_(\d+)/.exec(instance.master)?.[1] ?? "1"));
  const thresholds = Array.from({ length: levels }, (_, index) =>
    `(v(vdd)*${(index + 0.5)}/${levels})`);
  const outputs = Array.from({ length: levels + 1 }, (_, index) => `(v(vdd)*${index}/${levels})`);
  let expression = outputs[levels];
  for (let index = levels - 1; index >= 0; index -= 1) {
    expression = `(v(in)<${thresholds[index]})?${outputs[index]}:${expression}`;
  }
  return [header, spice ? `  B_slc out 0 v=${expression}` : `  B_slc (out 0) bsource v=${expression}`, spice ? `.ends ${name}` : `ends ${name}`];
}
