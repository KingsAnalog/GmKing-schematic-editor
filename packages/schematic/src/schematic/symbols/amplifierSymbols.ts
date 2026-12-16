import { isCurrentAmplifier, isDifferentialAmplifier, type BehavioralAmplifier } from "../amplifierModel";
import type { ComponentDef } from "../types";
import { AMPLIFIER_PIN_ROW, COMPARATOR_CLOCK_PIN_Y, DIFFERENTIAL_AMPLIFIER_PINS, SINGLE_ENDED_AMPLIFIER_PINS } from "../amplifierPinGeometry";
import { line, path, polarityMark, SYMBOL_STROKE_WIDTH } from "./symbolPrimitives";
import { quantizerThresholdBarsSymbol } from "./quantizerSymbols";
import { boxedFrameSymbol, boxedLeadSymbol } from "./boxedSymbols";
import { boxedComponentBodyBounds } from "../boxedComponentModel";
import { GRID_SIZE } from "../types";
import type { ComponentClock } from "../clockModel";
import {
  CLOCK_BUBBLE_RADIUS,
  clockInputBubbleSymbol,
  clockInputLeadSymbol
} from "./clockSymbols";

const BODY_HALF_HEIGHT = 20;
const TRIANGLE_WIDTH = 40;
const TRAPEZOID_WIDTH = 25;
const TRAPEZOID_OUTPUT_HALF_HEIGHT = 10;

export function amplifierReferenceBox(symbol: string, width: number, height: number, scale: number) {
  const scaleUnit = SYMBOL_STROKE_WIDTH * scale;
  switch (symbol) {
    case "opAmp":
      return { x: width / 2 - 6 * scaleUnit, y: height / 2, width: 24 * scaleUnit, height: 14 * scaleUnit };
    case "differentialAmp":
      return { x: width / 2 - 14 * scaleUnit - GRID_SIZE / 2 * scale, y: height / 2, width: 24 * scaleUnit, height: 14 * scaleUnit };
    case "ota":
      return { x: width / 2 - 7 * scaleUnit, y: height / 2, width: 20 * scaleUnit, height: 16 * scaleUnit };
    case "differentialOta":
      return { x: width / 2 - 18 * scaleUnit, y: height / 2, width: 19 * scaleUnit, height: 13 * scaleUnit };
    case "singleInputGm":
      return { x: width / 2, y: height / 2, width: 21 * scaleUnit, height: 17 * scaleUnit };
  }
}

export function singleInputAmplifierLeadSymbol(width: number, height: number, lineWidth = SYMBOL_STROKE_WIDTH) {
  const geometry = singleInputAmplifierGeometry(width, height, lineWidth);
  return path([
    line(geometry.inputX, geometry.cy, geometry.leftX, geometry.cy),
    line(geometry.rightX, geometry.cy, geometry.outputX, geometry.cy)
  ]);
}

export function singleInputAmplifierBodySymbol(width: number, height: number, lineWidth = SYMBOL_STROKE_WIDTH) {
  const geometry = singleInputAmplifierGeometry(width, height, lineWidth);
  return trapezoidPath(
    geometry.leftX,
    geometry.topY,
    geometry.rightX,
    geometry.rightTopY,
    geometry.rightBottomY,
    geometry.bottomY
  );
}

function singleInputAmplifierGeometry(width: number, height: number, lineWidth: number) {
  const cx = width / 2;
  const cy = height / 2;
  const halfBodyWidth = TRAPEZOID_WIDTH / 2 * lineWidth;
  const halfBodyHeight = BODY_HALF_HEIGHT * lineWidth;
  const halfOutputEdgeHeight = TRAPEZOID_OUTPUT_HALF_HEIGHT * lineWidth;
  return {
    cy,
    inputX: cx - 40,
    outputX: cx + 40,
    leftX: cx - halfBodyWidth,
    rightX: cx + halfBodyWidth,
    topY: cy - halfBodyHeight,
    bottomY: cy + halfBodyHeight,
    rightTopY: cy - halfOutputEdgeHeight,
    rightBottomY: cy + halfOutputEdgeHeight
  };
}

export function opAmpBodySymbol(width: number, height: number, lineWidth = SYMBOL_STROKE_WIDTH) {
  const geometry = singleEndedAmpGeometry(width, height, lineWidth);
  return `M ${geometry.leftX} ${geometry.topY} L ${geometry.apexX} ${geometry.cy} L ${geometry.leftX} ${geometry.bottomY} Z`;
}

export function comparatorBodySymbol(width: number, height: number, lineWidth = SYMBOL_STROKE_WIDTH) {
  return opAmpBodySymbol(width, height, lineWidth);
}

export function slicerBodySymbol(width: number, height: number) {
  return boxedFrameSymbol(width, height);
}

export function slicerAccentSymbol(
  width: number,
  height: number,
  levels = 1,
  clock: ComponentClock = "none",
  lineWidth = SYMBOL_STROKE_WIDTH
) {
  const horizontalPins = [
    { pin: { x: -width / 2, y: 0 }, side: "left" as const },
    { pin: { x: width / 2, y: 0 }, side: "right" as const }
  ];
  const body = boxedComponentBodyBounds(width, height);
  return path([
    boxedLeadSymbol(width, height, horizontalPins),
    clockInputLeadSymbol(width / 2, body.bottom, width / 2, height, clock),
    comparatorStaircaseSymbol(width, height, levels, lineWidth, 2 * lineWidth, false)
  ]);
}

export function slicerClockBubbleSymbol(
  width: number,
  height: number,
  clock: ComponentClock
) {
  const body = boxedComponentBodyBounds(width, height);
  return clockInputBubbleSymbol(width / 2, body.bottom, width / 2, height, clock);
}

export function otaBodySymbol(width: number, height: number, lineWidth = SYMBOL_STROKE_WIDTH) {
  const geometry = singleEndedAmpGeometry(width, height, lineWidth);
  const rightX = geometry.leftX + TRAPEZOID_WIDTH * lineWidth;
  const edgeHalfHeight = TRAPEZOID_OUTPUT_HALF_HEIGHT * lineWidth;
  return trapezoidPath(geometry.leftX, geometry.topY, rightX, geometry.cy - edgeHalfHeight, geometry.cy + edgeHalfHeight, geometry.bottomY);
}

export function singleEndedAmpLeadSymbol(width: number, height: number, lineWidth = SYMBOL_STROKE_WIDTH) {
  const geometry = singleEndedAmpGeometry(width, height, lineWidth);
  return singleEndedLeadPath(geometry, geometry.apexX, SINGLE_ENDED_AMPLIFIER_PINS.triangleOutputX, lineWidth);
}

export function otaLeadSymbol(width: number, height: number, lineWidth = SYMBOL_STROKE_WIDTH) {
  const geometry = singleEndedAmpGeometry(width, height, lineWidth);
  const bodyRightX = geometry.leftX + TRAPEZOID_WIDTH * lineWidth;
  return singleEndedLeadPath(geometry, bodyRightX, SINGLE_ENDED_AMPLIFIER_PINS.trapezoidOutputX, lineWidth);
}

function singleEndedLeadPath(geometry: ReturnType<typeof singleEndedAmpGeometry>, bodyRightX: number, outputOffset: number, lineWidth: number) {
  const outputX = geometry.cx + outputOffset * lineWidth / SYMBOL_STROKE_WIDTH;
  const inputSignX = geometry.leftX + 6 * lineWidth;
  const inputSignHalf = 2.5 * lineWidth;
  return path([
    line(geometry.inputX, geometry.cy - geometry.gridStep, geometry.leftX, geometry.cy - geometry.gridStep),
    line(geometry.inputX, geometry.cy + geometry.gridStep, geometry.leftX, geometry.cy + geometry.gridStep),
    line(bodyRightX, geometry.cy, outputX, geometry.cy),
    polarityMark("plus", inputSignX, geometry.cy - geometry.gridStep, inputSignHalf),
    polarityMark("minus", inputSignX, geometry.cy + geometry.gridStep, inputSignHalf)
  ]);
}

export function comparatorAccentSymbol(
  width: number,
  height: number,
  levels = 1,
  clock: ComponentClock = "none",
  lineWidth = SYMBOL_STROKE_WIDTH
) {
  const geometry = singleEndedAmpGeometry(width, height, lineWidth);
  return path([
    singleEndedAmpLeadSymbol(width, height, lineWidth),
    comparatorStaircaseSymbol(width, height, levels, lineWidth, -GRID_SIZE / 2),
    clockInputLeadSymbol(
      geometry.cx,
      singleEndedTriangleBottomEdgeY(geometry, geometry.cx),
      geometry.cx,
      geometry.cy + COMPARATOR_CLOCK_PIN_Y * lineWidth / SYMBOL_STROKE_WIDTH,
      clock
    )
  ]);
}

export function comparatorClockBubbleSymbol(
  width: number,
  height: number,
  clock: ComponentClock,
  lineWidth = SYMBOL_STROKE_WIDTH
) {
  const geometry = singleEndedAmpGeometry(width, height, lineWidth);
  return clockInputBubbleSymbol(
    geometry.cx,
    singleEndedTriangleBottomEdgeY(geometry, geometry.cx),
    geometry.cx,
    geometry.cy + COMPARATOR_CLOCK_PIN_Y * lineWidth / SYMBOL_STROKE_WIDTH,
    clock
  );
}

function singleEndedAmpGeometry(width: number, height: number, lineWidth = SYMBOL_STROKE_WIDTH) {
  const cx = width / 2;
  const cy = height / 2;
  const gridStep = 10 * lineWidth;
  const leftX = cx - 2 * gridStep;
  const apexX = leftX + TRIANGLE_WIDTH * lineWidth;
  const topY = cy - BODY_HALF_HEIGHT * lineWidth;
  const bottomY = cy + BODY_HALF_HEIGHT * lineWidth;
  const inputX = cx + SINGLE_ENDED_AMPLIFIER_PINS.inputX * lineWidth / SYMBOL_STROKE_WIDTH;
  return { cx, cy, gridStep, leftX, apexX, topY, bottomY, inputX };
}

function singleEndedTriangleBottomEdgeY(geometry: ReturnType<typeof singleEndedAmpGeometry>, x: number) {
  const t = (x - geometry.leftX) / (geometry.apexX - geometry.leftX);
  return geometry.bottomY + t * (geometry.cy - geometry.bottomY);
}

export function differentialAmpLeadSymbol(width: number, height: number, outputsSame = true) {
  return differentialAmpLeadPath(differentialAmpGeometry(width, height), outputsSame);
}

export function differentialOtaLeadSymbol(width: number, height: number, outputsSame = true) {
  return differentialAmpLeadPath(differentialOtaGeometry(width, height), outputsSame);
}

function differentialAmpLeadPath(geometry: ReturnType<typeof differentialAmpGeometry>, outputsSame: boolean) {
  const { cy, inputX, bodyLeftX, outputX, outputBodyX, outputSignX } = geometry;
  const inputSignX = bodyLeftX + 12;
  const sidePath = (sign: number) => {
    const y = cy + sign * AMPLIFIER_PIN_ROW;
    return path([line(inputX, y, bodyLeftX, y), line(outputBodyX, y, outputX, y)]);
  };
  return path([
    sidePath(-1), sidePath(1),
    polarityMark("plus", inputSignX, cy - AMPLIFIER_PIN_ROW, 4),
    polarityMark("minus", inputSignX, cy + AMPLIFIER_PIN_ROW, 4),
    polarityMark(outputsSame ? "plus" : "minus", outputSignX, cy - 14, 4),
    polarityMark(outputsSame ? "minus" : "plus", outputSignX, cy + 14, 4)
  ]);
}

export function differentialAmpBodySymbol(width: number, height: number) {
  const geometry = differentialAmpGeometry(width, height);
  return `M ${geometry.bodyLeftX} ${geometry.bodyTopY} L ${geometry.bodyApexX} ${geometry.cy} L ${geometry.bodyLeftX} ${geometry.bodyBottomY} Z`;
}

export function differentialComparatorBodySymbol(width: number, height: number) {
  return differentialAmpBodySymbol(width, height);
}

export function differentialOtaBodySymbol(width: number, height: number) {
  const geometry = differentialOtaGeometry(width, height);
  return trapezoidPath(geometry.bodyLeftX, geometry.bodyTopY, geometry.bodyRightX, geometry.cy - TRAPEZOID_OUTPUT_HALF_HEIGHT * SYMBOL_STROKE_WIDTH, geometry.cy + TRAPEZOID_OUTPUT_HALF_HEIGHT * SYMBOL_STROKE_WIDTH, geometry.bodyBottomY);
}

export function differentialComparatorAccentSymbol(
  width: number,
  height: number,
  levels = 1,
  outputsSame = true,
  clock: ComponentClock = "none"
) {
  const geometry = differentialAmpGeometry(width, height);
  const bendY = differentialClockBendY(geometry, clock);
  return path([
    differentialAmpLeadSymbol(width, height, outputsSame),
    comparatorStaircaseSymbol(width, height, levels, SYMBOL_STROKE_WIDTH, -29 - GRID_SIZE / 2),
    clock === "none" ? "" : path([
      clockInputLeadSymbol(geometry.clockX, geometry.clockY, geometry.clockX, bendY, clock),
      `L ${geometry.cx} ${bendY} L ${geometry.cx} ${geometry.cy + COMPARATOR_CLOCK_PIN_Y}`
    ])
  ]);
}

export function differentialComparatorClockBubbleSymbol(
  width: number,
  height: number,
  clock: ComponentClock
) {
  const geometry = differentialAmpGeometry(width, height);
  return clockInputBubbleSymbol(
    geometry.clockX,
    geometry.clockY,
    geometry.clockX,
    differentialClockBendY(geometry, clock),
    clock
  );
}

function differentialClockBendY(geometry: ReturnType<typeof differentialAmpGeometry>, clock: ComponentClock) {
  // Route to the left of the lower output lead before returning to the centered clock pin.
  return clock === "falling" ? geometry.clockY + 2 * CLOCK_BUBBLE_RADIUS + 2 : geometry.cy + 3 * GRID_SIZE;
}

function differentialAmpGeometry(width: number, height: number) {
  const cx = width / 2;
  const cy = height / 2;
  const bodyLeftX = cx - 60;
  const bodyHalfHeight = BODY_HALF_HEIGHT * SYMBOL_STROKE_WIDTH;
  const bodyWidth = TRIANGLE_WIDTH * SYMBOL_STROKE_WIDTH;
  const bodyApexX = bodyLeftX + bodyWidth;
  const clockX = cx - 30;
  return {
    cx, cy, bodyLeftX, bodyApexX, clockX,
    bodyTopY: cy - bodyHalfHeight,
    bodyBottomY: cy + bodyHalfHeight,
    inputX: cx + DIFFERENTIAL_AMPLIFIER_PINS.inputX,
    outputX: cx + DIFFERENTIAL_AMPLIFIER_PINS.triangleOutputX,
    outputBodyX: bodyApexX - AMPLIFIER_PIN_ROW * bodyWidth / bodyHalfHeight,
    outputSignX: bodyLeftX + 39,
    clockY: cy + bodyHalfHeight * (bodyApexX - clockX) / bodyWidth
  };
}

function differentialOtaGeometry(width: number, height: number) {
  const geometry = differentialAmpGeometry(width, height);
  const bodyRightX = geometry.bodyLeftX + TRAPEZOID_WIDTH * SYMBOL_STROKE_WIDTH;
  return {
    ...geometry,
    bodyRightX,
    outputX: geometry.cx + DIFFERENTIAL_AMPLIFIER_PINS.trapezoidOutputX,
    outputBodyX: bodyRightX,
    outputSignX: bodyRightX - 10
  };
}

function trapezoidPath(leftX: number, topY: number, rightX: number, rightTopY: number, rightBottomY: number, bottomY: number) {
  return `M ${leftX} ${topY} L ${rightX} ${rightTopY} L ${rightX} ${rightBottomY} L ${leftX} ${bottomY} Z`;
}

export function normalizeComparatorLevels(value: string | undefined, fallback = 1) {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(0, Math.min(12, parsed));
}

export function comparatorStaircaseSymbol(
  width: number,
  height: number,
  levels = 1,
  lineWidth = SYMBOL_STROKE_WIDTH,
  offsetX = 0,
  joinedEnds = true
) {
  return quantizerThresholdBarsSymbol(
    width,
    height,
    normalizeComparatorLevels(String(levels)),
    lineWidth,
    offsetX,
    joinedEnds
  );
}

export function amplifierSupplyLeadSymbol(type: BehavioralAmplifier, def: ComponentDef) {
  const { width, height } = def.size;
  const halfHeight = BODY_HALF_HEIGHT * SYMBOL_STROKE_WIDTH;
  const rise = isCurrentAmplifier(type)
    ? TRAPEZOID_OUTPUT_HALF_HEIGHT * SYMBOL_STROKE_WIDTH
    : halfHeight;
  const bodyWidth = (isCurrentAmplifier(type) ? TRAPEZOID_WIDTH : TRIANGLE_WIDTH) * SYMBOL_STROKE_WIDTH;
  const bodyLeft = isDifferentialAmplifier(type) ? -60 : -40;
  return path(def.pins.filter(pin => pin.id === "vdd" || pin.id === "vss").map(pin => {
    const offset = halfHeight - (pin.x - bodyLeft) * rise / bodyWidth;
    return line(width / 2 + pin.x, height / 2 + pin.y, width / 2 + pin.x, height / 2 + Math.sign(pin.y) * offset);
  }));
}

export function comparatorSupplyLeadSymbol(type: "comparator" | "diffComparator", def: ComponentDef) {
  return amplifierSupplyLeadSymbol(type === "diffComparator" ? "diffAmp" : "opAmp", def);
}
