import { isLibraryShapeType, libraryShapeStyle } from "./libraryShapeStyleModel";
import { resolveComponentDef, resolveStandardComponentDef } from "./catalog";
import { componentScale } from "./componentScaleModel";
import { scaleComponentAppearance } from "./componentScaleVisualModel";
import { separateTerminalLeads } from "./symbols/terminalLeadPath";
import { resolveComponentArtwork } from "./componentArtworkModel";
import { hierarchyArtwork } from "./hierarchyArtwork";
import { componentLocalFrameBox } from "./view-geometry";
import type { ComponentInstance } from "./types";
import type { ComponentVisualOptions } from "./componentArtworkModel";
import type { SchematicDisplaySettings } from "./types";
import { referenceFontSize, referenceOffset, supportsReferenceStyle } from "./componentReferenceStyle";
import { rotatePoint } from "./geometry";

export {
  splitComponentName, splitIndexedComponentName, ANALOG_BUFFER_LABEL_FONT_SIZE,
  REF_LABEL_FONT_SIZE, REF_LABEL_TAIL_FONT_SIZE,
  RECTANGLE_REF_LABEL_FONT_SIZE, RECTANGLE_REF_LABEL_TAIL_FONT_SIZE
} from "./componentArtworkModel";

export interface ComponentRenderOptions extends ComponentVisualOptions {
  lineEnds?: SchematicDisplaySettings["lineEnds"];
  pinStrokeWidths?: ReadonlyMap<string, number>;
}

/** Shared artwork for the editor, preview, viewer and export. */
export function resolveComponentVisualModel(instance: ComponentInstance, options: ComponentRenderOptions = {}) {
  const scale = componentScale(instance);
  const baseInstance = scale === 1 ? instance : { ...instance, scale: 1 as const };
  const baseDef = resolveStandardComponentDef(baseInstance);
  const base = { ...resolveComponentArtwork(baseInstance, options), def: baseDef,
    frameBox: componentLocalFrameBox(baseInstance), visiblePinIds: new Set(baseDef.pins.map(pin => pin.id)) };
  const hierarchy = hierarchyArtwork(baseInstance);
  if (hierarchy) {
    base.path = hierarchy.path;
    base.symbolFill = hierarchy.fill === "currentColor" ? base.color : "none";
    if (instance.type === "sheetBlock") {
      const fill = libraryShapeStyle(instance);
      if (fill.fillEnabled) {
        base.symbolFill = fill.fillColor;
        base.symbolFillOpacity = fill.fillOpacity;
      }
    }
    base.symbolContentLayout = hierarchy.content;
    base.showSymbolLabel = false;
    if (instance.type === "sheetPort") base.showRefLabel = false;
  }
  const def = resolveComponentDef(instance);
  if (def.shortLeadPaths) Object.assign(base, def.shortLeadPaths);
  const frameBox = componentLocalFrameBox(instance);
  const appearance = scaleComponentAppearance(base, instance, def, frameBox, scale, options.flipReferenceLabelSide);
  if (appearance.showRefLabel && supportsReferenceStyle(instance.type)) {
    const { x, y } = rotatePoint(referenceOffset(instance), -instance.rotation);
    const { refLabel } = appearance.refLabelAttrs;
    if (x || y) refLabel.transform = ("translate(" + x + " " + y + ") " + refLabel.transform).trim();
    const size = referenceFontSize(instance.values.refFontSize);
    if (size !== undefined) {
      const ratio = size / appearance.refLabelHeadFontSize;
      const fields = [
        ["refLabelSign", "refLabelSignFontSize"], ["refLabelPrefix", "refLabelPrefixFontSize"],
        ["refLabelHead", "refLabelHeadFontSize"], ["refLabelTail", "refLabelTailFontSize"],
        ["refLabelValue", "refLabelValueFontSize"], ["refLabelValueHead", "refLabelValueFontSize"],
        ["refLabelValueTail", "refLabelTailFontSize"]
      ] as const;
      for (const [part] of fields) {
        const span = appearance.refLabelAttrs[part];
        span.x = refLabel.x + (span.x - refLabel.x) * ratio;
        span.y = refLabel.y + (span.y - refLabel.y) * ratio;
      }
      for (const font of new Set(fields.map(([, font]) => font))) appearance[font] *= ratio;
    }
  }
  let terminalLeadPath = "";
  const wireLeads = new Map<number, string>();
  if (scale !== 1 || options.pinStrokeWidths?.size) {
    const scaledPins = def.pins.map(pin => ({ ...pin, x: pin.x / scale, y: pin.y / scale }));
    const basePins = def.shortLeadPaths ? scaledPins : base.def.pins;
    for (const key of ["path", "accentPath", "pinMarksPath"] as const) {
      const separated = separateTerminalLeads(appearance[key], basePins, base.def.size.width, base.def.size.height, scaledPins,
        { widths: options.pinStrokeWidths, separateAll: scale !== 1 });
      for (const [width, paths] of separated.leadGroups) {
        wireLeads.set(width, [wireLeads.get(width), ...paths].filter(Boolean).join(" "));
      }
      appearance[key] = separated.body;
      terminalLeadPath += " " + separated.leads;
    }
  }
  return {
    ...appearance,
    lineEnds: options.lineEnds,
    artworkScale: scale,
    wireLeads,
    terminalLeadPath: isLibraryShapeType(instance.type)
      ? ""
      : terminalLeadPath.trim(),
    def,
    frameBox,
    visiblePinIds: isLibraryShapeType(instance.type)
      ? new Set<string>()
      : new Set(def.pins.map(pin => pin.id))
  };
}
