import { digitalKind } from "../digitalModel";
import { DEFAULT_DFF_SETTINGS, parseDffNetlistMaster } from "../dffModel";
import { isLogicGateType, type LogicGateType } from "../logicGateModel";
import type { NetlistDesign, NetlistFormat, NetlistInstance } from "./model";

const SAMPLE_PULSE_WIDTH = "15p";
const SAMPLE_GAIN = "800";
const SAMPLE_DATA_DELAY = "12p";
const SAMPLE_FLAG_DELAY = "15p";
const HISTORY_PULSE_WIDTH = "15p";
const CONVERTER_CODE_DELAY = "30p";
const CONVERTER_CODE_PULSE_WIDTH = "15p";
const CONVERTER_SAMPLE_DELAY = "11p";
const CONVERTER_SAMPLE_GAIN = "2000";
const CONVERTER_SAMPLE_RESISTANCE = "1T";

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
  if (kind === "dff") return dffDefinition(instance, name, spice);
  if (kind === "transmissionGate") return transmissionGateDefinition(instance, name, spice);
  if (kind === "comparator") return comparatorDefinition(instance, name, spice);
  if (kind === "diffComparator") return differentialComparatorDefinition(instance, name, spice);
  if (kind === "adc" || kind === "dac") return converterDefinition(instance, name, spice);
  return slicerDefinition(instance, name, spice);
}

function transmissionGateDefinition(instance: NetlistInstance, name: string, spice: boolean) {
  const ports = ["b", "a", "en", "enbar", "vdd", "vss"];
  const header = spice
    ? `.subckt ${name} ${ports.join(" ")} td=0`
    : [`subckt ${name} (${ports.join(" ")})`, "  parameters td=0"];
  const lines: string[] = Array.isArray(header) ? [...header] : [header];
  const threshold = "((v(vdd)+v(vss))/2)";
  const enabled = `((v(en)>${threshold})?((v(enbar)<${threshold})?1:0):0)`;
  const clamped = "min(max(v(a),v(vss)),v(vdd))";
  lines.push(spice
    ? `  B_limit n_lim 0 v=${clamped}`
    : `  B_limit (n_lim 0) bsource v=${clamped}`);
  const ideal = instance.master.endsWith("_ideal0");
  const target = ideal ? "n_lim" : "n_del";
  if (!ideal) {
    if (spice) lines.push(
      "  T_line n_lim 0 n_del 0 Z0=50 TD={max(td,0)}",
      "  R_term n_del 0 50"
    );
    else lines.push(
      "  T_line (n_lim 0 n_del 0) tline z0=50 td=max(td,0)",
      "  R_term (n_del 0) resistor r=50"
    );
  }
  const current = `(${enabled})?((v(b)-v(${target}))/1):0`;
  lines.push(spice
    ? `  B_drv b 0 i=${current}`
    : `  B_drv (b 0) bsource i=${current}`);
  lines.push(spice ? `.ends ${name}` : `ends ${name}`);
  return lines;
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

function timingOutputStage(
  instance: NetlistInstance,
  spice: boolean,
  delayParam: "td" | "tcq",
  outputNode: string,
  threshold: string,
  prefix = "",
  deviceSuffix = ""
) {
  const lines: string[] = [];
  const delay = delayParam;
  const p = (name: string) => prefix + name;
  const d = (name: string) => name + deviceSuffix;
  const target = p("n_tgt");
  if (instance.master.endsWith("_ideal0")) {
    lines.push(spice ? `  ${d("E_out")} ${outputNode} 0 ${target} 0 1`
      : `  ${d("E_out")} (${outputNode} 0 ${target} 0) vcvs gain=1`);
    return lines;
  }
  if (instance.master.endsWith("_ideal")) {
    if (spice) lines.push(
      `  ${d("T_delay")} ${target} 0 ${p("n_del")} 0 Z0=50 TD={max(${delay},0)}`,
      `  ${d("R_term")} ${p("n_del")} 0 50`,
      `  ${d("E_out")} ${outputNode} 0 ${p("n_del")} 0 1`
    );
    else lines.push(
      `  ${d("T_delay")} (${target} 0 ${p("n_del")} 0) tline z0=50 td=max(${delay},0)`,
      `  ${d("R_term")} (${p("n_del")} 0) resistor r=50`,
      `  ${d("E_out")} (${outputNode} 0 ${p("n_del")} 0) vcvs gain=1`
    );
    return lines;
  }
  if (instance.master.endsWith("_parametric")) {
    const preRise = `max(0,${delay}-0.625*trise)`;
    const preFall = `max(0,${delay}-0.625*tfall)`;
    const common = `min(${preRise},${preFall})`;
    const delta = `abs((${preRise})-(${preFall}))`;
    const safeDelta = `max(${delta},1e-18)`;
    const step = "(v(vdd)-v(vss))";
    const discharge = `1n*${step}/(2*${safeDelta})`;
    const stateH = p("n_state_h");
    const stateL = p("n_state_l");
    const shapeNode = p("n_shape");
    const lineIn = p("n_line_in");
    const lineOut = p("n_line_out");
    const del = p("n_del");
    const cap = p("n_cap");
    const highCurrent = `((${delta})>1e-18)?(((${preFall})>(${preRise}))?((v(${target})>${threshold})?(1000*(v(vdd)-v(${stateH}))):(v(${stateH})>v(vss)?-(${discharge}):0)):0):0`;
    const lowCurrent = `((${delta})>1e-18)?(((${preRise})>(${preFall}))?((v(${target})<${threshold})?(1000*(v(vdd)-v(${stateL}))):(v(${stateL})>v(vss)?-(${discharge}):0)):0):0`;
    const highShape = `(v(${stateH})>${threshold})?v(vdd):v(vss)`;
    const lowShape = `(v(${stateL})>${threshold})?v(vss):v(vdd)`;
    const shape = `(((${preFall})-(${preRise}))>1e-18)?${highShape}:(((${preRise})-(${preFall}))>1e-18)?${lowShape}:v(${target})`;
    const riseCurrent = `0.8*${step}*1n/max(trise,1e-12)`;
    const fallCurrent = `0.8*${step}*1n/max(tfall,1e-12)`;
    const slew = `min(max((v(${del})-v(${cap}))*1000,-(${fallCurrent})),(${riseCurrent}))`;
    if (spice) lines.push(
      `  ${d("B_str_h")} vss ${stateH} i=${highCurrent}`,
      `  ${d("C_str_h")} ${stateH} vss 1n`,
      `  ${d("R_str_h")} ${stateH} vss 1G`,
      `  ${d("B_str_l")} vss ${stateL} i=${lowCurrent}`,
      `  ${d("C_str_l")} ${stateL} vss 1n`,
      `  ${d("R_str_l")} ${stateL} vss 1G`,
      `  ${d("B_shape")} ${shapeNode} 0 v=${shape}`,
      `  ${d("B_line_in")} ${lineIn} 0 v=((${common})>1e-18)?v(${shapeNode}):0`,
      `  ${d("T_common")} ${lineIn} 0 ${lineOut} 0 Z0=50 TD={max(${common},1e-12)}`,
      `  ${d("R_term")} ${lineOut} 0 50`,
      `  ${d("B_del")} ${del} 0 v=((${common})>1e-18)?v(${lineOut}):v(${shapeNode})`,
      `  ${d("C_slew")} ${cap} 0 1n`,
      `  ${d("R_slew")} ${cap} 0 1G`,
      `  ${d("B_slew")} 0 ${cap} i=${slew}`,
      `  ${d("E_out")} ${outputNode} 0 ${cap} 0 1`
    );
    else lines.push(
      `  ${d("B_str_h")} (vss ${stateH}) bsource i=${highCurrent}`,
      `  ${d("C_str_h")} (${stateH} vss) capacitor c=1n`,
      `  ${d("R_str_h")} (${stateH} vss) resistor r=1G`,
      `  ${d("B_str_l")} (vss ${stateL}) bsource i=${lowCurrent}`,
      `  ${d("C_str_l")} (${stateL} vss) capacitor c=1n`,
      `  ${d("R_str_l")} (${stateL} vss) resistor r=1G`,
      `  ${d("B_shape")} (${shapeNode} 0) bsource v=${shape}`,
      `  ${d("B_line_in")} (${lineIn} 0) bsource v=((${common})>1e-18)?v(${shapeNode}):0`,
      `  ${d("T_common")} (${lineIn} 0 ${lineOut} 0) tline z0=50 td=max(${common},1e-12)`,
      `  ${d("R_term")} (${lineOut} 0) resistor r=50`,
      `  ${d("B_del")} (${del} 0) bsource v=((${common})>1e-18)?v(${lineOut}):v(${shapeNode})`,
      `  ${d("C_slew")} (${cap} 0) capacitor c=1n`,
      `  ${d("R_slew")} (${cap} 0) resistor r=1G`,
      `  ${d("B_slew")} (0 ${cap}) bsource i=${slew}`,
      `  ${d("E_out")} (${outputNode} 0 ${cap} 0) vcvs gain=1`
    );
    return lines;
  }
  const step = "(v(vdd)-v(vss))";
  const del = p("n_del");
  const cap = p("n_cap");
  const stateNode = p("n_state");
  const shapeNode = p("n_shape");
  const riseCurrent = `0.8*${step}*1n/max(trise,1e-12)`;
  const fallCurrent = `0.8*${step}*1n/max(tfall,1e-12)`;
  const slew = `min(max((v(${del})-v(${cap}))*1000,-(${fallCurrent})),(${riseCurrent}))`;
  if (instance.master.endsWith("_branches")) {
    if (spice) {
      lines.push(
        `  ${d("T_rise")} ${target} 0 ${p("n_tr")} 0 Z0=50 TD={max(0,${delay}-0.625*trise)}`,
        `  ${d("T_fall")} ${target} 0 ${p("n_tf")} 0 Z0=50 TD={max(0,${delay}-0.625*tfall)}`,
        `  ${d("R_tr")} ${p("n_tr")} 0 50`,
        `  ${d("R_tf")} ${p("n_tf")} 0 50`,
        `  ${d("B_sel")} ${del} 0 v=(v(${target})>${threshold})?v(${p("n_tr")}):v(${p("n_tf")})`
      );
    } else {
      lines.push(
        `  ${d("T_rise")} (${target} 0 ${p("n_tr")} 0) tline z0=50 td=max(0,${delay}-0.625*trise)`,
        `  ${d("T_fall")} (${target} 0 ${p("n_tf")} 0) tline z0=50 td=max(0,${delay}-0.625*tfall)`,
        `  ${d("R_tr")} (${p("n_tr")} 0) resistor r=50`,
        `  ${d("R_tf")} (${p("n_tf")} 0) resistor r=50`,
        `  ${d("B_sel")} (${del} 0) bsource v=(v(${target})>${threshold})?v(${p("n_tr")}):v(${p("n_tf")})`
      );
    }
  } else {
    const stretchHigh = instance.master.includes("_stretch_high");
    const stretchLow = instance.master.includes("_stretch_low");
    const useDelay = instance.master.endsWith("_delay");
    const preRise = `max(0,${delay}-0.625*trise)`;
    const preFall = `max(0,${delay}-0.625*tfall)`;
    const common = `min(${preRise},${preFall})`;
    const delta = `abs((${preRise})-(${preFall}))`;
    let source = target;
    if (stretchHigh || stretchLow) {
      const charging = stretchHigh ? `v(${target})>${threshold}` : `v(${target})<${threshold}`;
      const charge = `1000*(v(vdd)-v(${stateNode}))`;
      const discharge = `1n*${step}/(2*(${delta}))`;
      const current = `(${charging})?(${charge}):(v(${stateNode})>v(vss)?-(${discharge}):0)`;
      const shapeExpression = stretchHigh
        ? `(v(${stateNode})>${threshold})?v(vdd):v(vss)`
        : `(v(${stateNode})>${threshold})?v(vss):v(vdd)`;
      if (spice) lines.push(
        `  ${d("B_str")} vss ${stateNode} i=${current}`,
        `  ${d("C_str")} ${stateNode} vss 1n`,
        `  ${d("R_str")} ${stateNode} vss 1G`,
        `  ${d("B_shape")} ${shapeNode} 0 v=${shapeExpression}`
      );
      else lines.push(
        `  ${d("B_str")} (vss ${stateNode}) bsource i=${current}`,
        `  ${d("C_str")} (${stateNode} vss) capacitor c=1n`,
        `  ${d("R_str")} (${stateNode} vss) resistor r=1G`,
        `  ${d("B_shape")} (${shapeNode} 0) bsource v=${shapeExpression}`
      );
      source = shapeNode;
    }
    if (useDelay) {
      if (spice) lines.push(
        `  ${d("T_common")} ${source} 0 ${del} 0 Z0=50 TD={${common}}`,
        `  ${d("R_term")} ${del} 0 50`
      );
      else lines.push(
        `  ${d("T_common")} (${source} 0 ${del} 0) tline z0=50 td=${common}`,
        `  ${d("R_term")} (${del} 0) resistor r=50`
      );
    } else if (spice) lines.push(`  ${d("B_del")} ${del} 0 v=v(${source})`);
    else lines.push(`  ${d("B_del")} (${del} 0) bsource v=v(${source})`);
  }
  if (spice) {
    lines.push(
      `  ${d("C_slew")} ${cap} 0 1n`,
      `  ${d("R_slew")} ${cap} 0 1G`,
      `  ${d("B_slew")} 0 ${cap} i=${slew}`,
      `  ${d("E_out")} ${outputNode} 0 ${cap} 0 1`
    );
  } else {
    lines.push(
      `  ${d("C_slew")} (${cap} 0) capacitor c=1n`,
      `  ${d("R_slew")} (${cap} 0) resistor r=1G`,
      `  ${d("B_slew")} (0 ${cap}) bsource i=${slew}`,
      `  ${d("E_out")} (${outputNode} 0 ${cap} 0) vcvs gain=1`
    );
  }
  return lines;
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

function dffDefinition(instance: NetlistInstance, name: string, spice: boolean) {
  const settings = parseDffNetlistMaster(instance.master)?.settings ?? DEFAULT_DFF_SETTINGS;
  const threshold = "((v(vdd)+v(vss))/2)";
  const gain = SAMPLE_GAIN;
  const sampleWidth = SAMPLE_PULSE_WIDTH;
  const step = "(v(vdd)-v(vss))";
  const ports = ["q", "qbar", "d", "clk"];
  if (settings.setMode !== "none") ports.push("set");
  if (settings.resetMode !== "none") ports.push("reset");
  ports.push("vdd", "vss");
  const params = ["tcq", "trise", "tfall", "tsetup", "thold"];
  const header = spice
    ? `.subckt ${name} ${ports.join(" ")} ${params.map(key => key + "=0").join(" ")}`
    : [`subckt ${name} (${ports.join(" ")})`, `  parameters ${params.map(key => key + "=0").join(" ")}`];
  const lines: string[] = Array.isArray(header) ? [...header] : [header];
  const b = (ref: string, nodes: string, kind: "v" | "i", expression: string) => {
    lines.push(spice ? `  ${ref} ${nodes} ${kind}=${expression}` : `  ${ref} (${nodes}) bsource ${kind}=${expression}`);
  };
  const tline = (ref: string, nodes: string, delay: string) => {
    lines.push(spice
      ? `  ${ref} ${nodes} Z0=50 TD={${delay}}`
      : `  ${ref} (${nodes}) tline z0=50 td=${delay}`);
  };
  const resistor = (ref: string, nodes: string, value: string) => {
    lines.push(spice ? `  ${ref} ${nodes} ${value}` : `  ${ref} (${nodes}) resistor r=${value}`);
  };
  const capacitor = (ref: string, nodes: string, value: string) => {
    lines.push(spice ? `  ${ref} ${nodes} ${value}` : `  ${ref} (${nodes}) capacitor c=${value}`);
  };
  const rising = settings.clockEdge === "rising";
  const activeClock = rising ? "v(clk)" : "(v(vdd)+v(vss)-v(clk))";
  const setCondition = settings.setMode === "none"
    ? "0"
    : settings.setActiveLevel === "high" ? `v(set)>${threshold}` : `v(set)<${threshold}`;
  const resetCondition = settings.resetMode === "none"
    ? "0"
    : settings.resetActiveLevel === "high" ? `v(reset)>${threshold}` : `v(reset)<${threshold}`;
  const asyncSet = settings.setMode === "asynchronous" ? setCondition : "0";
  const asyncReset = settings.resetMode === "asynchronous" ? resetCondition : "0";
  const syncSet = settings.setMode === "synchronous" ? setCondition : "0";
  const syncReset = settings.resetMode === "synchronous" ? resetCondition : "0";
  const control = `max((${asyncReset})?v(vdd):v(vss),max((${asyncSet})?v(vdd):v(vss),max((${syncReset})?v(vdd):v(vss),(${syncSet})?v(vdd):v(vss))))`;

  b("B_clkact", "n_clkact 0", "v", activeClock);
  tline("T_pw", "n_clkact 0 n_clkact_d 0", sampleWidth);
  resistor("R_pw", "n_clkact_d 0", "50");
  b("B_samp", "n_samp 0", "v",
    `(v(n_clkact)>${threshold})?((v(n_clkact_d)<${threshold})?v(vdd):v(vss)):v(vss)`);

  b("B_dbuf", "n_dbuf 0", "v", "v(d)");
  tline("T_dhist", "n_dbuf 0 n_dhist 0", HISTORY_PULSE_WIDTH);
  resistor("R_dhist", "n_dhist 0", "50");
  b("B_dchange", "n_dchange 0", "v",
    `(abs(((v(d)>${threshold})?1:0)-((v(n_dhist)>${threshold})?1:0))>0.5)?v(vdd):v(vss)`);

  const setupDecay = `1n*${step}/(2*max(tsetup-${HISTORY_PULSE_WIDTH},1e-12))`;
  const holdDecay = `1n*${step}/(2*max(thold-${HISTORY_PULSE_WIDTH},1e-12))`;
  b("B_recent_s", "0 n_recent_s", "i",
    `(tsetup>1e-18)?((v(n_dchange)>${threshold})?((v(vdd)-v(n_recent_s))*${gain}):((v(n_recent_s)>v(vss))?-(${setupDecay}):0)):((v(vss)-v(n_recent_s))*${gain})`);
  capacitor("C_recent_s", "n_recent_s vss", "1n");
  resistor("R_recent_s", "n_recent_s vss", "1G");
  b("B_recent_h", "0 n_recent_h", "i",
    `(thold>1e-18)?((v(n_dchange)>${threshold})?((v(vdd)-v(n_recent_h))*${gain}):((v(n_recent_h)>v(vss))?-(${holdDecay}):0)):((v(vss)-v(n_recent_h))*${gain})`);
  capacitor("C_recent_h", "n_recent_h vss", "1n");
  resistor("R_recent_h", "n_recent_h vss", "1G");
  b("B_rs_buf", "n_rs_buf 0", "v", "v(n_recent_s)");
  tline("T_rs", "n_rs_buf 0 n_recent_s_d 0", SAMPLE_FLAG_DELAY);
  resistor("R_rs", "n_recent_s_d 0", "50");
  b("B_rh_buf", "n_rh_buf 0", "v", "v(n_recent_h)");
  tline("T_rh", "n_rh_buf 0 n_recent_h_d 0", SAMPLE_FLAG_DELAY);
  resistor("R_rh", "n_recent_h_d 0", "50");

  b("B_ctrl", "n_ctrl 0", "v", control);
  b("B_data", "n_data 0", "v",
    `(${syncReset})?v(vss):(${syncSet})?v(vdd):((v(d)>${threshold})?v(vdd):v(vss))`);
  tline("T_data", "n_data 0 n_data_d 0", SAMPLE_DATA_DELAY);
  resistor("R_data", "n_data_d 0", "50");
  b("B_setup_tgt", "n_setup_tgt 0", "v",
    `(tsetup>1e-18)?((v(n_ctrl)>${threshold})?v(vss):((v(n_recent_s_d)>${threshold})?v(vdd):v(vss))):v(vss)`);
  b("B_setup_bad", "0 n_setup_bad", "i",
    `(v(n_samp)>${threshold})?((v(n_setup_tgt)-v(n_setup_bad))*${gain}):0`);
  capacitor("C_setup_bad", "n_setup_bad vss", "1n");
  resistor("R_setup_bad", "n_setup_bad vss", "1G");

  b("B_qstate", "0 n_qstate", "i",
    `(${asyncReset})?((v(vss)-v(n_qstate))*${gain}):((${asyncSet})?((v(vdd)-v(n_qstate))*${gain}):((v(n_samp)>${threshold})?((v(n_data_d)-v(n_qstate))*${gain}):0))`);
  capacitor("C_qstate", "n_qstate vss", "1n");
  resistor("R_qstate", "n_qstate vss", "1G");

  b("B_override", "0 n_override", "i",
    `(v(n_samp)>${threshold})?((v(n_ctrl)-v(n_override))*${gain}):0`);
  capacitor("C_override", "n_override vss", "1n");
  resistor("R_override", "n_override vss", "1G");

  b("B_hclk_src", "n_hclk_src 0", "v", `(thold>1e-18)?v(n_clkact):v(vss)`);
  tline("T_hclk", "n_hclk_src 0 n_hclk_line 0", "max(thold,1e-12)");
  resistor("R_hclk", "n_hclk_line 0", "50");
  b("B_hclk", "n_hclk 0", "v", `(thold>1e-18)?v(n_hclk_line):v(vss)`);
  tline("T_hpw", "n_hclk 0 n_hclk_d 0", sampleWidth);
  resistor("R_hpw", "n_hclk_d 0", "50");
  b("B_samp_post", "n_samp_post 0", "v",
    `(thold>1e-18)?((v(n_hclk)>${threshold})?((v(n_hclk_d)<${threshold})?v(vdd):v(vss)):v(vss)):v(vss)`);

  b("B_hold_tgt", "n_hold_tgt 0", "v",
    `(thold>1e-18)?((v(n_override)>${threshold})?v(vss):((v(n_ctrl)>${threshold})?v(vss):((v(n_recent_h_d)>${threshold})?v(vdd):v(vss)))):v(vss)`);
  b("B_hold_bad", "0 n_hold_bad", "i",
    `(v(n_samp)>${threshold})?((v(vss)-v(n_hold_bad))*${gain}):((v(n_samp_post)>${threshold})?((v(n_hold_tgt)-v(n_hold_bad))*${gain}):0)`);
  capacitor("C_hold_bad", "n_hold_bad vss", "1n");
  resistor("R_hold_bad", "n_hold_bad vss", "1G");

  const outputTarget = `(${asyncReset})?v(vss):((${asyncSet})?v(vdd):((v(n_setup_bad)>${threshold})?${threshold}:((v(n_hold_bad)>${threshold})?${threshold}:((v(n_qstate)>${threshold})?v(vdd):v(vss)))))`;
  b("B_tgt", "n_tgt 0", "v", outputTarget);
  lines.push(...timingOutputStage(instance, spice, "tcq", "q", threshold));
  b("B_qbar", "qbar 0", "v", "(v(vdd)+v(vss))-v(q)");
  lines.push(spice ? `.ends ${name}` : `ends ${name}`);
  return lines;
}

function clockedSamplerLines(
  instance: NetlistInstance,
  spice: boolean,
  target: string,
  threshold: string,
  dataDelay = SAMPLE_DATA_DELAY,
  samplingGain = SAMPLE_GAIN,
  samplingResistance = "1G",
  fallingClock = "(v(vdd)-v(clk))",
  samplingLow = "0"
) {
  const lines: string[] = [];
  const activeClock = instance.master.includes("_clocked_rising")
    ? "v(clk)"
    : fallingClock;
  const b = (ref: string, nodes: string, kind: "v" | "i", expression: string) => {
    lines.push(spice ? `  ${ref} ${nodes} ${kind}=${expression}` : `  ${ref} (${nodes}) bsource ${kind}=${expression}`);
  };
  const tline = (ref: string, nodes: string, delay: string) => {
    lines.push(spice ? `  ${ref} ${nodes} Z0=50 TD={${delay}}` : `  ${ref} (${nodes}) tline z0=50 td=${delay}`);
  };
  const resistor = (ref: string, nodes: string, value: string) => {
    lines.push(spice ? `  ${ref} ${nodes} ${value}` : `  ${ref} (${nodes}) resistor r=${value}`);
  };
  const capacitor = (ref: string, nodes: string, value: string) => {
    lines.push(spice ? `  ${ref} ${nodes} ${value}` : `  ${ref} (${nodes}) capacitor c=${value}`);
  };
  b("B_clkact", "n_clkact 0", "v", activeClock);
  tline("T_pw", "n_clkact 0 n_clkact_d 0", SAMPLE_PULSE_WIDTH);
  resistor("R_pw", "n_clkact_d 0", "50");
  b("B_samp", "n_samp 0", "v",
    `(v(n_clkact)>${threshold})?((v(n_clkact_d)<${threshold})?v(vdd):${samplingLow}):${samplingLow}`);
  b("B_value", "n_value 0", "v", target);
  tline("T_value", "n_value 0 n_value_d 0", dataDelay);
  resistor("R_value", "n_value_d 0", "50");
  b("B_sample", "0 n_state", "i",
    `(v(n_samp)>${threshold})?((v(n_value_d)-v(n_state))*${samplingGain}):0`);
  capacitor("C_state", "n_state 0", "1n");
  resistor("R_state", "n_state 0", samplingResistance);
  return lines;
}

function converterAnalogOutputStage(instance: NetlistInstance, spice: boolean, outputNode: string) {
  const lines: string[] = [];
  const b = (ref: string, nodes: string, kind: "v" | "i", expression: string) => {
    lines.push(spice ? `  ${ref} ${nodes} ${kind}=${expression}` : `  ${ref} (${nodes}) bsource ${kind}=${expression}`);
  };
  const tline = (ref: string, nodes: string, delay: string) => {
    lines.push(spice
      ? `  ${ref} ${nodes} Z0=50 TD={${delay}}`
      : `  ${ref} (${nodes}) tline z0=50 td=${delay}`);
  };
  const resistor = (ref: string, nodes: string, value: string) => {
    lines.push(spice ? `  ${ref} ${nodes} ${value}` : `  ${ref} (${nodes}) resistor r=${value}`);
  };
  const capacitor = (ref: string, nodes: string, value: string) => {
    lines.push(spice ? `  ${ref} ${nodes} ${value}` : `  ${ref} (${nodes}) capacitor c=${value}`);
  };
  if (instance.master.endsWith("_ideal0")) {
    b("B_out", `${outputNode} 0`, "v", "v(n_tgt)");
    return lines;
  }
  if (instance.master.endsWith("_ideal")) {
    tline("T_delay", "n_tgt 0 n_del 0", "max(td,0)");
    resistor("R_term", "n_del 0", "50");
    b("B_out", `${outputNode} 0`, "v", "v(n_del)");
    return lines;
  }
  const log9 = "2.1972245773362196";
  const midpointFactor = "0.3154648767857287";
  const preRise = `max(0,td-${midpointFactor}*trise)`;
  const preFall = `max(0,td-${midpointFactor}*tfall)`;
  tline("T_rise", "n_tgt 0 n_tr 0", preRise);
  tline("T_fall", "n_tgt 0 n_tf 0", preFall);
  resistor("R_tr", "n_tr 0", "50");
  resistor("R_tf", "n_tf 0", "50");
  b("B_sel", "n_del 0", "v", "(v(n_tgt)>v(n_cap))?v(n_tr):v(n_tf)");
  b("B_slew", "0 n_cap", "i",
    `((v(n_del)-v(n_cap))*1n*${log9}/((v(n_del)>v(n_cap))?max(trise,1e-12):max(tfall,1e-12)))`);
  capacitor("C_slew", "n_cap 0", "1n");
  resistor("R_slew", "n_cap n_tgt", "1G");
  b("B_out", `${outputNode} 0`, "v", "v(n_cap)");
  return lines;
}

function converterDigitalOutputStage(
  instance: NetlistInstance,
  spice: boolean,
  outputNode: string,
  threshold: string,
  prefix: string,
  deviceSuffix: string
) {
  if (instance.master.endsWith("_ideal0") || instance.master.endsWith("_ideal")
    || instance.master.endsWith("_parametric")) {
    return timingOutputStage(instance, spice, "td", outputNode, threshold, prefix, deviceSuffix);
  }
  const lines: string[] = [];
  const p = (name: string) => prefix + name;
  const d = (name: string) => name + deviceSuffix;
  const tline = (ref: string, nodes: string, delay: string) => {
    lines.push(spice
      ? `  ${ref} ${nodes} Z0=50 TD={${delay}}`
      : `  ${ref} (${nodes}) tline z0=50 td=${delay}`);
  };
  const resistor = (ref: string, nodes: string, value: string) => {
    lines.push(spice ? `  ${ref} ${nodes} ${value}` : `  ${ref} (${nodes}) resistor r=${value}`);
  };
  const target = p("n_tgt");
  const tr = p("n_tr");
  const tf = p("n_tf");
  const direct = instance.master.endsWith("_direct");
  const riseDirect = direct || instance.master.endsWith("_stretch_high");
  const fallDirect = direct || instance.master.endsWith("_stretch_low");
  const del = direct ? target : p("n_del");
  const cap = p("n_cap");
  const step = "(v(vdd)-v(vss))";
  const riseCurrent = `0.8*${step}*1n/max(trise,1e-12)`;
  const fallCurrent = `0.8*${step}*1n/max(tfall,1e-12)`;
  const slew = `min(max((v(${del})-v(${cap}))*1000,-(${fallCurrent})),(${riseCurrent}))`;
  if (!riseDirect) {
    tline(d("T_rise"), `${target} 0 ${tr} 0`, "max(0,td-0.625*trise)");
    resistor(d("R_tr"), `${tr} 0`, "50");
  }
  if (!fallDirect) {
    tline(d("T_fall"), `${target} 0 ${tf} 0`, "max(0,td-0.625*tfall)");
    resistor(d("R_tf"), `${tf} 0`, "50");
  }
  if (!direct) {
    const riseSource = riseDirect ? `v(${target})` : `v(${tr})`;
    const fallSource = fallDirect ? `v(${target})` : `v(${tf})`;
    lines.push(spice
      ? `  ${d("B_sel")} ${del} 0 v=(v(${target})>${threshold})?${riseSource}:${fallSource}`
      : `  ${d("B_sel")} (${del} 0) bsource v=(v(${target})>${threshold})?${riseSource}:${fallSource}`);
  }
  lines.push(spice
    ? `  ${d("C_slew")} ${cap} 0 1n`
    : `  ${d("C_slew")} (${cap} 0) capacitor c=1n`);
  lines.push(spice
    ? `  ${d("R_slew")} ${cap} 0 1G`
    : `  ${d("R_slew")} (${cap} 0) resistor r=1G`);
  lines.push(spice
    ? `  ${d("B_slew")} 0 ${cap} i=${slew}`
    : `  ${d("B_slew")} (0 ${cap}) bsource i=${slew}`);
  lines.push(spice
    ? `  ${d("E_out")} ${outputNode} 0 ${cap} 0 1`
    : `  ${d("E_out")} (${outputNode} 0 ${cap} 0) vcvs gain=1`);
  return lines;
}

function converterDefinition(instance: NetlistInstance, name: string, spice: boolean) {
  const timingSuffix = /_(?:ideal0|ideal|parametric|direct|delay|stretch_high|stretch_low|stretch_high_delay|stretch_low_delay)$/
    .exec(instance.master)?.[0] ?? "";
  const baseMaster = instance.master.slice(0, instance.master.length - timingSuffix.length);
  const match = /^gmking_(adc|dac)_(\d+)(?:_clocked_(rising|falling))?$/.exec(baseMaster);
  const kind = match?.[1] ?? "adc";
  const bits = Math.max(1, Number(match?.[2] ?? "8"));
  const clocked = !!match?.[3];
  const threshold = "((v(vdd)+v(vss))/2)";
  const outputs = Array.from({ length: bits }, (_, index) => bits - 1 - index);
  const ports = kind === "adc"
    ? ["in", ...outputs.map(bit => `d${bit}`), ...(clocked ? ["clk"] : []), "vdd", "vss"]
    : [...outputs.map(bit => `d${bit}`), "out", ...(clocked ? ["clk"] : []), "vdd", "vss"];
  const params = ["refl", "refh", "refh_vdd", "td", "trise", "tfall"];
  const defaults: Record<string, string> = {
    refl: "0", refh: "0", refh_vdd: "1", td: "0", trise: "0", tfall: "0"
  };
  const header = spice
    ? `.subckt ${name} ${ports.join(" ")} ${params.map(key => key + "=" + defaults[key]).join(" ")}`
    : [`subckt ${name} (${ports.join(" ")})`, `  parameters ${params.map(key => key + "=" + defaults[key]).join(" ")}`];
  const lines: string[] = Array.isArray(header) ? [...header] : [header];
  const b = (ref: string, nodes: string, kind: "v" | "i", expression: string) => {
    lines.push(spice ? `  ${ref} ${nodes} ${kind}=${expression}` : `  ${ref} (${nodes}) bsource ${kind}=${expression}`);
  };
  const tline = (ref: string, nodes: string, delay: string) => {
    lines.push(spice
      ? `  ${ref} ${nodes} Z0=50 TD={${delay}}`
      : `  ${ref} (${nodes}) tline z0=50 td=${delay}`);
  };
  const resistor = (ref: string, nodes: string, value: string) => {
    lines.push(spice ? `  ${ref} ${nodes} ${value}` : `  ${ref} (${nodes}) resistor r=${value}`);
  };
  const capacitor = (ref: string, nodes: string, value: string) => {
    lines.push(spice ? `  ${ref} ${nodes} ${value}` : `  ${ref} (${nodes}) capacitor c=${value}`);
  };
  b("B_refl", "n_refl 0", "v", "refl");
  b("B_refh", "n_refh 0", "v", "(refh_vdd>0.5)?v(vdd):refh");
  b("B_span", "n_span 0", "v", "v(n_refh)-v(n_refl)");
  const bit = (port: string) => `((v(${port})>${threshold})?1:0)`;
  const maxCode = 2 ** bits - 1;
  const quantizedBit = (bitIndex: number) => {
    const rounding = 0.5 + Math.max(1e-9, maxCode * 1e-12);
    const code = "(v(n_u)*" + maxCode + "+" + rounding.toPrecision(17) + ")";
    const divisor = 2 ** bitIndex;
    const nextDivisor = 2 ** (bitIndex + 1);
    return `((floor(${code}/${divisor})-2*floor(${code}/${nextDivisor}))>0.5)?v(vdd):v(vss)`;
  };
  if (kind === "adc") {
    let input = "v(in)";
    if (clocked) {
      lines.push(...clockedSamplerLines(
        instance, spice, "v(in)", threshold, CONVERTER_SAMPLE_DELAY,
        CONVERTER_SAMPLE_GAIN, CONVERTER_SAMPLE_RESISTANCE,
        "(v(vdd)+v(vss)-v(clk))", "v(vss)"
      ));
      tline("T_adc_update", "n_clkact 0 n_adc_update 0", CONVERTER_CODE_DELAY);
      resistor("R_adc_update", "n_adc_update 0", "50");
      b("B_adc_update_buf", "n_adc_update_buf 0", "v", "v(n_adc_update)");
      tline("T_adc_update_d", "n_adc_update_buf 0 n_adc_update_d 0", CONVERTER_CODE_PULSE_WIDTH);
      resistor("R_adc_update_d", "n_adc_update_d 0", "50");
      b("B_adc_update", "n_adc_update_pulse 0", "v",
        `(v(n_adc_update)>${threshold})?((v(n_adc_update_d)<${threshold})?v(vdd):v(vss)):v(vss)`);
      input = "v(n_state)";
    }
    const normalized = `((v(n_span)>1e-12)?max(0,min(1,(${input}-v(n_refl))/max(v(n_span),1e-12))):0)`;
    b("B_u", "n_u 0", "v", normalized);
    for (const bitIndex of outputs) {
      const expression = quantizedBit(bitIndex);
      let bitTarget = expression;
      if (clocked) {
        b(`B_lat${bitIndex}`, `0 n_bit_${bitIndex}`, "i",
          `(v(n_adc_update_pulse)>${threshold})?(((${expression})-v(n_bit_${bitIndex}))*${SAMPLE_GAIN}):0`);
        capacitor(`C_bit_${bitIndex}`, `n_bit_${bitIndex} 0`, "1n");
        resistor(`R_bit_${bitIndex}`, `n_bit_${bitIndex} 0`, "1G");
        bitTarget = `(v(n_bit_${bitIndex})>${threshold})?v(vdd):v(vss)`;
      }
      const prefix = `b${bitIndex}_`;
      b(`B_tgt_b${bitIndex}`, `${prefix}n_tgt 0`, "v", bitTarget);
      lines.push(...converterDigitalOutputStage(
        instance, spice, `d${bitIndex}`, threshold, prefix, `_b${bitIndex}`
      ));
    }
  } else {
    const terms = outputs.map(bitIndex => `(${bit(`d${bitIndex}`)}*${2 ** bitIndex})`);
    const code = `(${terms.join("+")})`;
    const target = `v(n_refl)+max(v(n_span),0)*${code}/${maxCode}`;
    if (clocked) {
      lines.push(...clockedSamplerLines(
        instance, spice, target, threshold, CONVERTER_SAMPLE_DELAY,
        CONVERTER_SAMPLE_GAIN, CONVERTER_SAMPLE_RESISTANCE,
        "(v(vdd)+v(vss)-v(clk))", "v(vss)"
      ));
      b("B_tgt", "n_tgt 0", "v", "v(n_state)");
    } else {
      b("B_tgt", "n_tgt 0", "v", target);
    }
    lines.push(...converterAnalogOutputStage(instance, spice, "out"));
  }
  lines.push(spice ? `.ends ${name}` : `ends ${name}`);
  return lines;
}

function comparatorDefinition(instance: NetlistInstance, name: string, spice: boolean) {
  const clocked = instance.master.includes("_clocked_");
  const ports = clocked ? ["out", "inp", "inn", "clk", "vdd", "vss"] : ["out", "inp", "inn", "vdd", "vss"];
  const params = ["td", "trise", "tfall"];
  const header = spice ? `.subckt ${name} ${ports.join(" ")} ${params.map(key => key + "=0").join(" ")}`
    : [`subckt ${name} (${ports.join(" ")})`, `  parameters ${params.map(key => key + "=0").join(" ")}`];
  const lines: string[] = Array.isArray(header) ? [...header] : [header];
  const expression = "(v(inp)>v(inn))?v(vdd):v(vss)";
  const threshold = "((v(vdd)+v(vss))/2)";
  const prefix = clocked ? "t_" : "";
  const target = prefix + "n_tgt";
  if (clocked) {
    lines.push(...clockedSamplerLines(instance, spice, expression, threshold,
      SAMPLE_DATA_DELAY, SAMPLE_GAIN, "1G", "(v(vdd)+v(vss)-v(clk))", "v(vss)"));
    lines.push(spice
      ? `  B_tgt ${target} 0 v=(v(n_state)>${threshold})?v(vdd):v(vss)`
      : `  B_tgt (${target} 0) bsource v=(v(n_state)>${threshold})?v(vdd):v(vss)`);
  } else {
    lines.push(spice ? `  B_tgt ${target} 0 v=${expression}` : `  B_tgt (${target} 0) bsource v=${expression}`);
  }
  lines.push(...timingOutputStage(instance, spice, "td", "out", threshold, prefix, clocked ? "_t" : ""));
  lines.push(spice ? `.ends ${name}` : `ends ${name}`);
  return lines;
}

function differentialComparatorDefinition(instance: NetlistInstance, name: string, spice: boolean) {
  const clocked = instance.master.includes("_clocked_");
  const ports = clocked ? ["outp", "outn", "inp", "inn", "clk", "vdd", "vss"]
    : ["outp", "outn", "inp", "inn", "vdd", "vss"];
  const params = ["td", "trise", "tfall"];
  const header = spice ? `.subckt ${name} ${ports.join(" ")} ${params.map(key => key + "=0").join(" ")}`
    : [`subckt ${name} (${ports.join(" ")})`, `  parameters ${params.map(key => key + "=0").join(" ")}`];
  const lines: string[] = Array.isArray(header) ? [...header] : [header];
  const threshold = "((v(vdd)+v(vss))/2)";
  const decision = "(v(inp)>v(inn))?v(vdd):v(vss)";
  if (clocked) {
    lines.push(...clockedSamplerLines(instance, spice, decision, threshold,
      SAMPLE_DATA_DELAY, SAMPLE_GAIN, "1G", "(v(vdd)+v(vss)-v(clk))", "v(vss)"));
  }
  const condition = clocked ? `(v(n_state)>${threshold})` : "(v(inp)>v(inn))";
  const targetP = `${condition}?v(vdd):v(vss)`;
  const targetN = `${condition}?v(vss):v(vdd)`;
  lines.push(spice ? `  B_tgtp p_n_tgt 0 v=${targetP}` : `  B_tgtp (p_n_tgt 0) bsource v=${targetP}`);
  lines.push(spice ? `  B_tgtn n_n_tgt 0 v=${targetN}` : `  B_tgtn (n_n_tgt 0) bsource v=${targetN}`);
  lines.push(...timingOutputStage(instance, spice, "td", "outp", threshold, "p_", "_p"));
  lines.push(...timingOutputStage(instance, spice, "td", "outn", threshold, "n_", "_n"));
  lines.push(spice ? `.ends ${name}` : `ends ${name}`);
  return lines;
}

function slicerDefinition(instance: NetlistInstance, name: string, spice: boolean) {
  const clocked = instance.master.includes("_clocked_");
  const ports = clocked ? ["out", "in", "clk", "vdd", "vss"] : ["out", "in", "vdd", "vss"];
  const header = spice ? `.subckt ${name} ${ports.join(" ")}` : `subckt ${name} (${ports.join(" ")})`;
  const levels = Math.max(1, Number(/^gmking_slicer_(\d+)/.exec(instance.master)?.[1] ?? "1"));
  const span = "(v(vdd)-v(vss))";
  const thresholds = Array.from({ length: levels }, (_, index) =>
    `(v(vss)+${span}*${(index + 0.5)}/${levels})`);
  const outputs = Array.from({ length: levels + 1 }, (_, index) => `(v(vss)+${span}*${index}/${levels})`);
  let expression = outputs[levels];
  for (let index = levels - 1; index >= 0; index -= 1) {
    expression = `(v(in)<${thresholds[index]})?${outputs[index]}:${expression}`;
  }
  if (clocked) {
    const lines = [header, ...clockedSamplerLines(instance, spice, expression, "((v(vdd)+v(vss))/2)",
      SAMPLE_DATA_DELAY, SAMPLE_GAIN, "1G", "(v(vdd)+v(vss)-v(clk))", "v(vss)")];
    lines.push(spice
      ? "  B_slc out 0 v=v(n_state)"
      : "  B_slc (out 0) bsource v=v(n_state)");
    lines.push(spice ? `.ends ${name}` : `ends ${name}`);
    return lines;
  }
  return [header, spice ? `  B_slc out 0 v=${expression}` : `  B_slc (out 0) bsource v=${expression}`, spice ? `.ends ${name}` : `ends ${name}`];
}
