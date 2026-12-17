import type { NetlistDesign, NetlistFormat, NetlistInstance } from "./model";

interface GeneratedDefinitionSet {
  names: Map<string, string>;
  lines: string[];
}

export function fixedSwitchDefinitions(
  design: NetlistDesign,
  format: NetlistFormat,
  usedNames: Iterable<string>
): GeneratedDefinitionSet {
  return generatedDefinitions(design, usedNames, "fixedSwitch", (instance, name) => {
    const spice = format === "spice";
    const keys = orderedKeys(instance.params, "r");
    const ports = ["common", ...keys.map((_, index) => `throw${index + 1}`)];
    const lines = [
      spice ? `.subckt ${name} ${ports.join(" ")}` : `subckt ${name} (${ports.join(" ")})`
    ];
    keys.forEach((key, index) => {
      const value = instance.params[key];
      lines.push(spice
        ? `  R${index + 1} common throw${index + 1} ${value}`
        : `  R${index + 1} (common throw${index + 1}) resistor r=${value}`);
    });
    lines.push((spice ? ".ends " : "ends ") + name);
    return lines;
  });
}

export function sumDefinitions(
  design: NetlistDesign,
  format: NetlistFormat,
  usedNames: Iterable<string>
): GeneratedDefinitionSet {
  return generatedDefinitions(design, usedNames, "sum", (instance, name) => {
    const spice = format === "spice";
    const keys = orderedKeys(instance.params, "s");
    const headerPorts = ["out", ...keys.map((_, index) => `in${index + 1}`)];
    const lines = [
      spice ? `.subckt ${name} ${headerPorts.join(" ")}` : `subckt ${name} (${headerPorts.join(" ")})`
    ];
    keys.forEach((key, index) => {
      const previous = index === 0 ? "out" : `n${index}`;
      const next = index === keys.length - 1 ? "0" : `n${index + 1}`;
      const gain = instance.params[key];
      lines.push(spice
        ? `  E${index + 1} ${previous} ${next} in${index + 1} 0 ${gain}`
        : `  E${index + 1} (${previous} ${next} in${index + 1} 0) vcvs gain=${gain}`);
    });
    lines.push((spice ? ".ends " : "ends ") + name);
    return lines;
  });
}

export function printGeneratedBlockInstance(
  instance: NetlistInstance,
  names: ReadonlyMap<string, string>,
  format: NetlistFormat
) {
  const master = names.get(instance.master) ?? instance.master;
  const nodes = instance.nodes.join(" ");
  if (format === "spectre") return `${instance.ref} (${nodes}) ${master}`;
  const ref = instance.ref.toUpperCase().startsWith("X") ? instance.ref : `X${instance.ref}`;
  return `${ref} ${nodes} ${master}`;
}

function generatedDefinitions(
  design: NetlistDesign,
  usedNames: Iterable<string>,
  kind: "fixedSwitch" | "sum",
  definition: (instance: NetlistInstance, name: string) => string[]
): GeneratedDefinitionSet {
  const sheets = design.sheets ?? [design];
  const instances = sheets.flatMap(sheet => sheet.instances);
  const occupied = new Set([
    ...sheets.map(sheet => sheet.name.toLowerCase()),
    ...[...usedNames].map(name => name.toLowerCase()),
    ...instances.filter(instance => instance.kind !== kind).map(instance => instance.master.toLowerCase())
  ]);
  const names = new Map<string, string>();
  const lines: string[] = [];
  for (const instance of instances) {
    if (instance.kind !== kind || names.has(instance.master)) continue;
    let name = instance.master;
    for (let suffix = 2; occupied.has(name.toLowerCase()); suffix += 1) name = `${instance.master}_${suffix}`;
    occupied.add(name.toLowerCase());
    names.set(instance.master, name);
    lines.push(...definition(instance, name), "");
  }
  return { names, lines };
}

function orderedKeys(params: Record<string, string>, prefix: string) {
  return Object.keys(params)
    .filter(key => new RegExp(`^${prefix}\\d+$`).test(key))
    .sort((first, second) => Number(first.slice(prefix.length)) - Number(second.slice(prefix.length)));
}
