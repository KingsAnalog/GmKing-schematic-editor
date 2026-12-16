import { amplifierNumber, amplifierParameters, isBehavioralAmplifier, isDifferentialAmplifier, isSingleInputAmplifier,
  validAmplifierNumber, type AmplifierParameters } from "../amplifierModel";
import { isNonlinearAnalogBuffer, nonlinearAnalogBufferDiagnostic, singleInputAmplifierParameters } from "../singleInputAmplifierModel";
import { fixedSwitchPlan } from "../fixedSwitchModel";
import { switchNetlistParameters } from "../switchModel";
import { sumPlan } from "../sumModel";
import { multiplyGainRaw, multiplyPlan } from "../multiplyModel";
import {
  continuousFunctionBlockDiagnostic,
  DIFFERENTIATOR_HIGH_FREQUENCY_KEY,
  FILTER_F0_VALUE_KEY,
  FILTER_Q_VALUE_KEY,
  FUNCTION_BLOCK_LEAK_FREQUENCY_KEY,
  functionBlockFieldValue,
  isContinuousFunctionBlockType,
  type ContinuousFunctionBlockValues
} from "../continuousFunctionBlockModel";
import { filterKindForInstance, functionBlockTimeDomainForInstance } from "../functionBlockModel";
import { delayDiagnostic, delayTimeValue } from "../delayModel";
import {
  digitalInputPinIds,
  digitalKind,
  digitalOutputPinIds,
  digitalSupplyPinIds,
  digitalTimingValue,
  isDigitalLogicType,
  slicerLevelCount
} from "../digitalModel";
import { componentClockForInstance } from "../clockModel";
import {
  CONVERTER_REF_HIGH_VALUE_KEY,
  CONVERTER_REF_LOW_VALUE_KEY,
  converterBitsResolution,
  converterBitsValue,
  converterReferenceValue
} from "../converterModel";
import {
  DFF_TIMING_KEYS,
  dffNetlistMaster,
  dffSettings,
  dffTimingSuffix,
  dffTimingValue,
  type DffTimingKey
} from "../dffModel";
import { bitWaveform, noiseWaveform, rampWaveform, type VoltageWaveformPoint } from "../voltageWaveformModel";
import { buildWindingPlan, type WindingSegment } from "../windingModel";
import { complexPassiveEquivalent, isComplexPassive } from "../complexPassiveModel";
import {
  CONTROLLED_SOURCE_TYPES, controlProbeDiagnostic, currentProbePinPairs, findControlProbe, isControlledSource, isCurrentControlled
} from "../controlledSourceModel";
import { extractNetlist } from "../netlist";
import { netMembersForPin, resolveSchematicNets, type NetResolution } from "../netResolution";
import { netMembers, parseBusName } from "../busName";
import { parseEngineeringValue } from "../../shared/engineeringUnits";
import {
  isVoltageSourceType,
  SINE_MODE_KEY,
  voltageSourcePairCount,
  voltageSourceType,
  type VoltageSourceType
} from "../voltageSourceModel";
import { blockPorts, PORT_TERMINAL, sheetPorts } from "../hierarchyPins";
import type {
  ComponentInstance,
  ComponentType,
  ExtractedNetlist,
  SchematicDocument
} from "../types";
import type {
  NetlistBuildOptions,
  NetlistDesign,
  NetlistDiagnostic,
  NetlistInstance,
  NetlistParameter
} from "./model";
import {
  defaultDeviceConfig,
  normalizeDeviceConfig,
  NETLIST_MODEL_VALUE_KEY,
  DIODE_INSTANCE_PARAMETERS,
  diodeModelOverride,
  type DeviceKind,
  type NetlistDeviceConfig
} from "./profiles";

const SKIP_TYPES = new Set<ComponentType>(["gnd", "vdd", "annotation", "rectangle", "triangle", "polyline", "arc", "circle", "polygon", "voltageProbe"]);
const PASSIVE_TYPES = new Set<ComponentType>(["resistor", "capacitor", "inductor"]);
const SOURCE_TYPES = new Set<ComponentType>(["voltageSource", "currentSource", "battery"]);
const MOS_TYPES = new Set<ComponentType>(["nmos", "pmos"]);
const BJT_TYPES = new Set<ComponentType>(["npn", "pnp"]);
const SUPPORTED_TYPES = new Set<ComponentType>([
  ...SKIP_TYPES,
  ...PASSIVE_TYPES,
  ...SOURCE_TYPES,
  ...MOS_TYPES,
  ...BJT_TYPES,
  "diode", "admittance", "impedance", "switch", "spntSwitch", "transmissionGate", "iprobe", "diffIProbe",
  "opAmp", "ota", "diffAmp", "diffOta", "analogBuffer", "amp", "gm", "plus", "multiply",
  "integrator", "differentiator", "filter", "delay",
  "inverter", "digitalBuffer", "and", "nand", "or", "nor", "xor", "xnor",
  "comparator", "diffComparator", "slicer", "dff", "adc", "dac",
  ...CONTROLLED_SOURCE_TYPES
]);

const REF_PREFIX: Partial<Record<ComponentType, string>> = {
  resistor: "R",
  capacitor: "C",
  inductor: "L",
  diode: "D",
  voltageSource: "V",
  battery: "V",
  currentSource: "I",
  npn: "Q",
  pnp: "Q"
};

const PASSIVE_DEFAULT: Record<"resistor" | "capacitor" | "inductor", string> = {
  resistor: "1k",
  capacitor: "1p",
  inductor: "1n"
};

const PASSIVE_PARAM: Record<"resistor" | "capacitor" | "inductor", string> = {
  resistor: "r",
  capacitor: "c",
  inductor: "l"
};

const PASSIVE_MASTER: Record<"resistor" | "capacitor" | "inductor", string> = {
  resistor: "R",
  capacitor: "C",
  inductor: "L"
};

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const cleanNumber = (value: number) => String(Number(value.toPrecision(12)));

export function buildStructuralNetlist(
  document: SchematicDocument,
  options: NetlistBuildOptions = {}
): NetlistDesign {
  const config: NetlistDeviceConfig = normalizeDeviceConfig({
    ...options.config,
    process: options.config?.process ?? document.netlistProcess
  });
  const defaultDevices = defaultDeviceConfig(config.process).devices;
  const resolution = resolveSchematicNets(document);
  const extracted = extractNetlist(document, resolution);
  const diagnostics: NetlistDiagnostic[] = [];
  const instances: NetlistInstance[] = [];
  const windings = buildWindingPlan(document);
  const windingRefs = new Map<WindingSegment, string>();
  const refs = new Set<string>();
  const emittedRefs = new Set(extracted.components.map(({ instance }) => instance.ref.toLowerCase()));
  const uniqueRef = (preferred: string) => {
    let ref = preferred;
    for (let suffix = 2; emittedRefs.has(ref.toLowerCase()); suffix++) ref = preferred + "_" + suffix;
    emittedRefs.add(ref.toLowerCase());
    return ref;
  };
  const probeRefs = new Map(extracted.components.flatMap(({ instance }) => {
    if (instance.type !== "iprobe" && instance.type !== "diffIProbe" || !IDENTIFIER.test(instance.ref)) return [];
    const base = instance.ref.toUpperCase().startsWith("V") ? instance.ref : "V" + instance.ref;
    const preferred = instance.type === "iprobe" ? [base] : [base + "_P", base + "_N"];
    const names = preferred.map(ref => ref === instance.ref ? ref : uniqueRef(ref));
    return [[instance.id, names] as const];
  }));
  const appendMutual = (componentId: string, ref: string, first: string, second: string, k: string) => {
    instances.push({ componentId, ref: uniqueRef(ref), kind: "mutual", type: "inductor", master: "mutual_inductor",
      nodes: [], coupledRefs: [first, second], params: { k } });
  };
  const parameters: NetlistParameter[] = [];
  const parameterByLower = new Map<string, NetlistParameter>();

  const report = (
    code: string,
    severity: NetlistDiagnostic["severity"],
    message: string,
    componentId?: string,
    pinId?: string,
    netName?: string
  ) => {
    diagnostics.push({ code, severity, message, componentId, pinId, netName });
  };

  const deviceModel = (kind: DeviceKind, instance: ComponentInstance) => {
    const override = instance.values[NETLIST_MODEL_VALUE_KEY]?.trim() ?? "";
    const master = kind === "diode"
      ? diodeModelOverride(override) || diodeModelOverride(config.devices.diode) || defaultDevices.diode
      : override || config.devices[kind];
    if (IDENTIFIER.test(master)) return master;
    const fallback = defaultDevices[kind];
    report(
      master ? "INVALID_MODEL" : "MISSING_MODEL", "error",
      master ? `${instance.ref} has an invalid model name "${master}"; using ${fallback}.`
        : `${instance.ref} has no model selected; using ${fallback}.`,
      instance.id
    );
    return fallback;
  };

  const formalPorts = options.hierarchy ? sheetPorts(document.components) : [];
  const formalBits = formalPorts.flatMap(port => netMembers(port.name));
  const bitNames = busNodeNames([...resolution.nets.keys(), ...formalBits]);
  const nodeName = (name: string) => bitNames.get(name) ?? name;
  const portInfo = options.hierarchy
    ? { ports: formalBits.map(nodeName), invalid: [], hasGnd: false, hasVdd: false }
    : collectPorts(document, extracted, resolution, nodeName);
  portInfo.invalid.forEach((name) => {
    report("INVALID_PORT_NAME", "error", `Port name "${name}" is not a valid SPICE identifier.`);
  });
  for (const { label, status, message } of resolution.labelStates.values()) {
    if (status === "conflict") report("NAME_COLLISION", "error", `Label "${label.name}": ${message}`, undefined, undefined, label.name);
  }
  for (const { pin, expected, actual } of resolution.widthMismatches) {
    report("BUS_WIDTH_MISMATCH", "error", `${pin.componentRef}.${pin.pinId} expects ${expected} bit(s), but the connected wire carries ${actual}. Select a single bit with a Net Label such as OUT<3> on a separate wire.`,
      pin.componentId, pin.pinId);
  }
  const { names: canonicalNames, nextName } = canonicalNetNames(
    extracted,
    resolution,
    portInfo.ports,
    portInfo.hasGnd ? "GND" : options.hierarchy ? "0" : null,
    portInfo.hasVdd ? "VDD" : null,
    nodeName
  );
  const formalByNet = new Map<string, string>();
  const aliases: Array<{ portId: string; name: string; net: string }> = [];
  if (options.hierarchy) {
    for (const port of formalPorts) {
      const bits = netMembers(port.name);
      const internal = netMembersForPin(resolution, port.id, PORT_TERMINAL);
      if (bits.some((_bit, index) => !isBoundNet(resolution, internal[index]))) {
        report("PORT_UNCONNECTED", "warning", `Port ${port.name} is not connected inside its sheet.`, port.id);
      }
      internal.forEach((net, index) => {
        const name = nodeName(bits[index]);
        const alias = net === "0" ? "0" : formalByNet.get(net);
        if (alias) aliases.push({ portId: port.id, name, net: alias });
        else formalByNet.set(net, name);
      });
    }
    const formalNames = new Set(portInfo.ports);
    for (const [internal, emitted] of canonicalNames) {
      if (formalNames.has(emitted) && !formalByNet.has(internal)) canonicalNames.set(internal, nextName());
    }
    formalByNet.forEach((name, internal) => canonicalNames.set(internal, name));
  }
  const canonical = (netName: string) => canonicalNames.get(netName) ?? netName;
  const syntheticNets = new Map<string, string>();
  const netForPin = (entry: ExtractedNetlist["components"][number], pinId: string) => {
    const internal = entry.pins[pinId] ?? "";
    if (internal) return canonical(internal);
    const key = `${entry.instance.id}:${pinId}`;
    let netName = syntheticNets.get(key);
    if (!netName) {
      netName = nextName();
      syntheticNets.set(key, netName);
    }
    return netName;
  };

  const addParameter = (rawName: string, value: string, componentId?: string) => {
    let name = rawName.trim();
    if (!IDENTIFIER.test(name)) {
      name = name.replace(/[^A-Za-z0-9_]/g, "_");
      if (!/^[A-Za-z_]/.test(name)) name = `p_${name}`;
    }
    const existing = parameterByLower.get(name.toLowerCase());
    if (existing) {
      if (existing.value !== value) {
        report(
          "PARAM_CONFLICT",
          "warning",
          `Parameter ${existing.name} keeps its first default ${existing.value}; ${value} was ignored.`,
          componentId
        );
      }
      return existing.name;
    }
    const parameter = { name, value };
    parameters.push(parameter);
    parameterByLower.set(name.toLowerCase(), parameter);
    return name;
  };

  const expression = (
    raw: string,
    fallbackName: string,
    fallbackValue: string,
    label: string,
    componentId: string,
    options: { positive?: boolean; nonnegative?: boolean; silentEmpty?: boolean } = {}
  ) => {
    const value = raw.trim();
    if (value) {
      const parsed = parseEngineeringValue(value);
      if (parsed !== null && Number.isFinite(parsed)
        && (!options.positive || parsed > 0) && (!options.nonnegative || parsed >= 0)) {
        return value.replace(/\s+/g, "").replace(/[µμ]/g, "u");
      }
      if (IDENTIFIER.test(value)) {
        return addParameter(value, fallbackValue, componentId);
      }
      report(
        "INVALID_VALUE",
        "error",
        `${label} "${value}" is not numeric; using parameter ${fallbackName}=${fallbackValue}.`,
        componentId
      );
    } else if (!options.silentEmpty) {
      report(
        "DEFAULT_PARAM",
        "warning",
        `${label} is empty; using parameter ${fallbackName}=${fallbackValue}.`,
        componentId
      );
    }
    return addParameter(fallbackName, fallbackValue, componentId);
  };

  for (const entry of extracted.components) {
    const { instance } = entry;
    if (instance.temporarilyDeleted || instance.type === "sheetPort" || SKIP_TYPES.has(instance.type)) continue;
    const net = (pinId: string) => netForPin(entry, pinId);

    if (!IDENTIFIER.test(instance.ref)) {
      report("INVALID_REF", "error", `${instance.ref || "Instance"} has an invalid reference designator.`, instance.id);
      continue;
    }
    const refKey = instance.ref.toLowerCase();
    if (refs.has(refKey)) {
      report("DUPLICATE_REF", "error", `Reference ${instance.ref} is used more than once.`, instance.id);
      continue;
    }
    refs.add(refKey);

    if (options.hierarchy && instance.type === "sheetBlock") {
      const ports = blockPorts(instance).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
      const nodes = ports.flatMap(port => {
        const bits = netMembers(port.name);
        const internal = netMembersForPin(resolution, instance.id, port.id);
        const names = bits.map((_bit, index) => internal[index] ? canonical(internal[index]) : nextName());
        if (bits.some((_bit, index) => !isBoundNet(resolution, internal[index]))) {
          report("UNBOUND_PORT", "error", `${instance.ref}.${port.name} is unbound; using ${names.join(" ")}.`, instance.id, port.id, names[0]);
        }
        return names;
      });
      instances.push({ componentId: instance.id, ref: instance.ref, master: instance.values["sheet:name"],
        kind: "subckt", type: "sheetBlock", nodes, params: {} });
      continue;
    }

    if (!SUPPORTED_TYPES.has(instance.type)) {
      report(
        "UNSUPPORTED_DEVICE",
        "error",
        `${instance.ref} (${instance.type}) is not supported by the structural netlist.`,
        instance.id
      );
      continue;
    }

    const expectedPrefix = REF_PREFIX[instance.type];
    if (expectedPrefix && !instance.ref.toUpperCase().startsWith(expectedPrefix)) {
      report(
        "INVALID_REF_PREFIX",
        "error",
        `${instance.ref} must start with ${expectedPrefix} for ${instance.type}.`,
        instance.id
      );
      continue;
    }

    const pinNet = (pinId: string) => {
      const netName = net(pinId);
      const internal = entry.pins[pinId] ?? "";
      if (!internal) {
        report("FLOATING_PIN", "error", `${instance.ref}.${pinId} is not connected; using ${netName}.`, instance.id, pinId, netName);
      } else if (netName !== "0" && netName !== "GND" && !IDENTIFIER.test(netName)) {
        report(
          "INVALID_NET_NAME",
          "error",
          `Net "${netName}" on ${instance.ref}.${pinId} is not a valid SPICE identifier.`,
          instance.id,
          pinId,
          netName
        );
      }
      return netName;
    };

    if (isBehavioralAmplifier(instance.type)) {
      const type = instance.type;
      let params: AmplifierParameters;
      try {
        params = amplifierParameters({ ...instance, type }, ({ field, raw, unit, fallback }) => {
          const value = amplifierNumber(raw, unit);
          if (value !== null && validAmplifierNumber(field, value)) return String(value);
          if (value === null && IDENTIFIER.test(raw)) return addParameter(raw, fallback, instance.id);
          throw new Error(instance.ref + "." + field + ": use a valid amplifier value or parameter name.");
        }, undefined, true);
      } catch (error) {
        report("INVALID_AMPLIFIER_MODEL", "error", (error as Error).message, instance.id);
        continue;
      }
      const visible = (id: string) => entry.def.pins.some(pin => pin.id === id);
      const hiddenVdd = [...resolution.nets.keys()].find(name => canonical(name) === "VDD");
      const vdd = visible("vdd") ? pinNet("vdd") : hiddenVdd === undefined ? "VDD" : canonical(hiddenVdd);
      const vss = visible("vss") ? pinNet("vss") : canonical("0");
      if (params.headroom !== undefined) {
        const vddNet = visible("vdd") ? entry.pins.vdd : hiddenVdd;
        const connectedRail = (name: string, internal: string | undefined) =>
          name === "0" || name === "GND" || portInfo.ports.includes(name) || options.globalNets?.includes(name)
          || !!internal && resolution.nets.get(internal)?.pins.some(pin => pin.componentId !== instance.id
            && (!isBehavioralAmplifier(pin.componentType) || pin.pinId !== "vdd" && pin.pinId !== "vss"));
        if (vdd === vss || !connectedRail(vdd, vddNet) || !connectedRail(vss, entry.pins.vss)) {
          report("AMPLIFIER_SUPPLY_REQUIRED", "error", instance.ref + ": output swing limits require connected supply rails.", instance.id, "vdd");
          continue;
        }
      }
      const ref = instance.ref.toUpperCase().startsWith("X") ? instance.ref : uniqueRef("X" + instance.ref);
      const signalPins = isDifferentialAmplifier(type) ? ["inp", "inn", "outp", "outn"] : ["inp", "inn", "out"];
      const master = "gmking_" + type.toLowerCase() + "_" + Object.keys(params).join("_").toLowerCase();
      instances.push({ componentId: instance.id, ref, master, type, kind: "amplifier",
        nodes: [...signalPins.map(pinNet), vdd, vss], params });
      continue;
    }

    if (isSingleInputAmplifier(instance.type)) {
      if (isNonlinearAnalogBuffer(instance)) {
        report("UNSUPPORTED_AMPLIFIER_MODE", "error", nonlinearAnalogBufferDiagnostic(instance.ref), instance.id);
        continue;
      }
      let plan: ReturnType<typeof singleInputAmplifierParameters>;
      try {
        plan = singleInputAmplifierParameters(instance, ({ field, raw, unit, fallback }) => {
          const value = amplifierNumber(raw, unit);
          if (value !== null && validAmplifierNumber(field, value)) return String(value);
          if (value === null && IDENTIFIER.test(raw)) {
            const defaultValue = field === "gain" ? (instance.type === "gm" ? "1m" : "1") : fallback;
            return addParameter(raw, defaultValue, instance.id);
          }
          throw new Error(instance.ref + "." + field + ": use a valid amplifier value or parameter name.");
        });
      } catch (error) {
        report("INVALID_AMPLIFIER_MODEL", "error", (error as Error).message, instance.id);
        continue;
      }
      const ref = instance.ref.toUpperCase().startsWith("X") ? instance.ref : uniqueRef("X" + instance.ref);
      const params = { ...plan.params, polarity: plan.sign };
      const typeKey = instance.type === "analogBuffer" ? "buffer" : instance.type;
      const master = "gmking_" + typeKey + "_" + Object.keys(params).join("_").toLowerCase();
      instances.push({
        componentId: instance.id, ref, master, type: instance.type, kind: "amplifier",
        nodes: [pinNet("in"), pinNet("out")], params
      });
      continue;
    }

    if (isComplexPassive(instance.type)) {
      try {
        const { series, params } = complexPassiveEquivalent(instance,
          (name, fallback) => addParameter(name, fallback, instance.id));
        const elements = Object.keys(params).map(key => key[0]).join("") || (series ? "short" : "open");
        const master = `gmking_${series ? "z" : "y"}_${elements}`;
        instances.push({
          componentId: instance.id, ref: uniqueRef("X_" + instance.ref), master, type: instance.type,
          kind: "complexPassive", nodes: [pinNet("p"), pinNet("n")], params
        });
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        report("INVALID_VALUE", "error", error.message, instance.id);
      }
      continue;
    }

    if (PASSIVE_TYPES.has(instance.type)) {
      const passive = instance.type as "resistor" | "capacitor" | "inductor";
      const configKey: DeviceKind = passive;
      const selectedMaster = deviceModel(configKey, instance);
      const value = expression(
        instance.values.main ?? "",
        `${instance.ref}_VALUE`,
        PASSIVE_DEFAULT[passive],
        `${instance.ref} value`,
        instance.id
      );
      const nodes = [pinNet("p"), pinNet("n")];
      if (passive === "inductor") {
        const segments = windings.segments.get(instance.id)!;
        const primitive = selectedMaster.toUpperCase() === "L";
        if (segments.length > 1 && !primitive) {
          report("UNSUPPORTED_INDUCTOR_TAP", "error",
            `${instance.ref} needs the ideal L model to export its center tap.`, instance.id, "ct");
          continue;
        }
        if (primitive) {
          for (const segment of segments) {
            const ref = segment.suffix ? uniqueRef(instance.ref + segment.suffix) : instance.ref;
            const numeric = parseEngineeringValue(value);
            const params: Record<string, string> = segment.divisor === 1 ? { value }
              : numeric === null ? { value, divisor: String(segment.divisor) } : { value: String(numeric / segment.divisor) };
            windingRefs.set(segment, ref);
            instances.push({ componentId: instance.id, ref, nodes: [pinNet(segment.from), pinNet(segment.to)],
              type: passive, kind: "primitive", master: "L", params });
          }
          continue;
        }
      }
      if (selectedMaster.toUpperCase() === PASSIVE_MASTER[passive]) {
        instances.push({
          componentId: instance.id,
          ref: instance.ref,
          master: PASSIVE_MASTER[passive],
          type: instance.type,
          kind: "primitive",
          nodes,
          params: { value }
        });
      } else {
        instances.push({
          componentId: instance.id,
          ref: instance.ref,
          master: selectedMaster,
          type: instance.type,
          kind: "modeledPassive",
          nodes,
          params: { [PASSIVE_PARAM[passive]]: value }
        });
      }
      continue;
    }

    if (instance.type === "diode") {
      const params: Record<string, string> = {};
      for (const [key, fallback] of Object.entries(DIODE_INSTANCE_PARAMETERS)) {
        const raw = instance.values["diode:" + key]?.trim();
        params[key] = raw ? expression(
          raw, instance.ref + "_" + key.toUpperCase(), fallback, instance.ref + " " + key.toUpperCase(),
          instance.id, { positive: true }
        ) : fallback;
      }
      instances.push({
        componentId: instance.id, ref: instance.ref, type: "diode", kind: "diode",
        master: deviceModel("diode", instance), nodes: [pinNet("a"), pinNet("k")], params
      });
      continue;
    }

    if (instance.type === "switch") {
      const hasControl = entry.def.pins.some(pin => pin.id === "ctrl");
      const closed = entry.def.symbol === "switch-closed";
      const ground = options.hierarchy && portInfo.ports.includes("GND") ? "GND" : canonical("0");
      const namedVdd = portInfo.ports.includes("VDD") || options.globalNets?.includes("VDD");
      const control = hasControl ? pinNet("ctrl") : closed ? (namedVdd ? "VDD" : canonical("VDD")) : ground;
      if (closed && !hasControl && !namedVdd && !resolution.nets.has("VDD")) {
        report("SWITCH_SUPPLY_MISSING", "warning",
          `${instance.ref} needs a VDD network for its implicit control connection.`, instance.id, "ctrl", control);
      }
      const params = switchNetlistParameters(instance, hasControl, (label, value) => {
        report("INVALID_VALUE", "error", `${instance.ref}: invalid ${label.toLowerCase()} "${value}"; using the default.`, instance.id);
      });
      const ref = instance.ref.startsWith("S") ? instance.ref : uniqueRef("S" + instance.ref);
      instances.push({ componentId: instance.id, ref, type: instance.type, kind: "switch", master: "relay",
        nodes: [pinNet("p"), pinNet("n"), control, ground], params });
      continue;
    }

    if (instance.type === "spntSwitch") {
      const plan = fixedSwitchPlan(instance, {
        visiblePins: entry.def.pins.map(pin => pin.id),
        controlConnected: pinId => {
          const internal = entry.pins[pinId];
          const net = internal ? resolution.nets.get(internal) : undefined;
          return !!net && (net.pins.length > 1 || net.wireIds.length > 0);
        },
        invalid: (label, value) => {
          report("INVALID_VALUE", "error",
            `${instance.ref}: invalid ${label.toLowerCase()} "${value}"; using the default.`, instance.id);
        }
      });
      for (const message of plan.errors) report("SWITCH_STATE_REQUIRED", "error", message, instance.id);
      for (const message of plan.notes) report("SWITCH_CONTROL_IGNORED", "warning", message, instance.id);
      if (plan.errors.length > 0 || plan.branches.length === 0) continue;
      if (instance.type === "spntSwitch") {
        const params = Object.fromEntries(plan.branches.map((branch, index) => [`r${index + 1}`, branch.resistance]));
        const master = "gmking_spnt_" + plan.branches.length + "_"
          + plan.branches.map(branch => generatedNameToken(branch.resistance)).join("_");
        instances.push({
          componentId: instance.id,
          ref: instance.ref,
          master,
          type: instance.type,
          kind: "fixedSwitch",
          nodes: [pinNet("common"), ...plan.branches.map(branch => pinNet(branch.to))],
          params
        });
        continue;
      }
      plan.branches.forEach((branch, index) => {
        const ref = uniqueRef("R" + instance.ref + (plan.branches.length > 1 ? "_" + (index + 1) : ""));
        instances.push({
          componentId: instance.id, ref, master: "R", type: "resistor", kind: "primitive",
          nodes: [pinNet(branch.from), pinNet(branch.to)], params: { value: branch.resistance }
        });
      });
      continue;
    }

    if (instance.type === "plus") {
      const plan = sumPlan(instance);
      for (const message of plan.errors) report("SUM_CONFIGURATION", "error", message, instance.id);
      if (plan.errors.length > 0 || !plan.outputPinId) continue;
      const params = Object.fromEntries(plan.terms.map((term, index) => [`s${index + 1}`, term.sign]));
      const master = "gmking_sum_" + plan.terms.map(term =>
        generatedNameToken(term.pinId) + (term.sign === "1" ? "p" : "n")
      ).join("_");
      instances.push({
        componentId: instance.id,
        ref: instance.ref,
        master,
        type: instance.type,
        kind: "sum",
        nodes: [pinNet(plan.outputPinId), ...plan.terms.map(term => pinNet(term.pinId))],
        params
      });
      continue;
    }

    if (instance.type === "multiply") {
      const plan = multiplyPlan(instance);
      for (const issue of plan.errors) {
        report("MULTIPLY_CONFIGURATION", "error", issue.message, instance.id, issue.pinId);
      }
      if (plan.errors.length > 0 || !plan.outputPinId) continue;
      const rawGain = multiplyGainRaw(instance);
      let gain: string;
      const numeric = amplifierNumber(rawGain, "");
      if (numeric !== null && Number.isFinite(numeric)) gain = cleanNumber(numeric);
      else if (IDENTIFIER.test(rawGain)) gain = addParameter(rawGain, "1", instance.id);
      else {
        report("MULTIPLY_CONFIGURATION", "error",
          `${instance.ref}: invalid multiplier gain "${rawGain}"; use a number or parameter name.`, instance.id);
        continue;
      }
      const ref = uniqueRef(instance.ref.toUpperCase().startsWith("B") ? instance.ref : "B" + instance.ref);
      instances.push({
        componentId: instance.id, ref, master: "multiply", type: instance.type, kind: "multiply",
        nodes: [pinNet(plan.outputPinId), ...plan.inputPinIds.map(pinNet)],
        params: { gain }
      });
      continue;
    }

    if (isContinuousFunctionBlockType(instance.type)) {
      const diagnostic = continuousFunctionBlockDiagnostic(instance);
      if (diagnostic) {
        report("UNSUPPORTED_FUNCTION_BLOCK", "error", diagnostic, instance.id);
        continue;
      }
      const read = (
        key: string,
        unit: string,
        fallback: string,
        options: { positive?: boolean; nonnegative?: boolean } = {}
      ) => {
        const raw = functionBlockFieldValue(instance, key).trim();
        const value = amplifierNumber(raw, unit);
        if (value !== null && Number.isFinite(value)
          && (!options.positive || value > 0) && (!options.nonnegative || value >= 0)) return String(value);
        if (value === null && IDENTIFIER.test(raw)) return addParameter(raw, fallback, instance.id);
        report("INVALID_VALUE", "error",
          `${instance.ref}.${key}: invalid continuous-time value "${raw}"; using ${fallback}.`, instance.id);
        return fallback;
      };
      const type = instance.type;
      const values: ContinuousFunctionBlockValues = {
        gain: read("gain", "", "1")
      };
      if (type === "integrator") {
        values[FUNCTION_BLOCK_LEAK_FREQUENCY_KEY] = read(FUNCTION_BLOCK_LEAK_FREQUENCY_KEY, "Hz", "0", { nonnegative: true });
      } else if (type === "differentiator") {
        values[DIFFERENTIATOR_HIGH_FREQUENCY_KEY] = read(DIFFERENTIATOR_HIGH_FREQUENCY_KEY, "Hz", "1G", { positive: true });
      } else {
        values[FILTER_F0_VALUE_KEY] = read(FILTER_F0_VALUE_KEY, "Hz", "1k", { positive: true });
        values[FILTER_Q_VALUE_KEY] = read(FILTER_Q_VALUE_KEY, "", "0.7071", { positive: true });
      }
      const params: Record<string, string> = { gain: values.gain };
      if (type === "integrator") params[FUNCTION_BLOCK_LEAK_FREQUENCY_KEY] = values[FUNCTION_BLOCK_LEAK_FREQUENCY_KEY]!;
      if (type === "differentiator") params[DIFFERENTIATOR_HIGH_FREQUENCY_KEY] = values[DIFFERENTIATOR_HIGH_FREQUENCY_KEY]!;
      if (type === "filter") {
        params[FILTER_F0_VALUE_KEY] = values[FILTER_F0_VALUE_KEY]!;
        params[FILTER_Q_VALUE_KEY] = values[FILTER_Q_VALUE_KEY]!;
      }
      const master = type === "filter" ? "gmking_filter_" + filterKindForInstance(instance) : "gmking_" + type;
      const ref = instance.ref.toUpperCase().startsWith("X") ? instance.ref : uniqueRef("X" + instance.ref);
      if (type === "integrator" && parseEngineeringValue(params[FUNCTION_BLOCK_LEAK_FREQUENCY_KEY]) === 0) {
        report("IDEAL_INTEGRATOR_NO_DC_PATH", "warning",
          `${instance.ref}: an ideal integrator has an origin pole and no DC feedback path; set the leakage pole, add external feedback, or provide a simulator initial condition.`,
          instance.id);
      }
      instances.push({
        componentId: instance.id, ref, master, type, kind: "functionBlock",
        nodes: [pinNet("in"), pinNet("out")], params
      });
      continue;
    }

    if (instance.type === "delay") {
      if (functionBlockTimeDomainForInstance(instance) !== "continuous") {
        report("UNSUPPORTED_FUNCTION_BLOCK", "error", delayDiagnostic(instance) ?? `${instance.ref}: discrete-time delay is not supported.`, instance.id);
        continue;
      }
      const diagnostic = delayDiagnostic(instance);
      if (diagnostic) {
        report("DELAY_CONFIGURATION", "error", diagnostic, instance.id);
        continue;
      }
      const raw = delayTimeValue(instance);
      let delay: string;
      const numeric = amplifierNumber(raw, "s");
      if (numeric !== null && Number.isFinite(numeric) && numeric >= 0) delay = cleanNumber(numeric);
      else if (IDENTIFIER.test(raw)) delay = addParameter(raw, "1n", instance.id);
      else {
        report("DELAY_CONFIGURATION", "error",
          `${instance.ref}: invalid delay "${raw}"; use a nonnegative time or a parameter name.`, instance.id);
        continue;
      }
      const ref = instance.ref.toUpperCase().startsWith("X") ? instance.ref : uniqueRef("X" + instance.ref);
      instances.push({
        componentId: instance.id, ref, master: "gmking_delay", type: instance.type, kind: "functionBlock",
        nodes: [pinNet("in"), pinNet("out")], params: { delay }
      });
      continue;
    }

    const digital = digitalKind(instance.type);
    if (digital) {
      const ref = instance.ref.toUpperCase().startsWith("X") ? instance.ref : uniqueRef("X" + instance.ref);
      if (digital === "transmissionGate") {
        const raw = digitalTimingValue(instance, "td");
        const numeric = parseEngineeringValue(raw, { baseUnit: "s" });
        let td: string;
        if (numeric !== null && Number.isFinite(numeric) && numeric >= 0) td = cleanNumber(numeric);
        else if (IDENTIFIER.test(raw)) td = addParameter(raw, "0", instance.id);
        else {
          report("DIGITAL_CONFIGURATION", "error",
            `${instance.ref}.td: invalid time "${raw}"; use a nonnegative time or a symbol.`, instance.id);
          continue;
        }
        const connected = (pinId: string) => {
          const internal = entry.pins[pinId];
          const net = internal ? resolution.nets.get(internal) : undefined;
          return !!net && (net.pins.length > 1 || net.wireIds.length > 0);
        };
        const enbar = connected("enbar") ? pinNet("enbar") : "0";
        const zeroDelay = parseEngineeringValue(td, { baseUnit: "s" }) === 0;
        instances.push({
          componentId: instance.id,
          ref,
          master: `gmking_tg_${zeroDelay ? "ideal0" : "delay"}`,
          type: instance.type,
          kind: "digital",
          nodes: [pinNet("b"), pinNet("a"), pinNet("en"), enbar, "VDD", "0"],
          params: { td }
        });
        continue;
      }
      const readTime = (key: "td" | "trise" | "tfall") => {
        const raw = digitalTimingValue(instance, key);
        const numeric = parseEngineeringValue(raw, { baseUnit: "s" });
        if (numeric !== null && Number.isFinite(numeric) && numeric >= 0) return cleanNumber(numeric);
        if (IDENTIFIER.test(raw)) return addParameter(raw, "0", instance.id);
        report("DIGITAL_CONFIGURATION", "error",
          `${instance.ref}.${key}: invalid time "${raw}"; use a nonnegative time or a symbol.`, instance.id);
        return null;
      };
      if (digital === "logic") {
        const td = readTime("td");
        const trise = readTime("trise");
        const tfall = readTime("tfall");
        if (td === null || trise === null || tfall === null) continue;
        const inputNets = digitalInputPinIds(instance).map(pinNet);
        const outputNets = digitalOutputPinIds(instance).map(pinNet);
        const supplies = digitalSupplyPinIds(instance);
        const vdd = supplies.vdd ? pinNet("vdd") : "VDD";
        const gnd = supplies.gnd ? pinNet("gnd") : "0";
        const ideal = parseEngineeringValue(trise, { baseUnit: "s" }) === 0
          && parseEngineeringValue(tfall, { baseUnit: "s" }) === 0;
        const zeroDelay = ideal && parseEngineeringValue(td, { baseUnit: "s" }) === 0;
        const tdValue = parseEngineeringValue(td, { baseUnit: "s" });
        const triseValue = parseEngineeringValue(trise, { baseUnit: "s" });
        const tfallValue = parseEngineeringValue(tfall, { baseUnit: "s" });
        let timingSuffix: string;
        if (ideal) timingSuffix = zeroDelay ? "_ideal0" : "_ideal";
        else if (tdValue !== null && triseValue !== null && tfallValue !== null) {
          const preRise = Math.max(0, tdValue - 0.625 * triseValue);
          const preFall = Math.max(0, tdValue - 0.625 * tfallValue);
          const common = Math.min(preRise, preFall);
          const delta = Math.abs(preRise - preFall);
          if (delta <= 1e-18) timingSuffix = common <= 1e-18 ? "_direct" : "_delay";
          else if (preFall > preRise) {
            timingSuffix = common <= 1e-18 ? "_stretch_high" : "_stretch_high_delay";
          } else timingSuffix = common <= 1e-18 ? "_stretch_low" : "_stretch_low_delay";
        } else timingSuffix = "_parametric";
        const master = `gmking_logic_${instance.type.toLowerCase()}_${inputNets.length}${timingSuffix}`;
        const nodes = [...outputNets, ...inputNets, vdd, gnd];
        if (isDigitalLogicType(instance.type)) {
          instances.push({
            componentId: instance.id, ref, master, type: instance.type, kind: "digital",
            nodes, params: { td, trise, tfall }
          });
        }
        continue;
      }
      if (digital === "dff") {
        const times = {} as Record<DffTimingKey, string>;
        let valid = true;
        for (const key of DFF_TIMING_KEYS) {
          const raw = dffTimingValue(instance, key);
          const numeric = parseEngineeringValue(raw, { baseUnit: "s" });
          if (numeric !== null && Number.isFinite(numeric) && numeric >= 0) times[key] = cleanNumber(numeric);
          else if (IDENTIFIER.test(raw)) times[key] = addParameter(raw, "0", instance.id);
          else {
            report("DIGITAL_CONFIGURATION", "error",
              `${instance.ref}.${key}: invalid time "${raw}"; use a nonnegative time or a symbol.`, instance.id);
            valid = false;
          }
        }
        if (!valid) continue;
        const settings = dffSettings(instance);
        const timingSuffix = dffTimingSuffix(
          parseEngineeringValue(times.tcq, { baseUnit: "s" }),
          parseEngineeringValue(times.trise, { baseUnit: "s" }),
          parseEngineeringValue(times.tfall, { baseUnit: "s" })
        );
        const supplies = digitalSupplyPinIds(instance);
        const vdd = supplies.vdd ? pinNet("vdd") : "VDD";
        const gnd = supplies.gnd ? pinNet("gnd") : "0";
        const inputs = digitalInputPinIds(instance).map(pinNet);
        const outputs = digitalOutputPinIds(instance).map(pinNet);
        instances.push({
          componentId: instance.id, ref, master: dffNetlistMaster(settings, timingSuffix),
          type: instance.type, kind: "digital",
          nodes: [...outputs, ...inputs, vdd, gnd],
          params: {
            tcq: times.tcq,
            trise: times.trise,
            tfall: times.tfall,
            tsetup: times.tsetup,
            thold: times.thold
          }
        });
        continue;
      }
      const clock = componentClockForInstance(instance);
      if (digital === "adc" || digital === "dac") {
        const bits = converterBitsResolution(converterBitsValue(instance));
        if (!bits.valid) {
          report("CONVERTER_BITS", "error",
            `${instance.ref}: invalid bit width "${bits.raw}"; ${bits.message}`, instance.id);
          continue;
        }
        const readReference = (
          key: typeof CONVERTER_REF_LOW_VALUE_KEY | typeof CONVERTER_REF_HIGH_VALUE_KEY,
          fallback: string
        ) => {
          const raw = converterReferenceValue(instance, key).trim();
          if (raw.toUpperCase() === "VDD") {
            if (key === CONVERTER_REF_HIGH_VALUE_KEY) {
              return { expression: "v(vdd)", kind: "vdd" as const, numeric: null };
            }
            report("CONVERTER_REFERENCE", "error",
              `${instance.ref}.${key}: VDD is only supported as the high reference; use a numeric voltage or a parameter name for the low reference.`,
              instance.id);
            return null;
          }
          const numeric = parseEngineeringValue(raw);
          if (numeric !== null && Number.isFinite(numeric)) {
            return { expression: cleanNumber(numeric), kind: "numeric" as const, numeric };
          }
          if (IDENTIFIER.test(raw)) {
            return { expression: addParameter(raw, fallback, instance.id), kind: "symbol" as const, numeric: null };
          }
          report("CONVERTER_REFERENCE", "error",
            `${instance.ref}.${key}: invalid reference "${raw}"; use a numeric voltage, VDD for the high reference, or a parameter name.`,
            instance.id);
          return null;
        };
        const low = readReference(CONVERTER_REF_LOW_VALUE_KEY, "0");
        const high = readReference(CONVERTER_REF_HIGH_VALUE_KEY, "1");
        if (!low || !high) continue;
        if (low.numeric !== null && high.numeric !== null && high.numeric <= low.numeric) {
          report("CONVERTER_REFERENCE", "error",
            `${instance.ref}: reference range ${low.expression}..${high.expression} is invalid; the high reference must be greater than the low reference.`,
            instance.id);
          continue;
        }
        if (low.expression === high.expression) {
          report("CONVERTER_REFERENCE", "error",
            `${instance.ref}: reference range ${low.expression}..${high.expression} is invalid; the references must differ.`,
            instance.id);
          continue;
        }
        const td = readTime("td");
        const trise = readTime("trise");
        const tfall = readTime("tfall");
        if (td === null || trise === null || tfall === null) continue;
        const supplies = digitalSupplyPinIds(instance);
        const vdd = supplies.vdd ? pinNet("vdd") : "VDD";
        const vss = supplies.vss ? pinNet("vss") : "0";
        const timingSuffix = dffTimingSuffix(
          parseEngineeringValue(td, { baseUnit: "s" }),
          parseEngineeringValue(trise, { baseUnit: "s" }),
          parseEngineeringValue(tfall, { baseUnit: "s" })
        );
        const busPinId = digital === "adc" ? "out" : "in";
        const members = netMembersForPin(resolution, instance.id, busPinId);
        const busNets = Array.from({ length: bits.bits }, (_, index) => {
          const internal = members[index];
          if (!internal) {
            report("FLOATING_PIN", "error", `${instance.ref}.${busPinId} is not connected.`,
              instance.id, busPinId);
            return nextName();
          }
          const net = resolution.nets.get(internal);
          if (net && net.wireIds.length === 0 && net.pins.length === 1) {
            report("FLOATING_PIN", "error", `${instance.ref}.${busPinId} is not connected; using ${net.name}.`,
              instance.id, busPinId, net.name);
          }
          return canonical(internal);
        });
        const nodes = digital === "adc"
          ? [pinNet("in"), ...busNets, ...(clock === "none" ? [] : [pinNet("clk")]), vdd, vss]
          : [...busNets, pinNet("out"), ...(clock === "none" ? [] : [pinNet("clk")]), vdd, vss];
        const base = `${digital === "adc" ? "gmking_adc" : "gmking_dac"}_${bits.bits}${clock === "none" ? "" : `_clocked_${clock}`}`;
        instances.push({
          componentId: instance.id, ref,
          master: base + timingSuffix,
          type: instance.type, kind: "digital", nodes,
          params: {
            refl: low.expression,
            refh: high.kind === "vdd" ? "0" : high.expression,
            refh_vdd: high.kind === "vdd" ? "1" : "0",
            td, trise, tfall
          }
        });
        continue;
      }
      if (digital === "comparator" || digital === "diffComparator") {
        const td = readTime("td");
        const trise = readTime("trise");
        const tfall = readTime("tfall");
        if (td === null || trise === null || tfall === null) continue;
        const supplies = digitalSupplyPinIds(instance);
        const vdd = supplies.vdd ? pinNet("vdd") : "VDD";
        const vss = supplies.vss ? pinNet("vss") : "0";
        const timingSuffix = dffTimingSuffix(
          parseEngineeringValue(td, { baseUnit: "s" }),
          parseEngineeringValue(trise, { baseUnit: "s" }),
          parseEngineeringValue(tfall, { baseUnit: "s" })
        );
        const base = digital === "comparator"
          ? (clock === "none" ? "gmking_comparator" : `gmking_comparator_clocked_${clock}`)
          : (clock === "none" ? "gmking_diffcomparator" : `gmking_diffcomparator_clocked_${clock}`);
        const nodes = digital === "comparator"
          ? [pinNet("out"), pinNet("inp"), pinNet("inn"), ...(clock === "none" ? [] : [pinNet("clk")]), vdd, vss]
          : [pinNet("outp"), pinNet("outn"), pinNet("inp"), pinNet("inn"),
            ...(clock === "none" ? [] : [pinNet("clk")]), vdd, vss];
        instances.push({
          componentId: instance.id, ref, master: base + timingSuffix,
          type: instance.type, kind: "digital", nodes,
          params: { td, trise, tfall }
        });
      } else {
        const levels = slicerLevelCount(instance);
        instances.push({
          componentId: instance.id, ref,
          master: clock === "none" ? `gmking_slicer_${levels}` : `gmking_slicer_${levels}_clocked_${clock}`,
          type: instance.type, kind: "digital",
          nodes: [pinNet("out"), pinNet("in"), ...(clock === "none" ? [] : [pinNet("clk")]), "VDD", "0"],
          params: {}
        });
      }
      continue;
    }

    if (isControlledSource(instance.type)) {
      const probe = findControlProbe(instance, extracted.components, item => item.instance);
      if (!probe || !IDENTIFIER.test(probe.instance.ref)) {
        report("INVALID_CONTROL_PROBE", "error", controlProbeDiagnostic(instance), instance.id);
        continue;
      }
      const nodes = [pinNet("p"), pinNet("n")];
      const controlledByCurrent = isCurrentControlled(instance.type);
      if (!controlledByCurrent) {
        for (const id of ["p", "n"]) {
          const raw = probe.pins[id];
          const controlNet = netForPin(probe, id);
          if (!isBoundNet(resolution, raw)) {
            report("FLOATING_PIN", "error", probe.instance.ref + "." + id.toUpperCase() + " is not connected.", probe.instance.id, id, controlNet);
          }
          nodes.push(controlNet);
        }
      }
      const controlRefs = controlledByCurrent ? probeRefs.get(probe.instance.id) : undefined;
      if (controlledByCurrent && !controlRefs) continue;
      const gain = expression(instance.values[entry.def.valueKey ?? "main"] ?? "",
        instance.ref + "_GAIN", entry.def.valuePlaceholder ?? "1", instance.ref + " gain", instance.id);
      const prefix = { vcvs: "E", vccs: "G", cccs: "F", ccvs: "H" }[instance.type];
      const existingPrefix = instance.type === "vccs" ? instance.ref : instance.ref.toUpperCase();
      const ref = existingPrefix.startsWith(prefix) ? instance.ref : uniqueRef(prefix + instance.ref);
      const source: NetlistInstance = {
        componentId: instance.id, ref, type: instance.type, kind: "controlled",
        master: instance.type, nodes, params: { gain }, controlRefs
      };
      if (controlRefs?.length === 2) {
        const [p, n] = nodes;
        const [positive, negative] = controlRefs;
        // Opposite orientations subtract the sensed currents. Sum the outputs
        // in parallel for CCCS or in series for CCVS.
        let returnNode = n;
        if (instance.type === "ccvs") {
          do { returnNode = nextName(); }
          while (options.globalNets?.some(name => name.toLowerCase() === returnNode.toLowerCase()));
        }
        instances.push(
          { ...source, nodes: [p, returnNode], controlRefs: [positive] },
          { ...source, ref: uniqueRef(ref + "_N"), nodes: [n, instance.type === "ccvs" ? returnNode : p],
            controlRefs: [negative] }
        );
      } else {
        instances.push(source);
      }
      continue;
    }

    if (instance.type === "iprobe" || instance.type === "diffIProbe") {
      const names = probeRefs.get(instance.id)!;
      currentProbePinPairs(instance.type).forEach(([p, n], index) => instances.push({
        componentId: instance.id,
        ref: names[index],
        master: "vsource",
        type: "iprobe",
        kind: "probe",
        nodes: [pinNet(p), pinNet(n)],
        params: { dc: "0" }
      }));
      continue;
    }

    if (MOS_TYPES.has(instance.type)) {
      const mosType = instance.type === "pmos" ? "pmos" : "nmos";
      const master = deviceModel(mosType, instance);
      const bulkPinExists = entry.def.pins.some(pin => pin.id === "b");
      let bulk: string;
      if (!bulkPinExists) {
        bulk = mosType === "nmos" ? (options.hierarchy && portInfo.ports.includes("GND") ? "GND" : canonical("0")) : "VDD";
        if (mosType === "pmos" && !(options.hierarchy && portInfo.ports.includes("VDD"))
          && !options.globalNets?.includes("VDD") && !resolution.nets.has("VDD")) {
          report("BULK_SUPPLY_MISSING", "error", `${instance.ref} needs a VDD network for its implicit bulk connection.`, instance.id, "b", bulk);
        }
        report(
          "BULK_DEFAULTED",
          "warning",
          `${instance.ref} has no bulk pin; bulk connects to ${bulk}.`,
          instance.id,
          "b",
          bulk
        );
      } else {
        bulk = pinNet("b");
        const bulkNet = resolution.nets.get(entry.pins.b);
        if (!bulkNet || (bulkNet.pins.length === 1 && bulkNet.wireIds.length === 0)) {
          report(
            "BULK_UNCONNECTED",
            "error",
            `${instance.ref} bulk is floating; using ${bulk}.`,
            instance.id,
            "b",
            bulk
          );
        }
      }
      const w = expression(
        instance.values["mos:w"] ?? "",
        `${instance.ref}_W`,
        "1u",
        `${instance.ref} W`,
        instance.id,
        { positive: true }
      );
      const l = expression(
        instance.values["mos:l"] ?? "",
        `${instance.ref}_L`,
        "0.15u",
        `${instance.ref} L`,
        instance.id,
        { positive: true }
      );
      const m = instance.values["mos:m"]?.trim() || "1";
      const nf = instance.values["mos:nf"]?.trim() || "1";
      if (!positiveInteger(m)) {
        report("INVALID_VALUE", "error", `${instance.ref} M must be a positive integer; using 1.`, instance.id);
      }
      if (!positiveInteger(nf)) {
        report("INVALID_VALUE", "error", `${instance.ref} NF must be a positive integer; using 1.`, instance.id);
      }
      const params: Record<string, string> = { w, l };
      if (positiveInteger(m) && m !== "1") params.m = m;
      if (positiveInteger(nf) && nf !== "1") params.nf = nf;
      instances.push({
        componentId: instance.id,
        ref: instance.ref,
        master,
        type: instance.type,
        kind: "mos",
        nodes: [pinNet("d"), pinNet("g"), pinNet("s"), bulk],
        params
      });
      continue;
    }

    if (BJT_TYPES.has(instance.type)) {
      const bjtType = instance.type === "pnp" ? "pnp" : "npn";
      const master = deviceModel(bjtType, instance);
      instances.push({
        componentId: instance.id,
        ref: instance.ref,
        master,
        type: instance.type,
        kind: "bjt",
        nodes: [pinNet("c"), pinNet("b"), pinNet("e")],
        params: {}
      });
      continue;
    }

    if (SOURCE_TYPES.has(instance.type)) {
      const kind = instance.type === "currentSource" || instance.type === "battery"
        ? "dc"
        : voltageSourceType(instance);
      if (!isVoltageSourceType(kind)) {
        report("UNSUPPORTED_SOURCE", "error", `${instance.ref} uses an unsupported source type "${kind}".`, instance.id);
        continue;
      }
      try {
        const source = sourceParameters(instance, kind, expression);
        const isCurrent = instance.type === "currentSource";
        const nodes = [pinNet("p"), pinNet("n")];
        let secondToneNode: string | undefined;
        let secondToneRef: string | undefined;
        if (source.params.freq2 !== undefined) {
          do { secondToneNode = nextName(); }
          while (options.globalNets?.some(name => name.toLowerCase() === secondToneNode?.toLowerCase()));
          secondToneRef = uniqueRef(instance.ref + "_TONE2");
        }
        instances.push({
          componentId: instance.id,
          ref: instance.ref,
          master: isCurrent ? "isource" : "vsource",
          type: instance.type,
          kind: "source",
          nodes,
          params: source.params,
          sourceKind: source.kind,
          ...(source.waveform ? { waveform: source.waveform } : {}),
          ...(secondToneNode ? { secondToneNode, secondToneRef } : {})
        });
      } catch (error) {
        report("INVALID_SOURCE_WAVEFORM", "error",
          instance.ref + ": " + (error instanceof Error ? error.message : String(error)), instance.id);
      }
      continue;
    }
  }

  for (const issue of windings.issues) report("INVALID_COUPLING", "error", issue.message, issue.id);
  const missingCouplings = new Set<string>();
  for (const link of windings.mutual) {
    const first = windingRefs.get(link.a);
    const second = windingRefs.get(link.b);
    if (link.internal) {
      const ref = document.components.find(part => part.id === link.id)?.ref;
      if (first && second && ref) appendMutual(link.id, "K_" + ref + "_CT", first, second, link.coefficient);
      continue;
    }
    if (!first || !second) {
      if (missingCouplings.has(link.id)) continue;
      missingCouplings.add(link.id);
      const refs = [link.a, link.b].map(segment => document.components.find(part => part.id === segment.componentId)?.ref);
      report("UNSUPPORTED_COUPLED_INDUCTOR", "error",
        refs.join(" / ") + " need ideal L models to export mutual coupling.", link.a.componentId);
      continue;
    }
    const k = parseEngineeringValue(link.coefficient) === null
      ? addParameter(link.coefficient, "0.99", link.a.componentId) : link.coefficient;
    appendMutual(link.id, `K_${first}_${second}`, first, second, k);
  }

  resolution.nets.forEach((net) => {
    const netName = canonical(net.name);
    if (netName === "0" || netName === "GND" || net.pins.length !== 1) return;
    const pin = net.pins[0];
    if (SKIP_TYPES.has(pin.componentType) || !SUPPORTED_TYPES.has(pin.componentType)) return;
    if (pin.componentType === "inductor" && pin.pinId === "ct" && net.wireIds.length === 0) return;
    if (pin.componentType === "transmissionGate" && pin.pinId === "enbar" && net.wireIds.length === 0) return;
    if (net.wireIds.length === 0) {
      report(
        "FLOATING_PIN",
        "error",
        `${pin.componentId}.${pin.pinId} is not connected; using ${netName}.`,
        pin.componentId,
        pin.pinId,
        netName
      );
      return;
    }
    report("SINGLE_PIN_NET", "warning", `Net ${netName} has only one pin.`, pin.componentId, pin.pinId, netName);
  });

  for (const [index, alias] of aliases.entries()) {
    let ref = `Vport_${index + 1}`;
    while (refs.has(ref.toLowerCase())) ref += "_";
    refs.add(ref.toLowerCase());
    instances.push({ componentId: alias.portId, ref, kind: "probe", master: "vsource",
      type: "iprobe", nodes: [alias.name, alias.net], params: { dc: "0" } });
  }
  return {
    name: "schematic",
    ports: portInfo.ports,
    parameters,
    instances,
    diagnostics,
    ...(portInfo.hasGnd ? { groundPort: "GND" } : {})
  };
}

function sourceParameters(
  instance: ComponentInstance,
  kind: VoltageSourceType,
  expression: (
    raw: string,
    fallbackName: string,
    fallbackValue: string,
    label: string,
    componentId: string,
    options?: { positive?: boolean; nonnegative?: boolean; silentEmpty?: boolean }
  ) => string
): { kind: VoltageSourceType; params: Record<string, string>; waveform?: VoltageWaveformPoint[] } {
  const value = (key: string) => instance.values[key]?.trim() ?? "";
  const fallback = (suffix: string) => `${instance.ref}_${suffix}`;
  const parameter = (field: string, defaultValue: string, timing = false) => {
    const raw = value(`vsource:${kind}:${field}`);
    return raw ? expression(raw, fallback(field.toUpperCase()), defaultValue, `${instance.ref} ${field}`, instance.id,
      { nonnegative: timing }) : defaultValue;
  };
  if (kind === "dc") {
    return {
      kind,
      params: {
        dc: expression(value("main"), fallback("DC"), "1", `${instance.ref} DC value`, instance.id)
      }
    };
  }
  if (kind === "sine") {
    const frequency = (field: "frequency" | "frequency2", defaultValue: string) => {
      const raw = value("vsource:sine:" + field);
      const hertz = raw.replace(/hz$/i, "").replace(/meg$/i, "M");
      return expression(parseEngineeringValue(hertz) === null ? raw : hertz,
        fallback(field === "frequency" ? "FREQ" : "FREQ2"), defaultValue,
        instance.ref + " sine " + field, instance.id, { positive: true });
    };
    const params: Record<string, string> = {
      vo: parameter("dcLevel", "0"),
      va: expression(value("vsource:sine:amplitude"), fallback("VA"), "1", instance.ref + " sine amplitude", instance.id),
      freq: frequency("frequency", "1k"),
      td: parameter("delay", "0", true),
      phase: parameter("phase", "0")
    };
    const name = (field: string) => {
      const raw = value("vsource:sine:" + field);
      if (raw && !IDENTIFIER.test(raw)) throw new Error(field + " must be an identifier.");
      return raw;
    };
    params.fundname = name("frequencyName");
    if (value(SINE_MODE_KEY) === "dual") {
      params.freq2 = frequency("frequency2", "2k");
      params.va2 = parameter("amplitude2", "1");
      params.phase2 = parameter("phase2", "0");
      params.fundname2 = name("frequencyName2");
    }
    return { kind, params };
  }
  if (kind === "pulse") {
    return {
      kind,
      params: {
        v1: parameter("zeroValue", "0"),
        v2: parameter("oneValue", "1"),
        td: parameter("delay", "0", true),
        tr: parameter("riseTime", "0", true),
        tf: parameter("fallTime", "0", true),
        pw: parameter("pulseWidth", "0", true),
        per: parameter("period", "1u", true)
      }
    };
  }
  if (kind === "exp") {
    return {
      kind,
      params: {
        v1: parameter("zeroValue", "0"),
        v2: parameter("oneValue", "1"),
        td1: parameter("riseStart", "0", true),
        tau1: parameter("riseConstant", "1n", true),
        td2: parameter("fallStart", "0", true),
        tau2: parameter("fallConstant", "1n", true)
      }
    };
  }
  if (kind === "pwl") {
    const pairs = voltageSourcePairCount(instance);
    const waveform = Array.from({ length: pairs }, (_, index) => ({
      time: parameter("time" + (index + 1), String(index), true),
      value: parameter("voltage" + (index + 1), "0")
    }));
    return { kind, params: {}, waveform };
  }
  if (kind === "bit") return { kind, params: {}, waveform: bitWaveform(instance, parameter) };
  if (kind === "noise") return { kind, params: {}, waveform: noiseWaveform(instance) };
  const rawDuration = value("vsource:ramp:duration");
  const numericDuration = parseEngineeringValue(rawDuration);
  if (numericDuration !== null && numericDuration <= 0) throw new Error("Ramp duration must be positive.");
  const duration = rawDuration ? expression(rawDuration, fallback("DURATION"), "1u",
    instance.ref + " ramp duration", instance.id, { positive: true }) : "1u";
  return { kind, params: {}, waveform: rampWaveform(instance, parameter, parameter("delay", "0", true), duration) };
}

function isBoundNet(resolution: NetResolution, name: string | undefined) {
  const net = name === undefined ? undefined : resolution.nets.get(name);
  return !!net && (net.pins.length > 1 || net.wireIds.length > 0);
}

function busNodeNames(names: readonly string[]) {
  const used = new Set(names.filter(name => !parseBusName(name)));
  const assigned = new Map<string, string>();
  for (const name of names) {
    if (!parseBusName(name) || assigned.has(name)) continue;
    const base = name.replace(/<(\d+)>$/, "_$1");
    let candidate = base;
    for (let suffix = 2; used.has(candidate); suffix++) candidate = `${base}_${suffix}`;
    assigned.set(name, candidate);
    used.add(candidate);
  }
  return assigned;
}

function collectPorts(document: SchematicDocument, extracted: ExtractedNetlist, resolution: NetResolution, nodeName: (name: string) => string) {
  const ports: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  const add = (name: string) => {
    if (!name || name === "0") return;
    if (!IDENTIFIER.test(name)) {
      invalid.push(name);
      return;
    }
    if (seen.has(name)) return;
    seen.add(name);
    ports.push(name);
  };
  document.netLabels.forEach((label) => {
    const state = resolution.labelStates.get(label.id);
    if (state?.status === "valid") state.netNames?.forEach(name => add(nodeName(name)));
  });
  const hasGnd = extracted.components.some(entry => entry.instance.type === "gnd");
  const hasVdd = extracted.components.some(entry => entry.instance.type === "vdd");
  if (hasVdd) add("VDD");
  if (hasGnd) add("GND");
  return { ports, invalid, hasGnd, hasVdd };
}

function canonicalNetNames(
  extracted: ExtractedNetlist,
  resolution: NetResolution,
  ports: readonly string[],
  groundPort: string | null,
  vddPort: string | null,
  nodeName: (name: string) => string
) {
  const names = new Map<string, string>();
  const used = new Set(ports.map(name => name.toLowerCase()));
  const assign = (internal: string, name: string) => {
    if (!internal || names.has(internal)) return;
    names.set(internal, name);
    used.add(name.toLowerCase());
  };
  resolution.nets.forEach((net) => {
    if (groundPort && net.name === "0") assign(net.name, groundPort);
    else if (net.explicit) assign(net.name, nodeName(net.name));
  });
  extracted.components
    .filter(entry => entry.instance.type === "vdd")
    .forEach(entry => Object.values(entry.pins).forEach(internal => {
      if (vddPort) assign(internal, vddPort);
    }));
  let index = 0;
  const nextName = () => {
    let candidate;
    do {
      candidate = `net${index++}`;
    } while (used.has(candidate.toLowerCase()));
    used.add(candidate.toLowerCase());
    return candidate;
  };
  extracted.components.forEach((entry) => {
    entry.def.pins.forEach((pin) => {
      const internal = entry.pins[pin.id];
      if (internal && !names.has(internal)) assign(internal, nextName());
    });
  });
  resolution.nets.forEach((net) => {
    if (!names.has(net.name)) assign(net.name, nextName());
  });
  return { names, nextName };
}

function positiveInteger(value: string) {
  return /^[1-9][0-9]*$/.test(value) && Number.isSafeInteger(Number(value));
}

function generatedNameToken(value: string) {
  return value.replace(/[^A-Za-z0-9]/g, character => "_" + character.charCodeAt(0).toString(16));
}
