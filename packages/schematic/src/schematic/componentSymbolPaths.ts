import { isBehavioralAmplifier } from "./amplifierModel";
import { amplifierSupplyLeadSymbol } from "./symbols/amplifierSymbols";
import { componentGainPolarity, componentPinMode, componentPinSymbolVisible, componentValueVisible } from "./componentPropertyModel";
import {
  analogBufferNonlinearAccentSymbol,
  inverterSupplyLeadSymbol
} from "./symbols/bufferSymbols";
import {
  adcQuantizerSymbol,
  adcSymbol,
  converterClockBubbleSymbol,
  dacSymbol
} from "./symbols/converterSymbols";
import {
  converterBitsValue,
  quantizerLevelCount
} from "./converterModel";
import {
  comparatorAccentSymbol,
  comparatorClockBubbleSymbol,
  comparatorSupplyLeadSymbol,
  differentialAmpLeadSymbol,
  differentialComparatorAccentSymbol,
  differentialComparatorClockBubbleSymbol,
  differentialOtaLeadSymbol,
  normalizeComparatorLevels,
  slicerAccentSymbol,
  slicerClockBubbleSymbol
} from "./symbols/amplifierSymbols";
import {
  symbolAccentPath,
  symbolMarkerPath,
  symbolPath,
} from "./symbols/symbolRegistry";
import { isLogicGateType } from "./logicGateModel";
import { logicGateSupplyLeadSymbol } from "./symbols/logicGateSymbols";
import { SYMBOL_STROKE_WIDTH } from "./symbols/symbolPrimitives";
import { operatorSymbol, plusPinRoleSymbols } from "./symbols/operatorSymbols";
import { switchSymbol } from "./symbols/switchSymbols";
import { voltageSourceShellSymbol, voltageSourceWaveformFromSymbol } from "./symbols/sourceSymbols";
import { arcArtwork } from "./symbols/arcSymbols";
import { polylineArtwork } from "./symbols/polylineSymbols";
import { closedPolygonPath } from "./symbols/closedShapeSymbols";
import { rectangleFrameSymbol } from "./symbols/rectangleSymbols";
import { isLibraryShapeType, libraryShapeStyle } from "./libraryShapeStyleModel";
import { resolveFunctionBlockModel } from "./functionBlockModel";
import type { ComponentDef, ComponentInstance, GainPolarity } from "./types";
import { differentialOutputsSame } from "./differentialOutputModel";
import { dffSettings } from "./dffModel";
import { componentClockForInstance, type ComponentClock } from "./clockModel";
import {
  dffAccentSymbol,
  dffBodySymbol,
} from "./symbols/dffSymbols";
import {
  inductorCenterTapSymbol,
  inductorDotMarkerSymbol
} from "./symbols/passiveSymbols";
import {
  inductorDotTerminal,
  isPlanarInductor,
  inductorTap,
  inductorSymbolStyle,
  inductorLayout
} from "./inductorModel";
import { planarInductorBody, planarInductorLeads, planarInductorTap, planarInductorDot } from "./symbols/planarInductorSymbols";

export function componentSymbolPaths(instance: ComponentInstance, def: ComponentDef) {
  const functionBlockModel = resolveFunctionBlockModel(instance);
  const clock = componentClockForInstance(instance);
  const visiblePinIds = new Set(def.pins.map((pin) => pin.id));
  const dffModel = def.type === "dff" ? dffSettings(instance) : null;
  const sourceWaveform = def.type === "voltageSource" ? voltageSourceWaveformFromSymbol(def.symbol) : null;
  const isConverter = def.type === "adc" || def.type === "dac";
  const converterBits = isConverter ? converterBitsValue(instance) : "";
  const visibleConverterBits = isConverter
    && (def.symbol === "adc-quantizer" || componentValueVisible(instance, def))
    ? converterBits
    : "";
  const freeLibraryShape = isLibraryShapeType(def.type);
  const shapeStyle = libraryShapeStyle(instance);
  const openShape = def.bodyPolyline
    ? polylineArtwork(def.size.width, def.size.height, def.bodyPolyline, shapeStyle)
    : def.bodyArc ? arcArtwork(def.size.width, def.size.height, def.bodyArc, shapeStyle) : null;
  const path = openShape
    ? openShape.path
    : def.bodyPolygon
    ? closedPolygonPath(def.size.width, def.size.height, def.bodyPolygon)
    : def.type === "rectangle"
      ? rectangleFrameSymbol(def.size.width, def.size.height, 0, shapeStyle.cornerRadius)
    : isPlanarInductor(instance)
    ? [planarInductorLeads(def.size.width, def.size.height), planarInductorTap(def.size.width, def.size.height, inductorTap(instance), inductorLayout(instance))].filter(Boolean).join(" ")
    : functionBlockModel
    ? functionBlockModel.framePath
    : sourceWaveform
    ? voltageSourceShellSymbol(def.size.width, def.size.height)
    : dffModel
    ? dffBodySymbol(def.size.width, def.size.height, dffModel, visiblePinIds)
    : def.symbol === "plus" || def.symbol === "multiply"
    ? operatorSymbol(def.size.width, def.size.height, SYMBOL_STROKE_WIDTH, visiblePinIds)
    : def.symbol === "adc"
      ? adcSymbol(
          def.size.width,
          def.size.height,
          SYMBOL_STROKE_WIDTH,
          visiblePinIds,
          clock
        )
      : def.symbol === "adc-quantizer"
        ? adcQuantizerSymbol(
            def.size.width,
            def.size.height,
            SYMBOL_STROKE_WIDTH,
            visiblePinIds,
            quantizerLevelCount(converterBits),
            !!visibleConverterBits,
            clock
          )
        : def.symbol === "dac"
          ? dacSymbol(
              def.size.width,
              def.size.height,
              SYMBOL_STROKE_WIDTH,
              visiblePinIds,
              clock
            )
    : def.symbol === "switch-open" || def.symbol === "switch-closed"
      ? switchSymbol(
          def.size.width,
          def.size.height,
          SYMBOL_STROKE_WIDTH,
          def.symbol === "switch-closed",
          def.pins.find(pin => pin.id === "ctrl")?.y
        )
      : symbolPath(def.symbol, def.size.width, def.size.height);
  const pinMarksPath = freeLibraryShape ? "" : isBehavioralAmplifier(def.type)
    ? amplifierSupplyLeadSymbol(def.type, def)
    : def.type === "comparator" || def.type === "diffComparator"
    ? comparatorSupplyLeadSymbol(def.type, def)
    : def.type === "inverter" || def.type === "digitalBuffer"
    ? inverterSupplyLeadSymbol(def.size.width, def.size.height, def.pins)
    : isLogicGateType(def.type)
    ? logicGateSupplyLeadSymbol(def.symbol, def.size.width, def.size.height, def.pins)
    : def.symbol === "plus"
    ? plusPinRoleSymbols(
        def.size.width,
        def.size.height,
        new Map(def.pins.map((pin) => [pin.id, {
          mode: componentPinMode(instance, pin.id, def),
          symbolVisible: componentPinSymbolVisible(instance, pin.id, def),
          visible: visiblePinIds.has(pin.id)
        }]))
      )
    : functionBlockModel
      ? functionBlockModel.leadPath
      : "";
  const levels = normalizeComparatorLevels(instance.values.levels ?? def.defaultValues?.levels);
  const gainPolarity = componentGainPolarity(instance);
  const tap = def.type === "inductor" ? inductorTap(instance) : "none";
  const accentPath = isPlanarInductor(instance)
    ? planarInductorBody(def.size.width, def.size.height, inductorLayout(instance))
    : dffModel
    ? dffAccentSymbol(def.size.width, def.size.height, dffModel, visiblePinIds)
    : tap !== "none" && !isPlanarInductor(instance)
      ? inductorCenterTapSymbol(def.size.width, def.size.height, inductorSymbolStyle(instance))
    : accentPathForInstance(
        def,
        levels,
        differentialOutputsSame(instance),
        gainPolarity,
        clock
      ) ?? symbolAccentPath(def.symbol, def.size.width, def.size.height);
  const dotTerminal = def.type === "inductor" ? inductorDotTerminal(instance) : "none";
  const markerPath = openShape
    ? openShape.markers
    : isPlanarInductor(instance)
    ? planarInductorDot(def.size.width, def.size.height, dotTerminal)
    : dotTerminal !== "none"
    ? inductorDotMarkerSymbol(def.size.width, def.size.height, dotTerminal)
    : symbolMarkerPath(def.symbol, def.size.width, def.size.height);
  const clockBubblePath = dffModel
    ? ""
    : functionBlockModel
      ? functionBlockModel.clockBubblePath
      : clockBubblePathForInstance(def, clock);
  return { path, pinMarksPath, accentPath, markerPath, clockBubblePath, sourceWaveform, dffModel,
    functionBlockModel, visiblePinIds, freeLibraryShape, shapeStyle, isConverter, visibleConverterBits, gainPolarity };
}

function clockBubblePathForInstance(def: ComponentDef, clock: ComponentClock) {
  if (def.type === "adc" || def.type === "dac") {
    return converterClockBubbleSymbol(def.size.width, def.size.height, clock, def.type);
  }
  if (def.type === "comparator") {
    return comparatorClockBubbleSymbol(def.size.width, def.size.height, clock);
  }
  if (def.type === "diffComparator") {
    return differentialComparatorClockBubbleSymbol(def.size.width, def.size.height, clock);
  }
  if (def.type === "slicer") {
    return slicerClockBubbleSymbol(def.size.width, def.size.height, clock);
  }
  return "";
}

function accentPathForInstance(
  def: ComponentDef,
  levels: number,
  outputsSame: boolean,
  gainPolarity: GainPolarity,
  clock: ComponentClock
) {
  if (def.symbol === "analogBuffer-nonlinear") {
    return analogBufferNonlinearAccentSymbol(def.size.width, def.size.height, SYMBOL_STROKE_WIDTH, gainPolarity);
  }
  if (def.type === "comparator") {
    return comparatorAccentSymbol(
      def.size.width,
      def.size.height,
      levels,
      clock,
      SYMBOL_STROKE_WIDTH
    );
  }
  if (def.type === "diffComparator") {
    return differentialComparatorAccentSymbol(
      def.size.width,
      def.size.height,
      levels,
      outputsSame,
      clock
    );
  }
  if (def.type === "slicer") {
    return slicerAccentSymbol(def.size.width, def.size.height, levels, clock);
  }
  if (def.symbol === "differentialAmp") {
    return differentialAmpLeadSymbol(def.size.width, def.size.height, outputsSame);
  }
  if (def.symbol === "differentialOta") {
    return differentialOtaLeadSymbol(def.size.width, def.size.height, outputsSame);
  }
  return null;
}
