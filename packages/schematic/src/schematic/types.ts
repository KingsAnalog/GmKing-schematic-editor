import type { ProcessId } from "./netlist/profiles";
import type { SchematicTextFont } from "./schematicFont";

/** Display and interaction snapping interval. */
export const GRID_SIZE = 10;
/** Fixed design unit for symbol dimensions, independent of the snapping grid. */
export const SYMBOL_GRID_SIZE = 20;

export type ComponentType =
  | "gnd"
  | "vdd"
  | "resistor"
  | "capacitor"
  | "inductor"
  | "diode"
  | "impedance"
  | "admittance"
  | "voltageSource"
  | "currentSource"
  | "battery"
  | "iprobe"
  | "diffIProbe"
  | "voltageProbe"
  | "plus"
  | "multiply"
  | "adc"
  | "dac"
  | "vcvs"
  | "vccs"
  | "cccs"
  | "ccvs"
  | "opAmp"
  | "ota"
  | "comparator"
  | "slicer"
  | "diffAmp"
  | "diffOta"
  | "diffComparator"
  | "inverter"
  | "digitalBuffer"
  | "and"
  | "nand"
  | "or"
  | "nor"
  | "xor"
  | "xnor"
  | "dff"
  | "analogBuffer"
  | "amp"
  | "gm"
  | "nmos"
  | "pmos"
  | "npn"
  | "pnp"
  | "switch"
  | "spntSwitch"
  | "transmissionGate"
  | "rectangle"
  | "triangle"
  | "polyline"
  | "arc"
  | "circle"
  | "polygon"
  | "integrator"
  | "differentiator"
  | "delay"
  | "filter"
  | "annotation"
  | "sheetPort"
  | "sheetBlock";

export type PinRole =
  | "in"
  | "p"
  | "n"
  | "out"
  | "outP"
  | "outN"
  | "ctrlP"
  | "ctrlN"
  | "senseP"
  | "senseN"
  | "clk"
  | "set"
  | "reset"
  | "drain"
  | "gate"
  | "source"
  | "bulk"
  | "collector"
  | "base"
  | "emitter"
  | "gnd"
  | "io";

export type OperatorPinMode = "positive" | "negative" | "output";
export type GainPolarity = "default" | "positive" | "negative";

export type TerminalClass = "annotation" | "oneTerminal" | "twoTerminal" | "threeTerminal" | "fourTerminal" | "fiveTerminal" | "dynamic";
export type ComponentVariantId = string;
export type ComponentNameFormat = "schematic" | "indexed" | "literal";

export interface Point {
  x: number;
  y: number;
}

export interface PinDef {
  id: string;
  label: string;
  role: PinRole;
  x: number;
  y: number;
  /** Number of parallel lanes represented by a bus pin. */
  busWidth?: number;
  /** Local direction from this terminal toward its symbol. */
  approach?: Point;
}

export interface ComponentVariantDef {
  id: ComponentVariantId;
  label: string;
  terminalClass: TerminalClass;
  size: { width: number; height: number };
  pins: PinDef[];
  symbol: string;
  valueLabel?: string;
  valuePlaceholder?: string;
}

export interface ComponentDef {
  /** Scale of resolved geometry relative to the catalog artwork. */
  geometryScale?: number;
  /** Resolved lead paths in the original artwork coordinate system. */
  shortLeadPaths?: { path: string; accentPath: string; pinMarksPath: string };
  type: ComponentType;
  label: string;
  hotLabel: string;
  aliases?: readonly string[];
  terminalClass: TerminalClass;
  valuePrefix?: string;
  valueKey?: string;
  valueLabel?: string;
  valuePlaceholder?: string;
  valueUnit?: string;
  defaultValues?: Record<string, string>;
  defaultLabelVisible?: boolean;
  nameFormat?: ComponentNameFormat;
  centeredRefLabel?: boolean;
  bodyPolygon?: readonly Point[];
  bodyPolyline?: readonly Point[];
  bodyArc?: readonly Point[];
  editableGainPolarity?: boolean;
  editablePinVisibility?: boolean;
  editablePinVisibilityIds?: string[];
  editablePinMode?: boolean;
  size: { width: number; height: number };
  pins: PinDef[];
  symbol: string;
  defaultVariantId?: ComponentVariantId;
  variantId?: ComponentVariantId;
  variantLabel?: string;
  variants?: ComponentVariantDef[];
}

export interface ComponentInstance {
  scale?: import("./componentScaleModel").ComponentScale;
  id: string;
  type: ComponentType;
  variantId?: ComponentVariantId;
  ref: string;
  x: number;
  y: number;
  rotation: number;
  mirrored: boolean;
  values: Record<string, string>;
  appearance?: ComponentAppearance;
  temporarilyDeleted?: boolean;
}

export interface ComponentAppearance {
  color?: string;
}

export type WireRouteMode = "orthogonal" | "freeAngle";

export interface Wire {
  id: string;
  layerId?: string;
  points: Point[];
  routeMode: WireRouteMode;
  appearance?: WireAppearance;
  temporarilyDeleted?: boolean;
}

export type WireVariant = "signal" | "wide";
export type WireEndpointMarker = "default" | "arrow" | "circle";
export type WireLineWidth = "a" | "2a";

export interface WireAppearance {
  variant: WireVariant;
  color?: string;
  lineWidth?: WireLineWidth;
  strokeWidth?: number;
  startMarker?: WireEndpointMarker;
  endMarker?: WireEndpointMarker;
  digitalSlash?: boolean;
  digitalLabel?: string;
}

export interface NetLabelAttachment {
  /** Empty when the label is floating and therefore electrically inactive. */
  wireId: string;
  point: Point;
}

export interface NetLabel {
  id: string;
  layerId?: string;
  fontFamily?: SchematicTextFont;
  /** Rotation in 90-degree steps around the label's lower-center anchor. */
  rotation?: number;
  mirrored?: boolean;
  name: string;
  attachment: NetLabelAttachment;
}

export const NOTE_ANCHORS = [
  "upperLeft", "centerLeft", "lowerLeft", "upperCenter", "centerCenter", "lowerCenter",
  "upperRight", "centerRight", "lowerRight"
] as const;
export type SchematicNoteAnchor = typeof NOTE_ANCHORS[number];

export interface SchematicLayer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
}

export interface SchematicLayerObjectState {
  visible?: boolean;
  z?: number;
}

export type SchematicLayerObjectStates = Record<string, SchematicLayerObjectState>;

export interface SchematicNote {
  rotation?: 0 | 90 | 180 | 270;
  id: string;
  layerId?: string;
  x: number;
  y: number;
  width: number;
  height?: number;
  anchor?: SchematicNoteAnchor;
  text: string;
  /** Undefined uses the default fill; null explicitly disables the fill. */
  backgroundColor?: string | null;
  backgroundEnabled?: boolean;
  backgroundOpacity?: number;
  textColor?: string;
  fontSizePx?: number;
  fontFamily?: SchematicTextFont;
}

export interface JunctionAppearance {
  point: Point;
  color: string;
}

/** Physical endpoint identities. Equal coordinates alone never join these nodes. */
export interface SchematicConnections {
  /** One node identity for each vertex in a wire's existing points array. */
  wires: Record<string, string[]>;
  /** Component and stable pin identities, independent of symbol presentation. */
  pins: Record<string, Record<string, string>>;
}

export type InductorCouplingLabelMode = "coefficient" | "ratio";

export interface InductorCoupling {
  id: string;
  layerId?: string;
  inductorAId: string;
  inductorBId: string;
  coefficient: string;
  coefficientAuto: boolean;
  labelMode: InductorCouplingLabelMode;
  turnsRatio?: readonly [number, number];
  showLabel: boolean;
  labelFontSize?: number;
  labelOffset?: Point;
  showArc: boolean;
  showCore: boolean;
  arcFlipped: boolean;
  appearance?: ComponentAppearance;
}

/** Durable schematic content. */
export interface SchematicContent {
  display?: SchematicDisplaySettings;
  netlistProcess?: ProcessId;
  components: ComponentInstance[];
  wires: Wire[];
  connections: SchematicConnections;
  inductorCouplings?: InductorCoupling[];
  junctionAppearances: JunctionAppearance[];
  netLabels: NetLabel[];
  notes: SchematicNote[];
  layers?: SchematicLayer[];
  layerObjectStates?: SchematicLayerObjectStates;
}

export interface SchematicDisplaySettings {
  wireCrossings?: "plain" | "hop";
  lineEnds?: "round" | "square";
  junctionSize?: "small" | "medium" | "large";
  textFont?: SchematicTextFont;
}

/** Runtime document shape. `junctions` is derived and omitted from durable content. */
export interface SchematicDocument extends SchematicContent {
  junctions: Point[];
}

/** Per-mounted-view state. It is not part of durable schematic content. */
export interface SchematicViewState {
  zoom: number;
  translate: Point;
  presentationMode: boolean;
}

export interface NetlistPin {
  componentId: string;
  componentRef: string;
  componentType: ComponentType;
  pinId: string;
  pinRole: PinRole;
  point: Point;
  netId: string;
}

export interface NetlistComponent {
  instance: ComponentInstance;
  def: ComponentDef;
  pins: Record<string, string>;
}

export interface ExtractedNetlist {
  nets: Map<string, Point[]>;
  pins: NetlistPin[];
  components: NetlistComponent[];
  diagnostics: string[];
}

export interface AnalysisPortSelection {
  inputP: string;
  inputN: string;
  outputP: string;
  outputN: string;
  sourceId?: string;
  currentOutput?: string;
  smallSignal?: Record<string, Record<string, string>>;
  mode?: AnalysisMode;
  loopProbeId?: string;
  loopExcitation?: "differential" | "common";
  differentialInput?: DifferentialSourcePair;
}

export interface DifferentialSourcePair {
  kind: "voltageSource" | "currentSource";
  positiveId: string;
  negativeId: string;
}

export type AnalysisMode = "normal" | "differential" | "loop";

export type AnalysisQuantity = "all" | "transfer" | "zin" | "zout";

export interface ClosedLoopSelection {
  injectionNet: string;
  forwardProbeId: string;
  returnProbeId: string;
  smallSignal?: AnalysisPortSelection["smallSignal"];
}

export interface ProbeLoopSelection {
  probeId: string;
  excitation: "differential" | "common";
  smallSignal?: AnalysisPortSelection["smallSignal"];
}

export interface AnalysisPolynomial {
  coefficients: string[];
  rootsTex?: string[];
  rootCoefficientsTex?: string;
  numericRoots?: Array<{ real: number; imaginary: number }>;
}

export interface AnalysisTransferSummary {
  numerator: AnalysisPolynomial;
  denominator: AnalysisPolynomial;
  dcTex: string;
  highFrequencyTex?: string;
  expandedTex: string;
  compactTex: string;
}

export interface LoopSweep {
  startHz: number;
  stopHz: number;
  samples: Array<{ frequencyHz: number; gainDb: number; phaseDeg: number } | null>;
  unityCrossings: Array<{ frequencyHz: number; phaseMarginDeg: number }>;
  phaseCrossings: Array<{ frequencyHz: number; gainMarginDb: number }>;
  diagnostics: string[];
}

export interface AnalysisFrequencyResponse {
  frequencyHz: number;
  magnitude: number;
  phaseDeg: number;
}

export interface AnalysisSweepSample {
  frequencyHz: number;
  magnitude: number;
  magnitudeDb: number;
  phaseDeg: number;
}

export interface AnalysisFrequencySweep {
  startHz: number;
  stopHz: number;
  points: number;
  samples: Array<AnalysisSweepSample | null>;
  diagnostics: string[];
}

export interface AnalysisResult {
  ok: boolean;
  diagnostics: string[];
  transferTex?: string;
  transferExpression?: string;
  inputImpedanceTex?: string;
  inputImpedanceExpression?: string;
  outputImpedanceTex?: string;
  outputImpedanceExpression?: string;
  equations?: string[];
  transferLabel?: string;
  transferUnit?: "V/V" | "A/A" | "V/A" | "A/V";
  transferSummary?: AnalysisTransferSummary;
  modelNotes?: string[];
  targets?: string[];
  loopCurrents?: { ix: string; iy: string };
  differentialResults?: { differential: AnalysisResult; common: AnalysisResult };
  cmrr?: { status: "finite"; expression: string; tex: string }
    | { status: "infinite" | "undefined" }
    | { status: "unavailable"; diagnostic: string };
  loopMode?: "single" | ProbeLoopSelection["excitation"];
  loopSweep?: LoopSweep;
  frequencySweep?: AnalysisFrequencySweep;
  frequencyResponse?: AnalysisFrequencyResponse;
}
