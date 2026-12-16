import { switchControlPosition } from "./switchModel";
import { GRID_SIZE, SYMBOL_GRID_SIZE, type ComponentDef, type ComponentInstance, type ComponentType, type ComponentVariantDef, type ComponentVariantId, type PinDef, type TerminalClass } from "./types";
import { AMPLIFIER_PIN_ROW, COMPARATOR_CLOCK_PIN_Y, DIFFERENTIAL_AMPLIFIER_PINS, SINGLE_ENDED_AMPLIFIER_PINS } from "./amplifierPinGeometry";
import { arcPoints, arcSize, DEFAULT_ARC_POINTS } from "./arcComponentModel";
import { circleSize } from "./circleComponentModel";
import { libraryPathSize } from "./libraryPathPoints";
import { DEFAULT_POLYGON_POINTS, polygonPoints } from "./polygonComponentModel";
import { DEFAULT_POLYLINE_POINTS, polylinePoints, polylineSize } from "./polylineComponentModel";
import { componentScale, scaleComponentDefinition } from "./componentScaleModel";
import { DEFAULT_TRIANGLE_SETTINGS, TRIANGLE_VERTICES, triangleSettings, triangleSettingsValues, triangleSize } from "./triangleComponentModel";
import { blockGeometry, blockPorts, PORT_TERMINAL, readSheetPort, roleForPort } from "./hierarchyPins";
import { shortPinsEnabled, resolveShortPinGeometry } from "./shortPinModel";
import {
  boxedComponentPinPoint,
  boxedComponentSize,
  boxedHorizontalPins
} from "./boxedComponentModel";
import {
  DEFAULT_MOS_VIEW_VARIANT_ID,
  MOS_PIN_VIEWS,
  MOS_VIEW_STYLES,
  MOS_THICK_GATE_SYMBOL_SUFFIX,
  mosThickGate,
  mosViewLabel,
  mosViewVariantId
} from "./mosViewModel";
import {
  DEFAULT_RECTANGLE_SETTINGS,
  rectangleDefaultValues,
  rectangleSettings,
  rectangleSize
} from "./rectangleComponentModel";
import {
  DEFAULT_FUNCTION_BLOCK_VIEW,
  DEFAULT_FUNCTION_BLOCK_GAIN,
  FUNCTION_BLOCK_GAIN_VALUE_KEY,
  DELAY_VALUE_KEY,
  defaultDelayValue,
  supportsFunctionBlockGain,
  functionBlockViewOptions,
  isFunctionBlockType,
  resolveFunctionBlockModel,
  type FunctionBlockType
} from "./functionBlockModel";
import {
  isTransistorComponentType,
  symbolWithTransistorCircle,
  transistorCircleVisible
} from "./transistorCircleModel";
import {
  differentialOutputsSame,
  resolveDifferentialOutputPins,
  supportsDifferentialOutputOrder
} from "./differentialOutputModel";
import {
  DEFAULT_LOGIC_GATE_INPUT_COUNT,
  logicGatePins,
  logicGateTerminalClass,
  optionalLogicSupplyPins,
  logicSupplyPins,
  logicGateSize,
  logicGateSymbolId,
  logicGateVariantId,
  logicGateVariants,
  type LogicGateType
} from "./logicGateModel";
import {
  DEFAULT_DFF_SETTINGS,
  DFF_SIZE,
  dffPins,
  dffSettings
} from "./dffModel";
import {
  ADC_CLOCK_PIN_X,
  ADC_SUPPLY_PIN_X,
  CONVERTER_BITS_VALUE_KEY,
  CONVERTER_CLOCK_PIN_Y,
  CONVERTER_SUPPLY_PIN_Y,
  DAC_CLOCK_PIN_X,
  DAC_SUPPLY_PIN_X,
  converterBitCount,
  converterBitsValue,
  converterBusName,
  DEFAULT_CONVERTER_BITS
} from "./converterModel";
import { componentClockForInstance } from "./clockModel";
import { voltageSourceFieldValue } from "./voltageSourceModel";
import {
  DEFAULT_SPNT_THROW_COUNT, SPNT_POSITION_VALUE_KEY,
  spntPins, spntPosition, spntSize, spntSymbolId, spntThrowCount, spntVariants
} from "./spntSwitchModel";
import {
  TAPPED_INDUCTOR_SIZE,
  PLANAR_INDUCTOR_SIZE,
  isPlanarInductor,
  planarInductorPins,
  inductorTap,
  inductorSymbolStyle,
  tappedInductorPins
} from "./inductorModel";

const TWO_TERMINAL_SIZE = { width: 100, height: 56 };
const ONE_TERMINAL_SIZE = { width: 60, height: 52 };
const THREE_TERMINAL_SIZE = { width: 116, height: 92 };
const VERTICAL_SOURCE_SIZE = { width: TWO_TERMINAL_SIZE.height, height: TWO_TERMINAL_SIZE.width };
const DIFFERENTIAL_FOUR_PORT_SIZE = { width: 240, height: 176 };
const INVERTER_SIZE = { width: 100, height: 64 };
const CONVERTER_SIZE = { width: 100, height: 4 * SYMBOL_GRID_SIZE };
const SLICER_SIZE = boxedComponentSize(2, 2);
const TRANSMISSION_GATE_SIZE = boxedComponentSize(2, 2);
const MOS_SIZE = { width: 100, height: 100 };
const OPERATOR_SIZE = { width: 4 * SYMBOL_GRID_SIZE, height: 4 * SYMBOL_GRID_SIZE };
const ANNOTATION_SIZE = { width: 180, height: 30 };
const DEFAULT_RECTANGLE_SIZE = rectangleSize(DEFAULT_RECTANGLE_SETTINGS);

const TWO_TERMINAL_PINS: PinDef[] = [
  { id: "p", label: "+", role: "p", x: -40, y: 0 },
  { id: "n", label: "-", role: "n", x: 40, y: 0 }
];

const DIODE_PINS: PinDef[] = [
  { id: "a", label: "A", role: "p", x: -40, y: 0 },
  { id: "k", label: "K", role: "n", x: 40, y: 0 }
];

const GROUND_PINS: PinDef[] = [{ id: "g", label: "0", role: "gnd", x: 0, y: -20 }];
const VDD_PINS: PinDef[] = [{ id: "vdd", label: "VDD", role: "p", x: 0, y: 20 }];

function threeTerminalAmplifierPins(outputX: number): PinDef[] {
  const { inputX } = SINGLE_ENDED_AMPLIFIER_PINS;
  return [
    { id: "inp", label: "+", role: "ctrlP", x: inputX, y: -AMPLIFIER_PIN_ROW },
    { id: "inn", label: "-", role: "ctrlN", x: inputX, y: AMPLIFIER_PIN_ROW },
    { id: "out", label: "out", role: "out", x: outputX, y: 0 }
  ];
}

const THREE_TERMINAL_AMP_PINS = threeTerminalAmplifierPins(SINGLE_ENDED_AMPLIFIER_PINS.triangleOutputX);

const CLOCKED_THREE_TERMINAL_AMP_PINS: PinDef[] = [
  ...THREE_TERMINAL_AMP_PINS,
  { id: "clk", label: "clk", role: "clk", x: 0, y: COMPARATOR_CLOCK_PIN_Y }
];

const VERTICAL_SOURCE_PINS: PinDef[] = TWO_TERMINAL_PINS.map(pin => ({ ...pin, x: 0, y: pin.x }));
const DIFFERENTIAL_PROBE_PINS: PinDef[] = [
  { id: "pPlus", label: "P+", role: "p", x: -40, y: -20 },
  { id: "nPlus", label: "N+", role: "n", x: 40, y: -20 },
  { id: "pMinus", label: "P−", role: "p", x: -40, y: 20 },
  { id: "nMinus", label: "N−", role: "n", x: 40, y: 20 }
];

function differentialAmplifierPins(outputX: number): PinDef[] {
  const { inputX } = DIFFERENTIAL_AMPLIFIER_PINS;
  return [
    { id: "inp", label: "in+", role: "ctrlP", x: inputX, y: -AMPLIFIER_PIN_ROW },
    { id: "inn", label: "in-", role: "ctrlN", x: inputX, y: AMPLIFIER_PIN_ROW },
    { id: "outp", label: "out+", role: "outP", x: outputX, y: -AMPLIFIER_PIN_ROW },
    { id: "outn", label: "out-", role: "outN", x: outputX, y: AMPLIFIER_PIN_ROW }
  ];
}

const DIFFERENTIAL_FOUR_PORT_PINS = differentialAmplifierPins(DIFFERENTIAL_AMPLIFIER_PINS.triangleOutputX);

const CLOCKED_DIFFERENTIAL_FIVE_PORT_PINS: PinDef[] = [
  ...DIFFERENTIAL_FOUR_PORT_PINS,
  { id: "clk", label: "clk", role: "clk", x: 0, y: COMPARATOR_CLOCK_PIN_Y }
];

const INVERTER_PINS: PinDef[] = [
  { id: "in", label: "in", role: "in", x: -40, y: 0 },
  { id: "out", label: "out", role: "out", x: 40, y: 0 }
];
const INVERTER_SUPPLY_PINS: PinDef[] = [
  ...INVERTER_PINS,
  ...logicSupplyPins(0, 3 * GRID_SIZE)
];
function converterSupplyPins(x: number): PinDef[] {
  return [
    { id: "vdd", label: "VDD", role: "p", x, y: -CONVERTER_SUPPLY_PIN_Y },
    { id: "vss", label: "VSS", role: "n", x, y: CONVERTER_SUPPLY_PIN_Y }
  ];
}
const ADC_SUPPLY_PINS = converterSupplyPins(ADC_SUPPLY_PIN_X);
const DAC_SUPPLY_PINS = converterSupplyPins(DAC_SUPPLY_PIN_X);
const ADC_PINS: PinDef[] = [...INVERTER_PINS, ...ADC_SUPPLY_PINS];
const DAC_PINS: PinDef[] = [...INVERTER_PINS, ...DAC_SUPPLY_PINS];
const ADC_CLOCKED_PINS: PinDef[] = [
  ...INVERTER_PINS,
  { id: "clk", label: "clk", role: "clk", x: ADC_CLOCK_PIN_X, y: CONVERTER_CLOCK_PIN_Y },
  ...ADC_SUPPLY_PINS
];
const DAC_CLOCKED_PINS: PinDef[] = [
  ...INVERTER_PINS,
  { id: "clk", label: "clk", role: "clk", x: DAC_CLOCK_PIN_X, y: CONVERTER_CLOCK_PIN_Y },
  ...DAC_SUPPLY_PINS
];
const SLICER_PINS = boxedHorizontalPins(SLICER_SIZE);
const SLICER_CLOCKED_PINS: PinDef[] = [
  ...SLICER_PINS,
  {
    id: "clk",
    label: "clk",
    role: "clk",
    ...boxedComponentPinPoint(SLICER_SIZE, "bottom")
  }
];
const SWITCH_PINS: PinDef[] = [
  ...TWO_TERMINAL_PINS,
  { id: "ctrl", label: "Ctrl", role: "ctrlP", x: 0, y: -20 }
];

const OPERATOR_PINS: PinDef[] = [
  { id: "left", label: "Left", role: "in", x: -2 * SYMBOL_GRID_SIZE, y: 0 },
  { id: "top", label: "Top", role: "in", x: 0, y: -2 * SYMBOL_GRID_SIZE },
  { id: "right", label: "Right", role: "out", x: 2 * SYMBOL_GRID_SIZE, y: 0 },
  { id: "bottom", label: "Bottom", role: "in", x: 0, y: 2 * SYMBOL_GRID_SIZE }
];

const MOS_PINS: PinDef[] = [
  { id: "d", label: "D", role: "drain", x: 0, y: -40 },
  { id: "g", label: "G", role: "gate", x: -40, y: 0 },
  { id: "s", label: "S", role: "source", x: 0, y: 40 },
  { id: "b", label: "B", role: "bulk", x: 0, y: 0 }
];

const PMOS_PINS: PinDef[] = [
  { id: "s", label: "S", role: "source", x: 0, y: -40 },
  { id: "g", label: "G", role: "gate", x: -40, y: 0 },
  { id: "d", label: "D", role: "drain", x: 0, y: 40 },
  { id: "b", label: "B", role: "bulk", x: 0, y: 0 }
];

const MOS_THREE_PIN_PINS: PinDef[] = MOS_PINS.filter((pin) => pin.id !== "b");
const PMOS_THREE_PIN_PINS: PinDef[] = PMOS_PINS.filter((pin) => pin.id !== "b");
const NPN_PINS: PinDef[] = [
  { id: "c", label: "C", role: "collector", x: 0, y: -40 },
  { id: "b", label: "B", role: "base", x: -40, y: 0 },
  { id: "e", label: "E", role: "emitter", x: 0, y: 40 }
];
const PNP_PINS: PinDef[] = [
  { id: "e", label: "E", role: "emitter", x: 0, y: -40 },
  { id: "b", label: "B", role: "base", x: -40, y: 0 },
  { id: "c", label: "C", role: "collector", x: 0, y: 40 }
];
type ThreeTerminalAmplifierType = Extract<ComponentType, "opAmp" | "ota">;
type DifferentialAmplifierType = Extract<ComponentType, "diffAmp" | "diffOta">;
type SingleInputAmplifierType = Extract<ComponentType, "amp" | "gm">;

type ValueFieldDef = Pick<ComponentDef, "valueKey" | "valueLabel" | "valuePlaceholder" | "valueUnit">;

function mainValue(valueLabel: string, valuePlaceholder: string, valueUnit?: string): ValueFieldDef {
  return {
    valueKey: "main",
    valueLabel,
    valuePlaceholder,
    ...(valueUnit ? { valueUnit } : {})
  };
}

const RESISTANCE_VALUE = mainValue("Resistance", "1k", "Ω");
const CAPACITANCE_VALUE = mainValue("Capacitance", "1p", "F");
const INDUCTANCE_VALUE = mainValue("Inductance", "1n", "H");
const VOLTAGE_VALUE = mainValue("Voltage", "1", "V");
const CURRENT_VALUE = mainValue("Current", "1m", "A");
const GAIN_VALUE = mainValue("Gain", "1");
const TRANSCONDUCTANCE_VALUE = mainValue("Transconductance", "1m", "S");
const TRANSRESISTANCE_VALUE = mainValue("Transresistance", "1k", "Ω");
const CONVERTER_BITS_VALUE: ValueFieldDef = {
  valueKey: CONVERTER_BITS_VALUE_KEY,
  valueLabel: "Bits",
  valuePlaceholder: DEFAULT_CONVERTER_BITS,
  valueUnit: "b"
};

function clonePins(pins: PinDef[]) {
  return pins.map((pin) => ({ ...pin }));
}

function mosVariants(baseSymbol: "nmos" | "pmos"): ComponentVariantDef[] {
  const pins = baseSymbol === "pmos" ? PMOS_PINS : MOS_PINS;
  const threePinPins = baseSymbol === "pmos" ? PMOS_THREE_PIN_PINS : MOS_THREE_PIN_PINS;
  return MOS_PIN_VIEWS.flatMap((pinView) =>
    MOS_VIEW_STYLES.map((style) => {
      const settings = { pins: pinView, ...style };
      const id = mosViewVariantId(settings);
      return {
        id,
        label: mosViewLabel(settings),
        terminalClass: pinView === "3pin" ? "threeTerminal" : "fourTerminal",
        size: MOS_SIZE,
        pins: pinView === "3pin" ? threePinPins : pins,
        symbol: `${baseSymbol}-${id}`
      };
    })
  );
}

function component(options: {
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
  nameFormat?: ComponentDef["nameFormat"];
  centeredRefLabel?: boolean;
  bodyPolygon?: ComponentDef["bodyPolygon"];
  bodyPolyline?: ComponentDef["bodyPolyline"];
  bodyArc?: ComponentDef["bodyArc"];
  editableGainPolarity?: boolean;
  editablePinVisibility?: boolean;
  editablePinVisibilityIds?: string[];
  editablePinMode?: boolean;
  size: { width: number; height: number };
  pins: PinDef[];
  symbol: string;
  defaultVariantId?: ComponentVariantId;
  variants?: ComponentVariantDef[];
}): ComponentDef {
  return {
    ...options,
    nameFormat: options.nameFormat ?? "schematic",
    defaultValues: options.defaultValues ? { ...options.defaultValues } : undefined,
    pins: clonePins(options.pins),
    variants: options.variants?.map((variant) => ({ ...variant, size: { ...variant.size }, pins: clonePins(variant.pins) }))
  };
}

function circularOperator(
  type: Extract<ComponentType, "plus" | "multiply">,
  label: string,
  valuePrefix: string,
  editablePinMode = false,
  valueField?: ValueFieldDef,
  extraDefaults: Record<string, string> = {}
) {
  return component({
    type,
    label,
    hotLabel: type,
    terminalClass: "fourTerminal",
    valuePrefix,
    defaultLabelVisible: false,
    editablePinVisibility: true,
    ...(valueField ?? {}),
    ...(editablePinMode ? { editablePinMode: true } : {}),
    defaultValues: {
      "pinVisible:top": "false",
      ...extraDefaults,
      ...(editablePinMode
        ? {
            "pinMode:left": "positive",
            "pinMode:top": "positive",
            "pinMode:right": "output",
            "pinMode:bottom": "negative"
          }
        : {})
    },
    size: OPERATOR_SIZE,
    pins: OPERATOR_PINS,
    symbol: type
  });
}

function logicGate(type: LogicGateType, label: string) {
  return component({
    type,
    label,
    hotLabel: type,
    terminalClass: logicGateTerminalClass(DEFAULT_LOGIC_GATE_INPUT_COUNT),
    valuePrefix: label,
    nameFormat: "indexed",
    ...optionalLogicSupplyPins(),
    size: logicGateSize(DEFAULT_LOGIC_GATE_INPUT_COUNT),
    pins: logicGatePins(DEFAULT_LOGIC_GATE_INPUT_COUNT),
    symbol: logicGateSymbolId(type, DEFAULT_LOGIC_GATE_INPUT_COUNT),
    defaultVariantId: logicGateVariantId(DEFAULT_LOGIC_GATE_INPUT_COUNT),
    variants: logicGateVariants(type)
  });
}

function oneTerminal(type: ComponentType, label: string, hotLabel: string, symbol: string, pins = GROUND_PINS) {
  return component({ type, label, hotLabel, terminalClass: "oneTerminal", size: ONE_TERMINAL_SIZE, pins, symbol });
}

function twoTerminal(
  type: ComponentType,
  label: string,
  hotLabel: string,
  valuePrefix: string,
  symbol: string,
  valueField?: ValueFieldDef,
  pins = TWO_TERMINAL_PINS
) {
  return component({
    type,
    label,
    hotLabel,
    terminalClass: "twoTerminal",
    valuePrefix,
    ...valueField,
    size: TWO_TERMINAL_SIZE,
    pins,
    symbol
  });
}

function probe(
  type: "iprobe" | "diffIProbe" | "voltageProbe",
  prefix: string,
  hotLabel: string,
  size: ComponentDef["size"],
  pins: PinDef[],
  terminalClass: TerminalClass,
  views: readonly (readonly [string, string, string])[]
) {
  return component({
    type, label: type === "diffIProbe" ? "DIP" : prefix, hotLabel, valuePrefix: prefix, terminalClass, size, pins,
    symbol: views[0][2], defaultVariantId: views[0][0],
    variants: views.map(([id, label, symbol]) => ({ id, label, symbol, terminalClass, size, pins }))
  });
}

function controlledSource(
  type: "vcvs" | "vccs" | "cccs" | "ccvs", label: string, valuePrefix: string, valueField: ValueFieldDef
) {
  return component({
    type, label, hotLabel: type, valuePrefix, ...valueField, terminalClass: "twoTerminal",
    size: VERTICAL_SOURCE_SIZE, pins: VERTICAL_SOURCE_PINS,
    symbol: type === "vccs" || type === "cccs" ? "controlledCurrentSource" : "controlledVoltageSource"
  });
}

function amplifierSupplyPins(x: number): PinDef[] {
  return [
    { id: "vdd", label: "VDD", role: "p", x, y: -5 * GRID_SIZE },
    { id: "vss", label: "VSS", role: "n", x, y: 5 * GRID_SIZE }
  ];
}

const amplifierSupplyOptions = {
  editablePinVisibility: true,
  editablePinVisibilityIds: ["vdd", "vss"],
  defaultValues: { "pinVisible:vdd": "false", "pinVisible:vss": "false" }
};

function threeTerminalAmplifier(
  type: ThreeTerminalAmplifierType,
  label: string,
  hotLabel: string,
  valuePrefix: string,
  symbol: string,
  valueField: ValueFieldDef
) {
  return component({
    type,
    label,
    hotLabel,
    terminalClass: "threeTerminal",
    valuePrefix,
    ...valueField,
    centeredRefLabel: true,
    size: THREE_TERMINAL_SIZE,
    pins: [...(type === "ota" ? threeTerminalAmplifierPins(SINGLE_ENDED_AMPLIFIER_PINS.trapezoidOutputX) : THREE_TERMINAL_AMP_PINS),
      ...amplifierSupplyPins(-2 * GRID_SIZE)],
    ...amplifierSupplyOptions,
    symbol
  });
}

function differentialAmplifier(
  type: DifferentialAmplifierType,
  label: string,
  hotLabel: string,
  valuePrefix: string,
  valueField: ValueFieldDef,
  symbol = "differentialAmp"
) {
  return component({
    type,
    label,
    hotLabel,
    terminalClass: "fourTerminal",
    valuePrefix,
    ...valueField,
    centeredRefLabel: true,
    size: DIFFERENTIAL_FOUR_PORT_SIZE,
    pins: [...(type === "diffOta" ? differentialAmplifierPins(DIFFERENTIAL_AMPLIFIER_PINS.trapezoidOutputX) : DIFFERENTIAL_FOUR_PORT_PINS),
      ...amplifierSupplyPins(-4 * GRID_SIZE)],
    ...amplifierSupplyOptions,
    symbol
  });
}

function variableTwoTerminal(
  type: "resistor" | "capacitor",
  label: string,
  hotLabel: string,
  valuePrefix: string,
  symbol: string,
  valueField: ValueFieldDef
) {
  return component({
    type,
    label,
    hotLabel,
    terminalClass: "twoTerminal",
    valuePrefix,
    ...valueField,
    size: TWO_TERMINAL_SIZE,
    pins: TWO_TERMINAL_PINS,
    symbol,
    defaultVariantId: "fixed",
    variants: fixedVariableVariants("twoTerminal", TWO_TERMINAL_SIZE, TWO_TERMINAL_PINS, symbol)
  });
}

function fixedVariableVariants(
  terminalClass: TerminalClass,
  size: { width: number; height: number },
  pins: PinDef[],
  symbol: string
): ComponentVariantDef[] {
  return [
    { id: "fixed", label: "Fixed", terminalClass, size, pins, symbol },
    { id: "variable", label: "Variable", terminalClass, size, pins, symbol: `${symbol}-variable` }
  ];
}

function voltageSourceVariants(): ComponentVariantDef[] {
  return [
    { id: "dc", label: "dc", symbol: "voltageSource", valueLabel: "Voltage" },
    { id: "sine", label: "sine", symbol: "voltageSource-sine", valueLabel: "Amplitude 1 (Vpk)" },
    { id: "pulse", label: "pulse", symbol: "voltageSource-square", valueLabel: "One value" },
    { id: "exp", label: "exp", symbol: "voltageSource-exp", valueLabel: "One value" },
    { id: "bit", label: "bit", symbol: "voltageSource-bit", valueLabel: "One value" },
    { id: "pwl", label: "pwl", symbol: "voltageSource-pwl", valueLabel: "DC offset" },
    { id: "ramp", label: "ramp", symbol: "voltageSource-ramp-up", valueLabel: "End voltage" },
    { id: "noise", label: "noise", symbol: "voltageSource-noise", valueLabel: "Amplitude" }
  ].map((variant) => ({
    ...variant,
    terminalClass: "twoTerminal" as const,
    size: TWO_TERMINAL_SIZE,
    pins: TWO_TERMINAL_PINS,
    valuePlaceholder: "1"
  }));
}

function functionBlockVariants(type: FunctionBlockType): ComponentVariantDef[] {
  return functionBlockViewOptions(type).map(({ id, label }) => {
    const model = resolveFunctionBlockModel({ type, variantId: id, values: {} });
    if (!model) throw new Error(`Missing ${type} function-block geometry.`);
    return {
      id,
      label,
      terminalClass: "twoTerminal",
      size: { ...model.size },
      pins: model.pins.map((pin) => ({ ...pin })),
      symbol: "function-block"
    };
  });
}

function functionBlock(
  type: Extract<ComponentType, "integrator" | "differentiator" | "delay" | "filter">,
  label: string,
  hotLabel: string,
  valuePrefix: string,
  variants: ComponentVariantDef[]
) {
  const defaultVariantId = DEFAULT_FUNCTION_BLOCK_VIEW[type];
  const model = resolveFunctionBlockModel({ type, variantId: defaultVariantId, values: {} });
  if (!model) throw new Error(`Missing default ${type} function-block geometry.`);
  return component({
    type,
    label,
    hotLabel,
    terminalClass: "twoTerminal",
    valuePrefix,
    defaultLabelVisible: false,
    size: { ...model.size },
    ...(supportsFunctionBlockGain(type) ? {
      ...GAIN_VALUE,
      valueKey: FUNCTION_BLOCK_GAIN_VALUE_KEY,
      defaultValues: { [FUNCTION_BLOCK_GAIN_VALUE_KEY]: DEFAULT_FUNCTION_BLOCK_GAIN }
    } : {}),
    ...(type === "delay" ? { valueKey: DELAY_VALUE_KEY, valueLabel: "Value", valuePlaceholder: defaultDelayValue() } : {}),
    pins: model.pins.map((pin) => ({ ...pin })),
    symbol: "function-block",
    defaultVariantId,
    variants
  });
}

function analogBufferVariants(): ComponentVariantDef[] {
  return [
    {
      id: "linear",
      label: "Linear",
      terminalClass: "twoTerminal",
      size: INVERTER_SIZE,
      pins: clonePins(INVERTER_PINS),
      symbol: "analogBuffer"
    },
    {
      id: "nonlinear",
      label: "Nonlinear",
      terminalClass: "twoTerminal",
      size: INVERTER_SIZE,
      pins: clonePins(INVERTER_PINS),
      symbol: "analogBuffer-nonlinear"
    }
  ];
}

function analogBufferFamily() {
  return component({
    type: "analogBuffer",
    label: "BUF",
    hotLabel: "abuffer",
    terminalClass: "twoTerminal",
    valuePrefix: "X",
    editableGainPolarity: true,
    size: INVERTER_SIZE,
    pins: INVERTER_PINS,
    symbol: "analogBuffer",
    defaultVariantId: "linear",
    variants: analogBufferVariants()
  });
}

function singleInputAmplifier(type: SingleInputAmplifierType, label: string, hotLabel: string, valuePrefix: string) {
  return component({
    type,
    label,
    hotLabel,
    terminalClass: "twoTerminal",
    valuePrefix,
    ...(type === "gm" ? TRANSCONDUCTANCE_VALUE : GAIN_VALUE),
    centeredRefLabel: true,
    editableGainPolarity: true,
    size: INVERTER_SIZE,
    pins: INVERTER_PINS,
    symbol: type === "gm" ? "singleInputGm" : type
  });
}

export const COMPONENT_CATALOG: Record<ComponentType, ComponentDef> = {
  gnd: { ...oneTerminal("gnd", "GND", "gnd", "gnd"), defaultLabelVisible: false },
  vdd: {
    ...oneTerminal("vdd", "VDD", "vdd", "vdd", VDD_PINS),
    ...VOLTAGE_VALUE,
    defaultLabelVisible: false
  },
  resistor: variableTwoTerminal("resistor", "R", "resistor", "R", "resistor", RESISTANCE_VALUE),
  capacitor: variableTwoTerminal("capacitor", "C", "capacitor", "C", "capacitor", CAPACITANCE_VALUE),
  inductor: {
    ...twoTerminal("inductor", "L", "inductor", "L", "inductor", INDUCTANCE_VALUE),
    defaultVariantId: "coil",
    variants: [
      { id: "coil", label: "schematic", terminalClass: "twoTerminal", size: TWO_TERMINAL_SIZE, pins: TWO_TERMINAL_PINS, symbol: "inductor" },
      { id: "planar", label: "layout", terminalClass: "twoTerminal", size: PLANAR_INDUCTOR_SIZE, pins: planarInductorPins(), symbol: "inductor-planar" }
    ]
  },
  diode: twoTerminal("diode", "D", "diode", "D", "diode", undefined, DIODE_PINS),
  impedance: twoTerminal("impedance", "Z", "impedance", "Z", "impedance"),
  admittance: twoTerminal("admittance", "Y", "admittance", "Y", "impedance"),
  voltageSource: component({
    type: "voltageSource",
    label: "V",
    hotLabel: "vsource",
    terminalClass: "twoTerminal",
    valuePrefix: "V",
    ...VOLTAGE_VALUE,
    size: TWO_TERMINAL_SIZE,
    pins: TWO_TERMINAL_PINS,
    symbol: "voltageSource",
    defaultVariantId: "dc",
    variants: voltageSourceVariants()
  }),
  currentSource: twoTerminal("currentSource", "I", "isource", "I", "currentSource", CURRENT_VALUE),
  battery: twoTerminal("battery", "BAT", "battery", "V", "battery", VOLTAGE_VALUE),
  iprobe: probe("iprobe", "IP", "iprobe", TWO_TERMINAL_SIZE, TWO_TERMINAL_PINS, "twoTerminal", [
    ["triangle", "Triangle", "iprobe"], ["arrow", "Arrow", "iprobe-arrow"]
  ]),
  diffIProbe: probe("diffIProbe", "IP", "different_iprobe", { width: 80, height: 80 }, DIFFERENTIAL_PROBE_PINS, "fourTerminal", [
    ["triangle", "Triangle", "diffIProbe"], ["arrow", "Arrow", "diffIProbe-arrow"]
  ]),
  voltageProbe: probe("voltageProbe", "VP", "vprobe", VERTICAL_SOURCE_SIZE, VERTICAL_SOURCE_PINS, "twoTerminal", [
    ["meter", "Voltmeter", "voltageProbe"], ["polarity", "Plus and minus", "voltageProbe-polarity"]
  ]),
  plus: circularOperator("plus", "+", "SUM", true),
  multiply: circularOperator("multiply", "×", "MUL", false, GAIN_VALUE, { main: "1" }),
  adc: component({
    type: "adc",
    label: "ADC",
    hotLabel: "adc",
    terminalClass: "twoTerminal",
    valuePrefix: "ADC",
    ...CONVERTER_BITS_VALUE,
    ...amplifierSupplyOptions,
    defaultValues: { [CONVERTER_BITS_VALUE_KEY]: DEFAULT_CONVERTER_BITS, ...amplifierSupplyOptions.defaultValues },
    defaultLabelVisible: false,
    editablePinVisibility: true,
    editablePinVisibilityIds: ["out", "vdd", "vss"],
    size: CONVERTER_SIZE,
    pins: ADC_PINS,
    symbol: "adc",
    defaultVariantId: "plain",
    variants: [
      {
        id: "plain",
        label: "Plain",
        terminalClass: "twoTerminal",
        size: CONVERTER_SIZE,
        pins: ADC_PINS,
        symbol: "adc"
      },
      {
        id: "quantizer",
        label: "Quantizer",
        terminalClass: "twoTerminal",
        size: CONVERTER_SIZE,
        pins: ADC_PINS,
        symbol: "adc-quantizer"
      }
    ]
  }),
  dac: component({
    type: "dac",
    label: "DAC",
    hotLabel: "dac",
    terminalClass: "twoTerminal",
    valuePrefix: "DAC",
    ...CONVERTER_BITS_VALUE,
    ...amplifierSupplyOptions,
    defaultValues: { [CONVERTER_BITS_VALUE_KEY]: DEFAULT_CONVERTER_BITS, ...amplifierSupplyOptions.defaultValues },
    defaultLabelVisible: false,
    editablePinVisibility: true,
    editablePinVisibilityIds: ["in", "vdd", "vss"],
    size: CONVERTER_SIZE,
    pins: DAC_PINS,
    symbol: "dac"
  }),
  integrator: functionBlock(
    "integrator",
    "INT",
    "integrator",
    "INT",
    functionBlockVariants("integrator")
  ),
  differentiator: functionBlock(
    "differentiator",
    "DIF",
    "differentiator",
    "DIF",
    functionBlockVariants("differentiator")
  ),
  delay: functionBlock(
    "delay",
    "DLY",
    "delay",
    "DLY",
    functionBlockVariants("delay")
  ),
  filter: functionBlock(
    "filter",
    "FLT",
    "filter",
    "FLT",
    functionBlockVariants("filter")
  ),
  vcvs: controlledSource("vcvs", "E", "A", GAIN_VALUE),
  vccs: controlledSource("vccs", "G", "gm", TRANSCONDUCTANCE_VALUE),
  cccs: controlledSource("cccs", "F", "beta", GAIN_VALUE),
  ccvs: controlledSource("ccvs", "H", "Rm", TRANSRESISTANCE_VALUE),
  opAmp: threeTerminalAmplifier("opAmp", "OPA", "opamp", "Aop", "opAmp", GAIN_VALUE),
  ota: threeTerminalAmplifier("ota", "OTA", "ota", "Gm", "ota", TRANSCONDUCTANCE_VALUE),
  comparator: component({
    type: "comparator",
    label: "CMP",
    hotLabel: "comparator",
    nameFormat: "indexed",
    terminalClass: "threeTerminal",
    valueKey: "levels",
    valueLabel: "Levels",
    valuePlaceholder: "1",
    ...amplifierSupplyOptions,
    defaultValues: { levels: "1", ...amplifierSupplyOptions.defaultValues },
    size: THREE_TERMINAL_SIZE,
    pins: [...THREE_TERMINAL_AMP_PINS, ...amplifierSupplyPins(-2 * GRID_SIZE)],
    symbol: "comparator"
  }),
  slicer: component({
    type: "slicer",
    label: "SLC",
    hotLabel: "slicer",
    terminalClass: "twoTerminal",
    valuePrefix: "SLC",
    valueKey: "levels",
    valueLabel: "Levels",
    valuePlaceholder: "1",
    defaultValues: { levels: "1" },
    size: SLICER_SIZE,
    pins: SLICER_PINS,
    symbol: "slicer"
  }),
  diffAmp: differentialAmplifier("diffAmp", "DA", "diffamp", "Ad", GAIN_VALUE),
  diffOta: differentialAmplifier("diffOta", "DOTA", "diffota", "Gm", TRANSCONDUCTANCE_VALUE, "differentialOta"),
  diffComparator: component({
    type: "diffComparator",
    label: "DCMP",
    hotLabel: "diffcomparator",
    nameFormat: "indexed",
    terminalClass: "fourTerminal",
    valueKey: "levels",
    valueLabel: "Levels",
    valuePlaceholder: "1",
    ...amplifierSupplyOptions,
    defaultValues: {
      levels: "1",
      differentialOutputsSame: "true",
      ...amplifierSupplyOptions.defaultValues
    },
    size: DIFFERENTIAL_FOUR_PORT_SIZE,
    pins: [...DIFFERENTIAL_FOUR_PORT_PINS, ...amplifierSupplyPins(-4 * GRID_SIZE)],
    symbol: "differentialComparator"
  }),
  inverter: component({
    type: "inverter",
    label: "INV",
    hotLabel: "inverter",
    terminalClass: "fourTerminal",
    nameFormat: "indexed",
    ...optionalLogicSupplyPins(),
    size: INVERTER_SIZE,
    pins: INVERTER_SUPPLY_PINS,
    symbol: "inverter",
    defaultVariantId: "fixed",
    variants: fixedVariableVariants("fourTerminal", INVERTER_SIZE, INVERTER_SUPPLY_PINS, "inverter")
  }),
  digitalBuffer: component({
    type: "digitalBuffer",
    label: "BUF",
    hotLabel: "dbuffer",
    terminalClass: "fourTerminal",
    nameFormat: "indexed",
    ...optionalLogicSupplyPins(),
    size: INVERTER_SIZE,
    pins: INVERTER_SUPPLY_PINS.map(pin => pin.id === "out" ? { ...pin, x: 30 } : pin),
    symbol: "digitalBuffer"
  }),
  and: logicGate("and", "AND"),
  nand: logicGate("nand", "NAND"),
  or: logicGate("or", "OR"),
  nor: logicGate("nor", "NOR"),
  xor: logicGate("xor", "XOR"),
  xnor: logicGate("xnor", "XNOR"),
  dff: component({
    type: "dff",
    label: "DFF",
    hotLabel: "dff",
    terminalClass: "dynamic",
    valuePrefix: "DFF",
    nameFormat: "indexed",
    ...optionalLogicSupplyPins(["q", "qbar"]),
    size: DFF_SIZE,
    pins: dffPins(DEFAULT_DFF_SETTINGS),
    symbol: "dff"
  }),
  analogBuffer: analogBufferFamily(),
  amp: singleInputAmplifier("amp", "AMP", "amp", "A"),
  gm: singleInputAmplifier("gm", "GM", "gm", "Gm"),
  nmos: component({
    type: "nmos",
    label: "NMOS",
    hotLabel: "nmos",
    aliases: ["nch"],
    terminalClass: "threeTerminal",
    valuePrefix: "M",
    size: MOS_SIZE,
    pins: MOS_THREE_PIN_PINS,
    symbol: `nmos-${DEFAULT_MOS_VIEW_VARIANT_ID}`,
    defaultVariantId: DEFAULT_MOS_VIEW_VARIANT_ID,
    variants: mosVariants("nmos")
  }),
  pmos: component({
    type: "pmos",
    label: "PMOS",
    hotLabel: "pmos",
    aliases: ["pch"],
    terminalClass: "threeTerminal",
    valuePrefix: "M",
    size: MOS_SIZE,
    pins: PMOS_THREE_PIN_PINS,
    symbol: `pmos-${DEFAULT_MOS_VIEW_VARIANT_ID}`,
    defaultVariantId: DEFAULT_MOS_VIEW_VARIANT_ID,
    variants: mosVariants("pmos")
  }),
  npn: component({
    type: "npn",
    label: "NPN",
    hotLabel: "npn",
    terminalClass: "threeTerminal",
    valuePrefix: "Q",
    size: MOS_SIZE,
    pins: NPN_PINS,
    symbol: "npn"
  }),
  pnp: component({
    type: "pnp",
    label: "PNP",
    hotLabel: "pnp",
    terminalClass: "threeTerminal",
    valuePrefix: "Q",
    size: MOS_SIZE,
    pins: PNP_PINS,
    symbol: "pnp"
  }),
  switch: component({
    type: "switch",
    label: "SW",
    hotLabel: "switch",
    terminalClass: "threeTerminal",
    valuePrefix: "S",
    editablePinVisibility: true,
    editablePinVisibilityIds: ["ctrl"],
    defaultValues: { "pinVisible:ctrl": "false" },
    size: TWO_TERMINAL_SIZE,
    pins: SWITCH_PINS,
    symbol: "switch-open",
    defaultVariantId: "open",
    variants: [
      { id: "open", label: "Open", terminalClass: "threeTerminal", size: TWO_TERMINAL_SIZE, pins: SWITCH_PINS, symbol: "switch-open" },
      { id: "closed", label: "Closed", terminalClass: "threeTerminal", size: TWO_TERMINAL_SIZE, pins: SWITCH_PINS, symbol: "switch-closed" }
    ]
  }),
  spntSwitch: component({
    type: "spntSwitch",
    label: "SPNT",
    hotLabel: "spnt",
    terminalClass: "dynamic",
    valuePrefix: "S",
    valueKey: SPNT_POSITION_VALUE_KEY,
    valueLabel: "Position (0 = open)",
    valuePlaceholder: "1",
    defaultValues: { [SPNT_POSITION_VALUE_KEY]: "1" },
    size: spntSize(DEFAULT_SPNT_THROW_COUNT),
    pins: spntPins(DEFAULT_SPNT_THROW_COUNT),
    symbol: spntSymbolId(DEFAULT_SPNT_THROW_COUNT),
    defaultVariantId: `${DEFAULT_SPNT_THROW_COUNT}-throw`,
    variants: spntVariants()
  }),
  transmissionGate: component({
    type: "transmissionGate",
    label: "TG",
    hotLabel: "transmission_gate",
    aliases: ["pass_gate"],
    terminalClass: "fourTerminal",
    valuePrefix: "TG",
    nameFormat: "indexed",
    size: TRANSMISSION_GATE_SIZE,
    pins: [
      ...boxedHorizontalPins(TRANSMISSION_GATE_SIZE, {
        inputId: "a", inputLabel: "A", inputRole: "io",
        outputId: "b", outputLabel: "B", outputRole: "io"
      }),
      { id: "enbar", label: "EN̅", role: "ctrlN", ...boxedComponentPinPoint(TRANSMISSION_GATE_SIZE, "top") },
      { id: "en", label: "EN", role: "ctrlP", ...boxedComponentPinPoint(TRANSMISSION_GATE_SIZE, "bottom") }
    ],
    symbol: "transmission-gate"
  }),
  rectangle: component({
    type: "rectangle",
    label: "RECT",
    hotLabel: "rectangle",
    terminalClass: "dynamic",
    valuePrefix: "X",
    defaultValues: rectangleDefaultValues(),
    nameFormat: "literal",
    size: DEFAULT_RECTANGLE_SIZE,
    pins: [],
    symbol: "rectangle"
  }),
  triangle: component({
    type: "triangle",
    label: "TRI",
    hotLabel: "triangle",
    aliases: ["tri", "三角形"],
    terminalClass: "dynamic",
    valuePrefix: "X",
    defaultValues: triangleSettingsValues(DEFAULT_TRIANGLE_SETTINGS),
    nameFormat: "literal",
    size: triangleSize(DEFAULT_TRIANGLE_SETTINGS),
    pins: [],
    bodyPolygon: TRIANGLE_VERTICES.map(vertex => DEFAULT_TRIANGLE_SETTINGS.vertices[vertex]),
    symbol: "triangle"
  }),
  polyline: component({
    type: "polyline",
    label: "POLYLINE",
    hotLabel: "polyline",
    aliases: ["折线"],
    terminalClass: "dynamic",
    valuePrefix: "X",
    nameFormat: "literal",
    size: polylineSize(DEFAULT_POLYLINE_POINTS),
    pins: [],
    bodyPolyline: DEFAULT_POLYLINE_POINTS,
    symbol: "polyline"
  }),
  circle: component({
    type: "circle",
    label: "CIRCLE",
    hotLabel: "circle",
    aliases: ["ellipse", "圆", "圆形", "椭圆"],
    terminalClass: "dynamic",
    valuePrefix: "X",
    nameFormat: "literal",
    size: circleSize({ values: {} }),
    pins: [],
    symbol: "circle"
  }),
  polygon: component({
    type: "polygon",
    label: "POLYGON",
    hotLabel: "polygon",
    aliases: ["多边形"],
    terminalClass: "dynamic",
    valuePrefix: "X",
    nameFormat: "literal",
    size: libraryPathSize(DEFAULT_POLYGON_POINTS),
    pins: [],
    bodyPolygon: DEFAULT_POLYGON_POINTS,
    symbol: "polygon"
  }),
  arc: component({
    type: "arc",
    label: "ARC",
    hotLabel: "arc",
    aliases: ["circular arc", "弧形", "圆弧"],
    terminalClass: "dynamic",
    valuePrefix: "X",
    nameFormat: "literal",
    size: arcSize(DEFAULT_ARC_POINTS),
    pins: [],
    bodyArc: DEFAULT_ARC_POINTS,
    symbol: "arc"
  }),
  sheetPort: component({
    type: "sheetPort", label: "Pin", hotLabel: "pin", terminalClass: "dynamic", nameFormat: "literal",
    size: { width: 160, height: 40 }, pins: [{ id: PORT_TERMINAL, label: "", role: "io", x: 0, y: 0 }],
    symbol: "sheet-port"
  }),
  sheetBlock: component({
    type: "sheetBlock", label: "Sheet", hotLabel: "sheet", terminalClass: "dynamic",
    valuePrefix: "X", size: blockGeometry([]).size, pins: [], symbol: "sheet-block"
  }),
  annotation: component({
    type: "annotation",
    label: "TXT",
    hotLabel: "annotation",
    terminalClass: "annotation",
    ...mainValue("Text", "Annotation text"),
    size: ANNOTATION_SIZE,
    pins: [],
    symbol: "annotation"
  })
};

export const PALETTE_ORDER: ComponentType[] = [
  "gnd",
  "vdd",
  "resistor",
  "capacitor",
  "inductor",
  "diode",
  "impedance",
  "admittance",
  "voltageSource",
  "currentSource",
  "battery",
  "iprobe",
  "diffIProbe",
  "voltageProbe",
  "plus",
  "multiply",
  "adc",
  "dac",
  "integrator",
  "differentiator",
  "delay",
  "filter",
  "slicer",
  "vcvs",
  "vccs",
  "cccs",
  "ccvs",
  "opAmp",
  "ota",
  "comparator",
  "diffAmp",
  "diffOta",
  "diffComparator",
  "inverter",
  "digitalBuffer",
  "and",
  "nand",
  "or",
  "nor",
  "xor",
  "xnor",
  "transmissionGate",
  "dff",
  "analogBuffer",
  "amp",
  "gm",
  "switch",
  "spntSwitch",
  "rectangle",
  "triangle",
  "circle",
  "polygon",
  "polyline",
  "arc",
  "nmos",
  "pmos",
  "npn",
  "pnp"
];

export function getComponentDef(type: ComponentType) {
  return COMPONENT_CATALOG[type];
}

export function getComponentVariants(type: ComponentType) {
  return COMPONENT_CATALOG[type].variants ?? [];
}

/** Effective instance definition: disabled pins are absent from rendering and connectivity. */
export function resolveComponentDef(component: ComponentInstance | ComponentType): ComponentDef {
  if (typeof component !== "string" && shortPinsEnabled(component)) {
    const standard = visibleComponentDefinition(component, resolveComponentConfiguration(component));
    return scaleComponentDefinition(resolveShortPinGeometry(component, standard), componentScale(component));
  }
  return resolveStandardComponentDef(component);
}

export function resolveStandardComponentDef(component: ComponentInstance | ComponentType): ComponentDef {
  const definition = scaleComponentDefinition(resolveComponentConfiguration(component), typeof component === "string" ? 1 : componentScale(component));
  return visibleComponentDefinition(component, definition);
}

function visibleComponentDefinition(component: ComponentInstance | ComponentType, definition: ComponentDef) {
  if (!definition.editablePinVisibility) return definition;
  const values = typeof component === "string" ? definition.defaultValues : component.values;
  return {
    ...definition,
    pins: definition.pins.filter((pin) => {
      if (definition.editablePinVisibilityIds && !definition.editablePinVisibilityIds.includes(pin.id)) return true;
      const key = `pinVisible:${pin.id}`;
      return (values?.[key] ?? definition.defaultValues?.[key]) !== "false";
    })
  };
}

/** Full pin choices for configuration and validation, including pins currently disabled. */
export function resolveComponentPinOptions(component: ComponentInstance | ComponentType) {
  if (typeof component !== "string" && shortPinsEnabled(component)) {
    return scaleComponentDefinition(resolveShortPinGeometry(component, resolveComponentConfiguration(component)), componentScale(component)).pins;
  }
  return scaleComponentDefinition(resolveComponentConfiguration(component), typeof component === "string" ? 1 : componentScale(component)).pins;
}

function resolveComponentConfiguration(component: ComponentInstance | ComponentType): ComponentDef {
  const base = typeof component === "string" ? COMPONENT_CATALOG[component] : COMPONENT_CATALOG[component.type];
  if (typeof component !== "string" && component.type === "sheetBlock") {
    const { size, pins } = blockGeometry(blockPorts(component));
    return { ...base, size, pins, label: component.values["sheet:name"] || base.label };
  }
  if (typeof component !== "string" && component.type === "sheetPort") {
    const port = readSheetPort(component);
    return { ...base, pins: [{ id: PORT_TERMINAL, label: port.name, role: roleForPort(port.type), x: 0, y: 0 }] };
  }
  if (base.type === "circle" && typeof component !== "string") {
    return { ...base, size: circleSize(component) };
  }
  if (base.type === "polygon" && typeof component !== "string") {
    const points = polygonPoints(component);
    return { ...base, size: libraryPathSize(points), bodyPolygon: points };
  }
  if (base.type === "arc" && typeof component !== "string") {
    const points = arcPoints(component);
    return { ...base, size: arcSize(points), bodyArc: points };
  }
  if (base.type === "polyline" && typeof component !== "string") {
    const points = polylinePoints(component);
    return { ...base, size: polylineSize(points), bodyPolyline: points };
  }
  if (base.type === "triangle" && typeof component !== "string") {
    const settings = triangleSettings(component);
    return { ...base, size: triangleSize(settings), pins: [], bodyPolygon: TRIANGLE_VERTICES.map(vertex => settings.vertices[vertex]) };
  }
  if (base.type === "inductor" && typeof component !== "string") {
    const tap = inductorTap(component);
    if (isPlanarInductor(component)) {
      return {
        ...base,
        terminalClass: tap === "none" ? "twoTerminal" : "threeTerminal",
        size: { ...PLANAR_INDUCTOR_SIZE },
        pins: planarInductorPins(tap),
        symbol: "inductor-planar",
        variantId: "planar",
        variantLabel: "layout"
      };
    }
    const symbol = inductorSymbolStyle(component) === "plan" ? "inductor-plan" : base.symbol;
    if (tap !== "none") {
      return {
        ...base,
        terminalClass: "threeTerminal",
        size: { ...TAPPED_INDUCTOR_SIZE },
        pins: tappedInductorPins(),
        symbol
      };
    }
    return { ...base, symbol, variantId: "coil", variantLabel: "schematic" };
  }
  if (base.type === "dff") {
    const settings = typeof component === "string"
      ? DEFAULT_DFF_SETTINGS
      : dffSettings(component);
    return {
      ...base,
      size: { ...DFF_SIZE },
      pins: dffPins(settings),
      symbol: "dff"
    };
  }
  if (base.type === "rectangle") {
    const settings = typeof component === "string"
      ? DEFAULT_RECTANGLE_SETTINGS
      : rectangleSettings(component);
    return {
      ...base,
      size: rectangleSize(settings),
      pins: []
    };
  }
  const requestedVariantId = typeof component === "string"
    ? base.defaultVariantId
    : component.variantId ?? base.defaultVariantId;
  const variantId = requestedVariantId;
  const variant = variantId ? base.variants?.find((candidate) => candidate.id === variantId) : undefined;
  const resolved = variant ? {
    ...base,
    terminalClass: variant.terminalClass,
    size: { ...variant.size },
    pins: clonePins(variant.pins),
    symbol: variant.symbol,
    valueLabel: variant.valueLabel ?? base.valueLabel,
    valuePlaceholder: variant.valuePlaceholder ?? base.valuePlaceholder,
    variantId: variant.id,
    variantLabel: variant.label,
    centeredRefLabel: base.type === "voltageProbe" ? variant.id === "polarity" : base.centeredRefLabel
  } : base;
  const resolvedWithClock = typeof component !== "string"
    && componentClockForInstance(component) !== "none"
    ? resolveClockedDefinition(resolved)
    : resolved;
  const resolvedWithCircle = isTransistorComponentType(base.type) && typeof component !== "string"
    ? {
        ...resolvedWithClock,
        symbol: symbolWithTransistorCircle(
          resolvedWithClock.symbol + (mosThickGate(component) ? MOS_THICK_GATE_SYMBOL_SUFFIX : ""),
          transistorCircleVisible(component)
        )
      }
    : resolvedWithClock;
  const resolvedWithOutputOrder = supportsDifferentialOutputOrder(base.type) && typeof component !== "string"
    ? {
        ...resolvedWithCircle,
        pins: resolveDifferentialOutputPins(
          resolvedWithCircle.pins,
          differentialOutputsSame(component)
        )
      }
    : resolvedWithCircle;
  const resolvedWithConverter = typeof component !== "string"
    && (base.type === "adc" || base.type === "dac")
    ? {
        ...resolvedWithOutputOrder,
        pins: resolvedWithOutputOrder.pins.map((pin) => {
          const busPinId = base.type === "adc" ? "out" : "in";
          if (pin.id !== busPinId) return pin;
          const bits = converterBitCount(component);
          return {
            ...pin,
            label: converterBusName(converterBitsValue(component)),
            ...(bits === null ? {} : { busWidth: bits })
          };
        })
      }
    : resolvedWithOutputOrder;
  if (typeof component !== "string") {
    if (base.type === "switch" && switchControlPosition(component) === "bottom") {
      return { ...resolved, pins: resolved.pins.map(pin => pin.id === "ctrl" ? { ...pin, y: -pin.y } : pin) };
    }
    if (base.type === "spntSwitch") {
      return { ...resolvedWithOutputOrder, symbol: spntSymbolId(spntThrowCount(component), spntPosition(component)) };
    }
    if (base.type === "voltageSource" && variantId === "ramp") {
      return { ...resolvedWithOutputOrder, symbol: `voltageSource-ramp-${voltageSourceFieldValue(component, "vsource:ramp:direction")}` };
    }
  }
  if (!isFunctionBlockType(base.type)) return resolvedWithConverter;
  const model = resolveFunctionBlockModel({
    type: base.type,
    variantId: variantId ?? base.defaultVariantId,
    values: typeof component === "string" ? { ...(base.defaultValues ?? {}) } : component.values
  });
  if (!model) return resolved;
  return {
    ...resolvedWithOutputOrder,
    ...(base.type === "delay" ? {
      defaultValues: { ...resolvedWithOutputOrder.defaultValues, [DELAY_VALUE_KEY]: defaultDelayValue(model.timeDomain) },
      valuePlaceholder: defaultDelayValue(model.timeDomain)
    } : {}),
    terminalClass: model.clock === "none" ? "twoTerminal" : "threeTerminal",
    size: { ...model.size },
    pins: model.pins.map((pin) => ({ ...pin })),
    symbol: "function-block",
    variantId: model.variantId,
    variantLabel: base.variants?.find((candidate) => candidate.id === model.variantId)?.label
  };
}

function resolveClockedDefinition(definition: ComponentDef): ComponentDef {
  if (definition.type === "adc") {
    return {
      ...definition,
      terminalClass: "threeTerminal",
      pins: clonePins(ADC_CLOCKED_PINS)
    };
  }
  if (definition.type === "dac") {
    return {
      ...definition,
      terminalClass: "threeTerminal",
      pins: clonePins(DAC_CLOCKED_PINS)
    };
  }
  if (definition.type === "comparator") {
    return {
      ...definition,
      terminalClass: "fourTerminal",
      pins: [...CLOCKED_THREE_TERMINAL_AMP_PINS, ...amplifierSupplyPins(-2 * GRID_SIZE)]
    };
  }
  if (definition.type === "diffComparator") {
    return {
      ...definition,
      terminalClass: "fiveTerminal",
      pins: [...CLOCKED_DIFFERENTIAL_FIVE_PORT_PINS, ...amplifierSupplyPins(-4 * GRID_SIZE)]
    };
  }
  if (definition.type === "slicer") {
    return {
      ...definition,
      terminalClass: "threeTerminal",
      pins: clonePins(SLICER_CLOCKED_PINS)
    };
  }
  return definition;
}

export function isValidComponentVariant(type: ComponentType, variantId: ComponentVariantId | undefined) {
  if (!variantId) return true;
  return getComponentVariants(type).some((variant) => variant.id === variantId);
}
