import { isLibraryShapeType } from "./libraryShapeStyleModel";
import type { ComponentInstance } from "./types";

export const MIN_REFERENCE_FONT_SIZE = 6;
export const MAX_REFERENCE_FONT_SIZE = 72;

export function supportsReferenceStyle(type: ComponentInstance["type"]) {
  return !isLibraryShapeType(type) && type !== "vdd" && type !== "sheetPort" && type !== "annotation" && type !== "gnd";
}

export function referenceFontSize(value: string | undefined) {
  if (!value?.trim()) return undefined;
  const size = Number(value);
  return Number.isInteger(size) && size >= MIN_REFERENCE_FONT_SIZE && size <= MAX_REFERENCE_FONT_SIZE ? size : undefined;
}

export function referenceOffset(instance: ComponentInstance) {
  const coordinate = (value: string | undefined) => {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  };
  return { x: coordinate(instance.values.refOffsetX), y: coordinate(instance.values.refOffsetY) };
}
