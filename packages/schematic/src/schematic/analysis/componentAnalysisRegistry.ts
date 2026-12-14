import type { ComponentInstance, ComponentType } from "../types";

export const BRANCH_CURRENT_MODELS = ["resistor", "capacitor", "inductor", "impedance", "admittance", "voltageSource", "currentSource",
  "currentProbe", "vcvs", "vccs", "cccs", "ccvs"];

export type AnalysisModel =
  | "ground"
  | "resistor"
  | "capacitor"
  | "inductor"
  | "impedance"
  | "admittance"
  | "voltageSource"
  | "currentSource"
  | "currentProbe"
  | "differentialCurrentProbe"
  | "vcvs"
  | "vccs"
  | "cccs"
  | "ccvs"
  | "opAmp"
  | "ota"
  | "diffAmp"
  | "diffOta"
  | "mosfet"
  | "bjt"
  | "diode"
  | "fixedSwitch"
  | "singleInputAmplifier"
  | "sum"
  | "multiply"
  | "delay"
  | "functionBlock"
  | "blackBox"
  | "annotation";

interface ComponentAnalysisRegistration {
  model: AnalysisModel;
  variants?: Readonly<Record<string, AnalysisModel>>;
}

export const COMPONENT_ANALYSIS_REGISTRY = {
  gnd: { model: "ground" },
  vdd: { model: "annotation" },
  resistor: { model: "resistor" },
  capacitor: { model: "capacitor" },
  inductor: { model: "inductor" },
  diode: { model: "diode" },
  impedance: { model: "impedance" },
  admittance: { model: "admittance" },
  voltageSource: { model: "voltageSource" },
  currentSource: { model: "currentSource" },
  battery: { model: "voltageSource" },
  iprobe: { model: "currentProbe" },
  diffIProbe: { model: "differentialCurrentProbe" },
  voltageProbe: { model: "annotation" },
  plus: { model: "sum" },
  multiply: { model: "multiply" },
  adc: { model: "annotation" },
  dac: { model: "annotation" },
  vcvs: { model: "vcvs" },
  vccs: { model: "vccs" },
  cccs: { model: "cccs" },
  ccvs: { model: "ccvs" },
  opAmp: { model: "opAmp" },
  ota: { model: "ota" },
  comparator: { model: "annotation" },
  slicer: { model: "annotation" },
  diffAmp: { model: "diffAmp" },
  diffOta: { model: "diffOta" },
  diffComparator: { model: "annotation" },
  inverter: { model: "annotation" },
  digitalBuffer: { model: "annotation" },
  and: { model: "annotation" },
  nand: { model: "annotation" },
  or: { model: "annotation" },
  nor: { model: "annotation" },
  xor: { model: "annotation" },
  xnor: { model: "annotation" },
  dff: { model: "annotation" },
  analogBuffer: { model: "singleInputAmplifier" },
  amp: { model: "singleInputAmplifier" },
  gm: { model: "singleInputAmplifier" },
  nmos: { model: "mosfet" },
  pmos: { model: "mosfet" },
  npn: { model: "bjt" },
  pnp: { model: "bjt" },
  switch: { model: "fixedSwitch" },
  spntSwitch: { model: "fixedSwitch" },
  transmissionGate: { model: "fixedSwitch" },
  rectangle: { model: "blackBox" },
  triangle: { model: "blackBox" },
  polyline: { model: "blackBox" },
  arc: { model: "blackBox" },
  circle: { model: "blackBox" },
  polygon: { model: "blackBox" },
  integrator: { model: "functionBlock" },
  differentiator: { model: "functionBlock" },
  delay: { model: "delay" },
  filter: { model: "functionBlock" },
  annotation: { model: "annotation" },
  sheetPort: { model: "annotation" },
  sheetBlock: { model: "blackBox" }
} as const satisfies Record<ComponentType, ComponentAnalysisRegistration>;

export function resolveComponentAnalysisModel(
  instance: Pick<ComponentInstance, "type" | "variantId">
): AnalysisModel {
  const registration: ComponentAnalysisRegistration = COMPONENT_ANALYSIS_REGISTRY[instance.type];
  return (instance.variantId ? registration.variants?.[instance.variantId] : undefined) ?? registration.model;
}
