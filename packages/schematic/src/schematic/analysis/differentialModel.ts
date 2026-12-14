import { isComplexPassive } from "../complexPassiveModel";
import type { AnalysisPortSelection, NetlistComponent } from "../types";
import { resolveComponentAnalysisModel } from "./componentAnalysisRegistry";
import { smallSignalParameters, smallSignalSetting } from "./smallSignalModel";

type Pair = readonly [string, string];

export function matchDifferentialCircuit(components: NetlistComponent[], ports: Pair[], grounded: Set<string>) {
  const devices = components.filter(({ instance }) => {
    const model = resolveComponentAnalysisModel(instance);
    return model !== "annotation" && model !== "ground" && model !== "currentSource";
  });
  const nets = [...new Set([...ports.flat(), ...devices.flatMap(component => Object.values(component.pins))])];
  const orderedPorts = ports.map(([p, n]) => [nets.indexOf(p), nets.indexOf(n)] as const);
  const neighbors: Array<Array<[number, string]>> = nets.map(() => []);
  const colors = nets.map(name => grounded.has(name) ? "reference:" + name : "net");
  devices.forEach(({ instance, pins }) => {
    const index = colors.length;
    const model = resolveComponentAnalysisModel(instance);
    const interchangeable = ["resistor", "capacitor", "inductor", "impedance", "admittance", "currentProbe", "voltageSource"].includes(model);
    colors.push(instance.type + ":" + Object.keys(pins).sort().join(","));
    neighbors.push([]);
    for (const [pin, net] of Object.entries(pins)) {
      const role = interchangeable ? "terminal"
        : model === "diffAmp" || model === "diffOta" ? pin.slice(0, -1) : pin;
      const netIndex = nets.indexOf(net);
      neighbors[index].push([netIndex, role]);
      neighbors[netIndex].push([index, role]);
    }
  });
  orderedPorts.forEach(([p, n], index) => {
    for (const vertex of new Set([p, n])) colors[vertex] += ":port" + index;
  });
  // Refine electrical adjacency before searching for the port-swapping automorphism.
  let classes = colors;
  for (let iteration = 0; iteration < classes.length; iteration += 1) {
    const ids = new Map<string, string>();
    const next = classes.map((color, index) => {
      const key = JSON.stringify([color, neighbors[index].map(([peer, role]) => role + "=" + classes[peer]).sort()]);
      if (!ids.has(key)) ids.set(key, String(ids.size));
      return ids.get(key)!;
    });
    if (new Set(classes).size === ids.size) break;
    classes = next;
  }
  const mapping = classes.map(() => -1);
  const compatible = (index: number, mate: number) => {
    if (classes[index] !== classes[mate]) return false;
    const mapped = neighbors[index].filter(([peer]) => mapping[peer] >= 0)
      .map(([peer, role]) => mapping[peer] + ":" + role).sort();
    const expected = neighbors[mate].filter(([peer]) => mapping[peer] >= 0)
      .map(([peer, role]) => peer + ":" + role).sort();
    return JSON.stringify(mapped) === JSON.stringify(expected);
  };
  for (const [p, n] of orderedPorts) {
    if ((mapping[p] >= 0 && mapping[p] !== n) || (mapping[n] >= 0 && mapping[n] !== p) || !compatible(p, n)) return;
    mapping[p] = n;
    mapping[n] = p;
  }
  let visits = 2000;
  const search = (): boolean => {
    if (--visits < 0) return false;
    let index = -1;
    let candidates: number[] = [];
    for (const [vertex, assigned] of mapping.entries()) {
      if (assigned >= 0) continue;
      const options = mapping.flatMap((peer, mate) => peer < 0 && compatible(vertex, mate) ? [mate] : []);
      if (!options.length) return false;
      if (index < 0 || options.length < candidates.length) {
        index = vertex;
        candidates = options;
        if (options.length === 1) break;
      }
    }
    if (index < 0) return devices.every(({ instance, pins }, device) => {
      if (instance.type !== "diffAmp" && instance.type !== "diffOta") return true;
      const target = devices[mapping[nets.length + device] - nets.length].pins;
      const swapsInput = nets[mapping[nets.indexOf(pins.inp)]] === target.inn;
      const swapsOutput = nets[mapping[nets.indexOf(pins.outp)]] === target.outn;
      return swapsInput === swapsOutput;
    });
    if (candidates.includes(index)) candidates = [index, ...candidates.filter(mate => mate !== index)];
    for (const mate of candidates) {
      mapping[index] = mate;
      mapping[mate] = index;
      if (search()) return true;
      mapping[index] = -1;
      mapping[mate] = -1;
    }
    return false;
  };
  if (search()) return devices.flatMap((left, index) => {
    const mate = mapping[nets.length + index] - nets.length;
    return mate > index ? [[left, devices[mate]] as const] : [];
  });
}

export function matchDefaultSmallSignal(
  pairs: ReadonlyArray<readonly [NetlistComponent, NetlistComponent]>,
  existing: AnalysisPortSelection["smallSignal"],
  valueOf: (component: NetlistComponent) => string
) {
  const smallSignal = { ...existing };
  const mismatched: string[] = [];
  const assumed: string[] = [];
  for (const [left, right] of pairs) {
    const a = left.instance;
    const b = right.instance;
    const parameters = smallSignalParameters(a.type);
    if (!parameters) {
      if ((left.def.valueKey || isComplexPassive(a.type)) && valueOf(left) !== valueOf(right)) mismatched.push(a.ref + " / " + b.ref);
      continue;
    }
    let usesDefaults = false;
    let differs = false;
    const values = { ...smallSignal[b.id] };
    for (const name of Object.keys(parameters)) {
      const first = smallSignalSetting(a, existing, name).trim();
      const second = smallSignalSetting(b, existing, name).trim();
      if (first === "" && second === "") {
        values[name] = name + "_" + a.ref.replace(/[^a-zA-Z0-9]/g, "_");
        usesDefaults = true;
      } else if (first !== second) differs = true;
    }
    smallSignal[b.id] = values;
    if (usesDefaults) assumed.push(a.ref + " / " + b.ref);
    if (differs) mismatched.push(a.ref + " / " + b.ref);
  }
  return { smallSignal, mismatched, assumed };
}
