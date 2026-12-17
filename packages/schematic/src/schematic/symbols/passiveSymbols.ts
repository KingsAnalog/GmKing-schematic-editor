import type { InductorSymbol } from "../inductorModel";
import { line, path, SYMBOL_STROKE_WIDTH } from "./symbolPrimitives";
import {
  variableSymbolArrowMarkerSymbol,
  variableSymbolArrowShaftSymbol
} from "./variableSymbolDecoration";

export function resistorSymbol(width: number, height: number, lineWidth = SYMBOL_STROKE_WIDTH) {
  const { cx, cy, leftPin, rightPin } = twoTerminalGeometry(width, height);
  // Normalize the zigzag body from the reference raster by stroke width; leads remain pin-fitting.
  const referenceCenterX = 168;
  const referenceHalfSpanX = 94;
  const referenceStrokeWidth = 26;
  const referenceBodyTopY = 80;
  const referenceBodyBottomY = 390;
  const referenceBodyCenterY = (referenceBodyTopY + referenceBodyBottomY) / 2;
  const referenceBodyHeight = referenceBodyBottomY - referenceBodyTopY;
  const terminalSpan = rightPin - leftPin;
  const bodyScale = Math.min(lineWidth / referenceStrokeWidth, (height / 2 - 3 * lineWidth) / referenceHalfSpanX, terminalSpan / referenceBodyHeight);
  const round = (value: number) => Math.round(value * 100) / 100;
  const xAtReferenceY = (referenceY: number) => round(cx + (referenceY - referenceBodyCenterY) * bodyScale);
  const yAtReferenceX = (referenceX: number) => round(cy + (referenceX - referenceCenterX) * bodyScale);
  return path([
    line(leftPin, cy, xAtReferenceY(referenceBodyTopY), cy),
    `L ${xAtReferenceY(113)} ${yAtReferenceX(74)}`,
    `L ${xAtReferenceY(163)} ${yAtReferenceX(262)}`,
    `L ${xAtReferenceY(214)} ${yAtReferenceX(74)}`,
    `L ${xAtReferenceY(264)} ${yAtReferenceX(262)}`,
    `L ${xAtReferenceY(314)} ${yAtReferenceX(74)}`,
    `L ${xAtReferenceY(365)} ${yAtReferenceX(262)}`,
    `L ${xAtReferenceY(referenceBodyBottomY)} ${cy}`,
    `L ${rightPin} ${cy}`
  ]);
}

export function variableResistorSymbol(width: number, height: number, lineWidth = SYMBOL_STROKE_WIDTH) {
  return path([
    resistorSymbol(width, height, lineWidth),
    variableSymbolArrowShaftSymbol(width, height, lineWidth, 9, variablePassiveArrowHeadSize(lineWidth))
  ]);
}

export function capacitorSymbol(width: number, height: number, lineWidth = SYMBOL_STROKE_WIDTH) {
  const { cx, cy, leftPin, rightPin } = twoTerminalGeometry(width, height);
  const { leftPlateX, rightPlateX } = capacitorPlateGeometry(cx, lineWidth);
  return path([line(leftPin, cy, leftPlateX, cy), line(rightPlateX, cy, rightPin, cy)]);
}

export function variableCapacitorSymbol(width: number, height: number, lineWidth = SYMBOL_STROKE_WIDTH) {
  return path([
    capacitorSymbol(width, height, lineWidth),
    variableSymbolArrowShaftSymbol(width, height, lineWidth, 9, variablePassiveArrowHeadSize(lineWidth))
  ]);
}

export function capacitorPlateSymbol(width: number, height: number, lineWidth = SYMBOL_STROKE_WIDTH) {
  const cx = width / 2;
  const cy = height / 2;
  const { leftPlateX, rightPlateX, halfPlateLength } = capacitorPlateGeometry(cx, lineWidth);
  return path([line(leftPlateX, cy - halfPlateLength, leftPlateX, cy + halfPlateLength), line(rightPlateX, cy - halfPlateLength, rightPlateX, cy + halfPlateLength)]);
}

export function capacitorPlateStrokeWidth(lineWidth = SYMBOL_STROKE_WIDTH) {
  return 2 * lineWidth;
}

export function variablePassiveArrowMarkerSymbol(width: number, height: number, lineWidth = SYMBOL_STROKE_WIDTH) {
  return variableSymbolArrowMarkerSymbol(width, height, lineWidth, variablePassiveArrowHeadSize(lineWidth));
}

export function variablePassiveArrowHeadSize(lineWidth = SYMBOL_STROKE_WIDTH) {
  return { base: 3 * lineWidth, height: 5 * lineWidth };
}

const INDUCTOR_COIL_CROWN_HEIGHT = 5 * SYMBOL_STROKE_WIDTH;

export function inductorSymbol(width: number, height: number, lineWidth = SYMBOL_STROKE_WIDTH) {
  const { cx, cy, leftPin, rightPin } = twoTerminalGeometry(width, height);
  const unit = lineWidth / SYMBOL_STROKE_WIDTH;
  const x = (offset: number) => cx + offset * unit;
  const y = (offset: number) => cy + offset * unit;
  const crown = y(-INDUCTOR_COIL_CROWN_HEIGHT);
  const turns = [-15, -5, 5, 15].map(center => {
    const turnX = (offset: number) => x(center + offset);
    // Cross the same point on both sides of the eye before climbing to the next crown.
    const crossing = `${turnX(0)} ${y(-8)}`;
    const bottom = `${turnX(0)} ${y(11)}`;
    return path([
      `C ${turnX(-3)} ${crown}, ${turnX(-1)} ${y(-9)}, ${crossing}`,
      `C ${turnX(5)} ${y(-3)}, ${turnX(4)} ${y(11)}, ${bottom}`,
      `C ${turnX(-4)} ${y(11)}, ${turnX(-5)} ${y(-3)}, ${crossing}`,
      `C ${turnX(1)} ${y(-9)}, ${turnX(3)} ${crown}, ${turnX(5)} ${crown}`
    ]);
  });
  return path([
    line(leftPin, cy, x(-28), cy),
    `C ${x(-27)} ${y(-6)}, ${x(-24)} ${crown}, ${x(-20)} ${crown}`,
    ...turns,
    `C ${x(24)} ${crown}, ${x(27)} ${y(-6)}, ${x(28)} ${cy} L ${rightPin} ${cy}`
  ]);
}

export function inductorPlanSymbol(width: number, height: number, lineWidth = SYMBOL_STROKE_WIDTH) {
  const { cx, cy, leftPin, rightPin } = twoTerminalGeometry(width, height);
  const radius = 3.5 * lineWidth;
  const bodyStart = cx - 4 * radius;
  const turns = Array.from({ length: 4 }, (_, index) =>
    `A ${radius} ${radius} 0 0 1 ${bodyStart + 2 * (index + 1) * radius} ${cy}`
  );
  return path([line(leftPin, cy, bodyStart, cy), ...turns, `L ${rightPin} ${cy}`]);
}

export function inductorCenterTapSymbol(width: number, height: number, symbol: InductorSymbol = "3d") {
  const cx = width / 2;
  const cy = height / 2;
  const joinY = symbol === "3d" ? cy - INDUCTOR_COIL_CROWN_HEIGHT : cy;
  return line(cx, joinY, cx, cy - 20);
}

export function inductorDotMarkerSymbol(
  width: number,
  height: number,
  terminal: "p" | "n",
  lineWidth = SYMBOL_STROKE_WIDTH
) {
  const cx = width / 2;
  const cy = height / 2;
  const x = terminal === "p" ? cx - 30 : cx + 30;
  const y = cy - 13;
  const radius = 2 * lineWidth;
  return [
    `M ${x - radius} ${y}`,
    `A ${radius} ${radius} 0 1 0 ${x + radius} ${y}`,
    `A ${radius} ${radius} 0 1 0 ${x - radius} ${y}`,
    "Z"
  ].join(" ");
}

function twoTerminalGeometry(width: number, height: number) {
  const cx = width / 2;
  const cy = height / 2;
  return { cx, cy, leftPin: cx - 40, rightPin: cx + 40 };
}

function capacitorPlateGeometry(cx: number, lineWidth: number) {
  const plateStrokeWidth = capacitorPlateStrokeWidth(lineWidth);
  const plateClearGap = 3 * lineWidth;
  const plateCenterHalfDistance = (plateClearGap + plateStrokeWidth) / 2;
  const halfPlateLength = (12.5 * lineWidth) / 2;
  return {
    leftPlateX: cx - plateCenterHalfDistance,
    rightPlateX: cx + plateCenterHalfDistance,
    halfPlateLength
  };
}
