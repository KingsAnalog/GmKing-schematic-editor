import { SWITCH_PARAMETERS } from "./switchModel";
import { COMPLEX_PASSIVE_VALUE_KEYS } from "./complexPassiveModel";
import { NOTE_ANCHORS } from "./types";
import { NOTE_ANCHOR_LABELS } from "./notes/noteDialog";
import { domUi, markupUi, type UiBuilder } from "./schematicUiElements";
import { message, parameterMessage } from "./schematicI18n";
import { DIODE_INSTANCE_PARAMETERS, MAX_NETLIST_MODEL_LENGTH } from "./netlist/profiles";
import { DFF_SETTING_OPTIONS, type DffSettingProperty } from "./dffModel";
import { FUNCTION_BLOCK_TIME_DOMAIN_OPTIONS } from "./functionBlockModel";
import { DEFAULT_COMPONENT_COLOR } from "./componentPropertyModel";
import { MAX_NOTE_FONT_SIZE_PX, MIN_NOTE_FONT_SIZE_PX } from "./notes/noteSizing";
import { PAPER_COLOR_PRESETS, NOTE_BACKGROUND_COLOR_PRESETS } from "../shared/color";
import {
  DEFAULT_LIBRARY_SHAPE_STYLE,
  LIBRARY_SHAPE_ARROW_FIELDS,
  LIBRARY_SHAPE_ARROW_TYPES,
  LIBRARY_SHAPE_ARROW_SIZES,
  LIBRARY_SHAPE_LINE_STYLE_OPTIONS,
  LIBRARY_SHAPE_MAX_CORNER_RADIUS,
  LIBRARY_SHAPE_MAX_STROKE_WIDTH,
  LIBRARY_SHAPE_MIN_STROKE_WIDTH
} from "./libraryShapeStyleModel";

const SCHEMATIC_COLOR_PRESETS = PAPER_COLOR_PRESETS.filter((preset) => preset.color !== DEFAULT_COMPONENT_COLOR);
const ARROW_LABELS = { none: "None", filled: "Filled triangle", asmeFilled: "Solid ASME", open: "Open arrow", stealth: "Stealth arrow", diamond: "Filled diamond" } as const;
const ARROW_SIZE_LABELS = { small: "Small", medium: "Medium", large: "Large", extraLarge: "Extra large" } as const;

export const SCHEMATIC_SYMBOL_COLOR_PRESETS = SCHEMATIC_COLOR_PRESETS;
export const SCHEMATIC_NETWORK_COLOR_PRESETS = SCHEMATIC_COLOR_PRESETS;

export function renderSchematicEditorSidebarProjection() {
  return buildSchematicEditorSidebar(markupUi.el).html;
}

export function createPlacementPropertyEditor(doc: Document) {
  return buildPropertyEditor(domUi(doc).el, true);
}

function buildPropertyEditor<T extends object>(el: UiBuilder<T>["el"], placement = false) {
  const heading = placement ? message("sidebar.properties", "Properties") : message("properties.title", "Property Editor");
  return el("section", {
    class: "property-editor",
    "aria-label": heading,
    [placement ? "data-browser-property-editor" : "data-schematic-property-editor"]: true
  },
    el("h2", {}, heading),
    ...(placement ? [el("label", { class: "property-row", hidden: true },
      el("span", {}, message("browser.templateComponent", "Template component")),
      el("select", { "data-browser-template-component": true })
    )] : []),
    el("div", { class: "property-empty", "data-property-empty": true }, message("properties.empty", "No object selected.")),
    el("label", { class: "property-row", "data-property-layer-row": true, hidden: true },
      el("span", {}, message("layer.field", "Layer")),
      el("select", { "data-property-layer": true })
    ),
    netProperties(el),
    componentProperties(el),
    couplingProperties(el),
    noteProperties(el)
  );
}

export function buildSchematicEditorSidebar<T extends object>(
  el: UiBuilder<T>["el"],
  namespace = "schematic-sidebar"
) {
  const libraryPanelId = `${namespace}-library`;
  const propertiesPanelId = `${namespace}-properties`;
  const layersPanelId = `${namespace}-layers`;
  return el("aside", { class: "schematic-palette", "aria-label": message("ui.schematicControls", "Schematic controls"), "data-schematic-palette": true },
    el("h2", { class: "schematic-sidebar-heading" }, "Schematic Editor"),
    el("div", { class: "schematic-sidebar-tabs", role: "tablist", "aria-label": message("ui.schematicSidebar", "Schematic sidebar") },
      el("button", {
        type: "button",
        class: "schematic-sidebar-tab is-active",
        role: "tab",
        "data-sidebar-tab": "library",
        "aria-selected": "true",
        "aria-controls": libraryPanelId
      }, message("sidebar.library", "Library")),
      el("button", {
        type: "button",
        class: "schematic-sidebar-tab",
        role: "tab",
        "data-sidebar-tab": "properties",
        "aria-selected": "false",
        "aria-controls": propertiesPanelId,
        tabindex: "-1"
      }, message("sidebar.properties", "Properties")),
      el("button", {
        type: "button",
        class: "schematic-sidebar-tab",
        role: "tab",
        "data-sidebar-tab": "layers",
        "aria-selected": "false",
        "aria-controls": layersPanelId,
        tabindex: "-1"
      }, message("sidebar.layers", "Layers"))
    ),
    el("section", {
      id: libraryPanelId,
      class: "schematic-sidebar-panel",
      "data-sidebar-panel": "library",
      role: "tabpanel",
      "aria-label": message("sidebar.library", "Library")
    },
      el("div", { class: "palette-title" },
        el("div", { class: "palette-title-copy" },
          el("strong", {}, message("sidebar.cells", "Cells")),
          el("span", {}, message("sidebar.shortcut", "i opens the browser; Esc cancels"))
        )
      ),
      el("label", { class: "library-picker" },
        el("span", {}, message("sidebar.libraryLabel", "Library")),
        el("select", {
          class: "library-select",
          "data-library-select": true,
          "aria-label": message("sidebar.libraryLabel", "Library")
        })
      ),
      el("div", { class: "library-cell-list", "data-library-cells": true }),
      el("div", { class: "palette-grid", "data-palette-items": true, hidden: true })
    ),
    el("section", {
      id: propertiesPanelId,
      class: "schematic-sidebar-panel",
      "data-sidebar-panel": "properties",
      role: "tabpanel",
      "aria-label": message("sidebar.properties", "Properties"),
      hidden: true
    },
      buildPropertyEditor(el)
    ),
    el("section", {
      id: layersPanelId,
      class: "schematic-sidebar-panel",
      "data-sidebar-panel": "layers",
      role: "tabpanel",
      "aria-label": message("sidebar.layers", "Layers"),
      hidden: true
    },
      el("div", { class: "palette-title" },
        el("div", { class: "palette-title-copy" },
          el("strong", {}, message("sidebar.layers", "Layers")),
          el("span", {}, message("layer.stackHint", "Higher layers draw above lower layers."))
        )
      ),
      el("div", { class: "layer-toolbar" },
        el("button", { type: "button", "data-layer-add": true }, message("layer.add", "+ Layer")),
        el("button", { type: "button", "data-layer-delete": true }, message("toolbar.delete", "Delete"))
      ),
      el("div", { class: "layer-stack", "data-layer-list": true })
    )
  );
}

function netProperties<T extends object>(el: UiBuilder<T>["el"]) {
  return el("div", { class: "property-form", "data-property-net-form": true, hidden: true },
    el("label", { class: "property-row", "data-property-label-row": true, hidden: true },
      el("span", {}, message("ui.label", "Label")),
      el("input", { type: "text", spellcheck: "false", autocomplete: "off", "data-property-net-label": true })
    ),
    textFontProperty(el, "label"),
    el("label", { class: "property-row", "data-property-net-name-row": true },
      el("span", {}, message("ui.netName", "Net Name")),
      el("input", { type: "text", readonly: true, "data-property-net-name": true })
    ),
    el("div", { class: "property-row", "data-property-network-color-row": true, hidden: true },
      el("span", {}, message("ui.color", "Color")),
      propertyColorControl(el, "network")
    ),
    el("label", { class: "property-row", "data-property-wire-stroke-width-row": true, hidden: true },
      el("span", {}, message("ui.lineWidth", "Line width")),
      el("input", { type: "number", min: 0.5, max: 40, step: 0.5, "data-property-wire-stroke-width": true })
    ),
    el("div", { class: "property-row", "data-property-wire-start-marker-row": true, hidden: true },
      el("span", {}, message("ui.start", "Start")),
      el("div", {
        class: "property-segmented",
        role: "group",
        "aria-label": message("ui.wireStartMarker", "Wire start marker"),
        "data-property-wire-start-marker": true
      })
    ),
    el("div", { class: "property-row", "data-property-wire-end-marker-row": true, hidden: true },
      el("span", {}, message("ui.end", "End")),
      el("div", { class: "property-segmented", role: "group", "aria-label": message("ui.wireEndMarker", "Wire end marker"), "data-property-wire-end-marker": true })
    ),
    el("label", { class: "property-row", "data-property-wire-digital-slash-row": true, hidden: true },
      el("span", {}, message("ui.digital", "Digital")),
      el("input", {
        class: "property-toggle",
        type: "checkbox",
        "aria-label": message("ui.showDigitalWireSlash", "Show digital wire slash"),
        "data-property-wire-digital-slash": true
      })
    ),
    el("label", { class: "property-row", "data-property-wire-digital-label-row": true, hidden: true },
      el("span", {}, message("ui.bits", "Bits")),
      el("input", {
        type: "text",
        spellcheck: "false",
        autocomplete: "off",
        "aria-label": message("ui.digitalWireBitLabel", "Digital wire bit label"),
        "data-property-wire-digital-label": true
      })
    ),
    el("div", { class: "property-error", "data-property-net-message": true, hidden: true })
  );
}

function componentProperties<T extends object>(el: UiBuilder<T>["el"]) {
  return el("div", { class: "property-form", "data-property-component-form": true, hidden: true },
    componentPropertyGroup(el, "basic",
      el("label", { class: "property-row", "data-property-cell-row": true },
        el("span", {}, message("ui.cell", "Cell")),
        el("select", { "data-property-cell": true })
      ),
      el("div", { class: "property-component-identity-fields", "data-property-component-identity-fields": true },
        el("label", { class: "property-row" },
          el("span", {}, message("ui.name", "Name")),
          el("input", { type: "text", spellcheck: "false", autocomplete: "off", "data-property-ref": true })
        ),
        el("label", { class: "property-row" },
          el("span", {}, message("ui.showLabel", "Show label")),
          el("input", { class: "property-toggle", type: "checkbox", "aria-label": message("ui.showLabel", "Show label"), "data-property-label-visible": true })
        ),
        el("label", { class: "property-row", "data-property-ref-size-row": true, hidden: true },
          el("span", {}, message("ui.referenceFontSize", "Reference font size")),
          el("input", { type: "number", min: 6, max: 72, step: 1, "data-property-ref-size": true })
        )
      ),
      el("label", { class: "property-row", "data-property-value-visibility-row": true, hidden: true },
        el("span", {}, message("ui.showValue", "Show value")),
        el("input", { class: "property-toggle", type: "checkbox", "aria-label": message("ui.showValue", "Show value"), "data-property-value-visible": true })
      ),
      el("div", { class: "property-row", "data-property-component-color-row": true },
        el("span", {}, message("ui.color", "Color")),
        propertyColorControl(el, "component")
      ),
      el("div", {
        class: "property-library-shape-stroke-fields",
        "data-property-library-shape-stroke-fields": true,
        hidden: true
      },
        el("label", { class: "property-row" },
          el("span", {}, message("ui.lineWidth", "Line width")),
          el("input", {
            type: "number",
            min: String(LIBRARY_SHAPE_MIN_STROKE_WIDTH),
            max: String(LIBRARY_SHAPE_MAX_STROKE_WIDTH),
            step: "0.5",
            "aria-label": message("ui.shapeLineWidth", "Shape line width"),
            "data-property-library-shape-stroke-width": true
          })
        ),
        el("label", { class: "property-row" },
          el("span", {}, message("ui.lineStyle", "Line style")),
          el("select", { "aria-label": message("ui.shapeLineStyle", "Shape line style"), "data-property-library-shape-line-style": true },
            ...LIBRARY_SHAPE_LINE_STYLE_OPTIONS.map(option =>
              el("option", { value: option.value }, parameterMessage(option.label))
            )
          )
        ),
        el("label", { class: "property-row", "data-property-library-shape-corner-radius-row": true, hidden: true },
          el("span", {}, message("ui.cornerRadius", "Corner radius")),
          el("input", {
            type: "number",
            min: "0",
            max: String(LIBRARY_SHAPE_MAX_CORNER_RADIUS),
            step: "0.5",
            "aria-label": message("ui.rectangleCornerRadius", "Rectangle corner radius"),
            "data-property-library-shape-corner-radius": true
          })
        )
      ),
      el("div", { class: "property-row", "data-property-scale-row": true, hidden: true },
        el("span", {}, message("ui.size", "Size")),
        el("div", { class: "property-segmented", role: "group", "aria-label": message("ui.componentSize", "Component size"), "data-property-scale-segmented": true })
      )
    ),
    componentPropertyGroup(el, "dimensions",
      el("div", { class: "property-rectangle-fields", "data-property-rectangle-fields": true, hidden: true },
        el("label", { class: "property-row" },
          el("span", {}, message("ui.widthGrid", "Width (grid)")),
          el("input", { type: "number", min: "0.5", max: "4096", step: "0.5", "data-property-rectangle": "width" })
        ),
        el("label", { class: "property-row" },
          el("span", {}, message("ui.heightGrid", "Height (grid)")),
          el("input", { type: "number", min: "0.5", max: "4096", step: "0.5", "data-property-rectangle": "height" })
        )
      )
    ),
    componentPropertyGroup(el, "parameters",
      el("div", { class: "property-row", "data-property-variant-row": true, hidden: true },
        el("span", { "data-property-variant-label": true }, message("ui.view", "View")),
        el("div", { class: "property-choice-control" },
          el("select", { "data-property-variant": true }),
          el("div", {
            class: "property-segmented",
            role: "group",
            "aria-label": message("ui.componentView", "Component view"),
            "data-property-variant-segmented": true,
            hidden: true
          })
        )
      ),
      el("div", { class: "property-row", "data-property-time-domain-row": true, hidden: true },
        el("span", {}, message("ui.domain", "Domain")),
        el("div", { class: "property-segmented", role: "group", "aria-label": message("ui.functionBlockDomain", "Function block domain"), "data-property-time-domain": true },
          ...FUNCTION_BLOCK_TIME_DOMAIN_OPTIONS.map(option =>
            el("button", { type: "button", "aria-pressed": "false", "data-property-time-domain-value": option.value },
              option.label
            )
          )
        )
      ),
      el("label", { class: "property-row", "data-property-filter-kind-row": true, hidden: true },
        el("span", {}, message("ui.filter", "Filter")),
        el("select", { "aria-label": message("ui.filterKind", "Filter kind"), "data-property-filter-kind": true })
      ),
      deviceModelRow(el, "passive"),
      el("label", { class: "property-row", "data-property-value-row": true, hidden: true },
        el("span", { "data-property-value-label": true }, message("ui.value", "Value")),
        el("span", { class: "property-value-control" },
          el("input", { type: "text", spellcheck: "false", autocomplete: "off", "data-property-value": true }),
          el("span", { class: "property-value-unit", "data-property-value-unit": true, hidden: true })
        )
      ),
      el("div", { class: "property-instance-params", "data-property-instance-params": "complex", hidden: true },
        ...COMPLEX_PASSIVE_VALUE_KEYS.map(key => el("label", { class: "property-row" },
          el("span", { "data-complex-label": true }),
          el("span", { class: "property-value-control" },
            el("input", { type: "text", spellcheck: "false", autocomplete: "off", maxlength: 256,
              "data-property-instance-param": key }),
            el("span", { "data-complex-unit": true })
          )
        ))
      ),
      el("div", { class: "property-instance-params", "data-property-instance-params": "switch", hidden: true },
        ...SWITCH_PARAMETERS.map(({ key, label, unit, defaultValue }) =>
          instanceParamRow(el, key, message("parameter." + key, label + " (" + unit + ")"), defaultValue))
      ),
      deviceModelRow(el, "transistor"),
      el("div", { class: "property-instance-params", "data-property-mos-params": true, "data-property-instance-params": "mos", hidden: true },
        instanceParamRow(el, "mos:w", "W", "1u"),
        instanceParamRow(el, "mos:l", "L", "0.15u"),
        instanceParamRow(el, "mos:m", "M", "1"),
        instanceParamRow(el, "mos:nf", "NF", "1")
      ),
      el("div", { class: "property-row", "data-control-probe-row": true, hidden: true },
        el("span", { "data-control-probe-label": true }),
        el("span", { class: "property-value-control" },
          el("input", { type: "text", maxlength: MAX_NETLIST_MODEL_LENGTH, spellcheck: "false", autocomplete: "off",
            "data-control-probe-input": true }),
          el("button", { type: "button", "data-control-probe-pick": true }, message("ui.pick", "Pick"))
        )
      ),
      deviceModelRow(el, "diode"),
      el("div", { class: "property-instance-params", "data-property-instance-params": "diode", hidden: true },
        instanceParamRow(el, "diode:w", "W", DIODE_INSTANCE_PARAMETERS.w),
        instanceParamRow(el, "diode:l", "L", DIODE_INSTANCE_PARAMETERS.l),
        el("label", { class: "property-row" },
          el("span", {}, message("parameter.diodeArea", "Area")),
          el("input", { type: "text", readonly: true, "data-property-diode-area": true })
        ),
        instanceParamRow(el, "diode:m", "M", DIODE_INSTANCE_PARAMETERS.m)
      ),
      el("div", { class: "property-vsource-fields", "data-property-vsource-fields": true, hidden: true }),
      el("div", { class: "property-row", "data-property-gain-polarity-row": true, hidden: true },
        el("span", {}, message("ui.polarity", "Polarity")),
        el("div", { class: "property-segmented", role: "group", "aria-label": message("ui.gainPolarity", "Gain polarity"), "data-property-gain-polarity": true },
          el("button", { type: "button", "aria-pressed": "false", "data-property-gain-polarity-value": "default" },
            message("ui.default", "Default")
          ),
          el("button", {
            type: "button",
            "aria-label": message("ui.nonInverting", "Non-inverting"),
            title: message("ui.nonInverting", "Non-inverting"),
            "aria-pressed": "false",
            "data-property-gain-polarity-value": "positive"
          }, "+"),
          el("button", {
            type: "button",
            "aria-label": message("ui.inverting", "Inverting"),
            title: message("ui.inverting", "Inverting"),
            "aria-pressed": "false",
            "data-property-gain-polarity-value": "negative"
          }, "−")
        )
      ),
      el("div", { class: "property-row", "data-property-clock-row": true, hidden: true },
        el("span", {}, message("ui.clock", "Clock")),
        el("div", { class: "property-choice-control" },
          el("select", { "data-property-clock": true }),
          el("div", {
            class: "property-segmented",
            role: "group",
            "aria-label": message("ui.componentClock", "Component clock"),
            "data-property-clock-segmented": true,
            hidden: true
          })
        )
      ),
      ...dffControls(el),
      el("div", { class: "property-inductor-fields", "data-property-inductor-fields": true, hidden: true },
        el("div", { class: "property-row" },
          el("span", {}, message("ui.centerTap", "Center tap")),
          el("div", {
            class: "property-segmented",
            role: "group",
            "aria-label": message("ui.inductorCenterTapSide", "Inductor center tap side"),
            "data-property-inductor-tap": true
          },
            el("button", { type: "button", "aria-pressed": "false", "data-property-inductor-tap-value": "none" }, message("ui.none", "None")),
            el("button", { type: "button", "aria-pressed": "false", "data-property-inductor-tap-value": "top" }, message("ui.top", "Top"))
          )
        ),
        el("div", { class: "property-coupling-list", "data-property-inductor-coupling-list": true }),
        el("div", { class: "property-row property-row-action" },
          el("span", {}, message("ui.couple", "Couple")),
          el("span", { class: "property-inline-action" },
            el("button", { type: "button", "aria-pressed": "false", "data-property-inductor-add-coupling": true }, message("ui.add", "Add"))
          )
        )
      )
    ),
    componentPropertyGroup(el, "symbol",
      el("label", { class: "property-row", "data-property-inductor-layout-row": true, hidden: true },
        el("span", {}, message("ui.layout", "Layout")),
        el("select", { "aria-label": message("ui.inductorLayout", "Inductor layout"), "data-property-inductor-layout": true })
      ),
      el("label", { class: "property-row", "data-property-differential-outputs-row": true, hidden: true },
        el("span", {}, message("ui.sameIOPolarity", "Same I/O polarity")),
        el("input", {
          class: "property-toggle",
          type: "checkbox",
          "aria-label": message("ui.useTheSameTopAndBottomPolarityOrderForDifferentialInputsAndOutputs", "Use the same top and bottom polarity order for differential inputs and outputs"),
          "data-property-differential-outputs-same": true
        })
      ),
      el("div", { class: "property-row", "data-property-mos-pins-row": true, hidden: true },
        el("span", {}, message("ui.pins", "Pins")),
        el("div", { class: "property-choice-control" },
          el("div", {
            class: "property-segmented",
            role: "group",
            "aria-label": message("ui.mosPinCount", "MOS pin count"),
            "data-property-mos-pins-segmented": true
          })
        )
      ),
      el("div", { class: "property-row", "data-property-mos-arrow-row": true, hidden: true },
        el("span", {}, message("ui.arrow", "Arrow")),
        el("div", { class: "property-choice-control" },
          el("div", { class: "property-segmented", role: "group", "aria-label": message("ui.mosArrow", "MOS arrow"), "data-property-mos-arrow-segmented": true })
        )
      ),
      el("div", { class: "property-row", "data-property-mos-thick-gate-row": true, hidden: true },
        el("span", {}, message("ui.thickGate", "Thick gate")),
        el("div", {
          class: "property-segmented", role: "group",
          "aria-label": message("ui.thickGate", "Thick gate"), "data-property-mos-thick-gate": true
        })
      ),
      el("div", { class: "property-row", "data-property-transistor-circle-row": true, hidden: true },
        el("span", {}, message("ui.circle", "Circle")),
        el("div", {
          class: "property-segmented",
          role: "group",
          "aria-label": message("ui.transistorCircle", "Transistor circle"),
          "data-property-transistor-circle": true
        },
          el("button", { type: "button", "aria-pressed": "false", "data-property-transistor-circle-value": "false" },
            message("ui.off", "Off")
          ),
          el("button", { type: "button", "aria-pressed": "false", "data-property-transistor-circle-value": "true" },
            message("ui.on", "On")
          )
        )
      ),
      el("div", { class: "property-pin-list", "data-property-pin-visibility-row": true, hidden: true }),
      el("div", { class: "property-row", "data-property-inductor-symbol-row": true, hidden: true },
        el("span", {}, message("ui.symbol", "Symbol")),
        el("div", { class: "property-segmented", role: "group", "aria-label": message("ui.symbol", "Symbol"), "data-property-inductor-symbol": true })
      ),
      el("div", { class: "property-row", "data-property-inductor-dot-row": true, hidden: true },
        el("span", {}, message("ui.dot", "Dot")),
        el("div", {
          class: "property-segmented",
          role: "group",
          "aria-label": message("ui.inductorDottedTerminal", "Inductor dotted terminal"),
          "data-property-inductor-dot": true
        },
          el("button", { type: "button", "aria-pressed": "false", "data-property-inductor-dot-value": "none" }, message("ui.none", "None")),
          el("button", { type: "button", "aria-pressed": "false", "data-property-inductor-dot-value": "p" }, "P"),
          el("button", { type: "button", "aria-pressed": "false", "data-property-inductor-dot-value": "n" }, "N")
        )
      ),
      el("div", { class: "property-row", "data-property-short-pin-row": true, hidden: true },
        el("span", {}, message("ui.shortPin", "Short pin")),
        el("div", { class: "property-segmented", role: "group", "aria-label": message("ui.shortPin", "Short pin"), "data-property-short-pin": true })
      ),
      ...LIBRARY_SHAPE_ARROW_FIELDS.flatMap(([typeField, sizeField]) => {
        const typeLabel = message(`polyline.${typeField}`, typeField === "startArrow" ? "Start arrow" : "End arrow");
        const sizeLabel = message(`polyline.${sizeField}`, sizeField === "startArrowSize" ? "Start arrow size" : "End arrow size");
        return [
          el("label", { class: "property-row", hidden: true },
            el("span", {}, typeLabel),
            el("select", { "aria-label": typeLabel, "data-property-library-shape-arrow": typeField },
              ...LIBRARY_SHAPE_ARROW_TYPES.map(value =>
                el("option", { value }, message(`polyline.arrow.${value}`, ARROW_LABELS[value]))
              )
            )
          ),
          el("label", { class: "property-row", hidden: true },
            el("span", {}, sizeLabel),
            el("select", { "aria-label": sizeLabel, "data-property-library-shape-arrow": sizeField },
              ...LIBRARY_SHAPE_ARROW_SIZES.map(value =>
                el("option", { value }, message(`polyline.arrowSize.${value}`, ARROW_SIZE_LABELS[value]))
              )
            )
          )
        ];
      })
    ),
    componentPropertyGroup(el, "fill",
      fillProperties(el, "library-shape-fill")
    )
  );
}

function componentPropertyGroup<T extends object>(el: UiBuilder<T>["el"], group: string, ...rows: T[]) {
  return el("div", { "data-property-component-group": group },
    ...(group === "basic" ? [] : [el("div", { class: "property-divider", "aria-hidden": "true" })]),
    ...rows
  );
}

function deviceModelRow<T extends object>(el: UiBuilder<T>["el"], section: "passive" | "transistor" | "diode") {
  const caption = message("parameter.deviceModel", "Device model");
  return el("div", { class: "property-row property-device-model", "data-property-device-model": section, hidden: true },
    el("span", {}, caption),
    el("select", { "data-property-model-select": true, "aria-label": caption }),
    el("input", {
      type: "text", maxlength: MAX_NETLIST_MODEL_LENGTH, spellcheck: "false", autocomplete: "off",
      "data-property-model-input": true, "aria-label": caption, hidden: true
    })
  );
}

function instanceParamRow<T extends object>(
  el: UiBuilder<T>["el"],
  key: string,
  label: string | ReturnType<typeof message>,
  placeholder: string
) {
  const mosParameter = key.startsWith("mos:") ? key.slice(4) : undefined;
  return el("label", { class: "property-row", "data-property-mos-param-row": !!mosParameter },
    el("span", {}, label),
    el("input", {
      type: "text",
      spellcheck: "false",
      autocomplete: "off",
      placeholder,
      maxlength: 256,
      "data-property-instance-param": key,
      "data-property-mos-param": mosParameter,
      "aria-label": mosParameter ? `MOS ${label}` : label
    })
  );
}

function couplingProperties<T extends object>(el: UiBuilder<T>["el"]) {
  return el("div", { class: "property-form", "data-property-coupling-form": true, hidden: true },
    el("div", { class: "property-static-row" },
      el("span", {}, message("ui.pair", "Pair")),
      el("strong", { "data-property-coupling-pair": true })
    ),
    el("div", { "data-property-coupling-existing-fields": true, hidden: true },
      el("label", { class: "property-row" },
        el("span", {}, message("ui.showLabel", "Show label")),
        el("input", { class: "property-toggle", type: "checkbox",
          "aria-label": message("ui.showLabel", "Show label"), "data-property-coupling-show-label": true })
      ),
      el("label", { class: "property-row" },
        el("span", {}, message("ui.labelFontSize", "Label font size")),
        el("input", { type: "number", min: 6, max: 72, step: 1, "data-property-coupling-label-size": true })
      ),
      el("div", { class: "property-row" },
        el("span", {}, message("ui.color", "Color")),
        propertyColorControl(el, "coupling")
      ),
      el("div", { class: "property-divider", "aria-hidden": "true" }),
      el("div", { class: "property-row" },
        el("span", {}, message("ui.couplingLabel", "Coupling label")),
        el("div", { class: "property-segmented", role: "group",
          "aria-label": message("ui.couplingLabel", "Coupling label"), "data-property-coupling-label-mode": true })
      ),
      el("label", { class: "property-row", "data-property-coupling-coefficient-row": true },
        el("span", {}, "K"),
        el("span", { class: "property-inline-action" },
          el("input", { type: "text", spellcheck: "false", autocomplete: "off", "data-property-coupling-coefficient": true }),
          el("button", { type: "button", "data-property-coupling-auto": true }, message("ui.auto", "Auto"))
        )
      ),
      el("div", { class: "property-row", "data-property-coupling-turns-row": true, hidden: true },
        el("span", {}, message("ui.turnsRatio", "Turns ratio")),
        el("span", { class: "property-inline-action" },
          el("input", { type: "number", step: "any", "aria-label": message("ui.firstWindingTurns", "First winding turns"),
            "data-property-coupling-turns": "0" }),
          el("span", { "aria-hidden": "true" }, ":"),
          el("input", { type: "number", step: "any", "aria-label": message("ui.secondWindingTurns", "Second winding turns"),
            "data-property-coupling-turns": "1" })
        )
      ),
      el("div", { class: "property-row" },
        el("span", {}, message("ui.arc", "Arc")),
        el("span", { class: "property-inline-toggle-action" },
          el("input", { class: "property-toggle", type: "checkbox", "aria-label": message("ui.showCouplingArc", "Show coupling arc"),
            "data-property-coupling-show-arc": true }),
          el("button", { type: "button", "data-property-coupling-flip": true }, message("ui.flipArc", "Flip arc"))
        )
      ),
      el("div", { class: "property-row" },
        el("span", {}, message("ui.core", "Core")),
        el("div", { class: "property-segmented", role: "group",
          "aria-label": message("ui.core", "Core"), "data-property-coupling-show-core": true })
      )
    ),
    el("button", { type: "button", class: "property-primary-command", "data-property-coupling-create": true, hidden: true },
      message("ui.createCoupling", "Create coupling")
    )
  );
}

function noteProperties<T extends object>(el: UiBuilder<T>["el"]) {
  return el("div", { class: "property-form", "data-property-note-form": true, hidden: true },
    textFontProperty(el, "note"),
    el("label", { class: "property-row property-note-text", "data-property-note-text-row": true },
      el("span", {}, message("note.text", "Text")),
      el("textarea", { "data-property-note-text": true, spellcheck: "false",
        "aria-label": message("note.text", "Text") })
    ),
    el("div", { class: "property-divider", "data-property-note-text-divider": true, "aria-hidden": "true" }),
    el("label", { class: "property-row" },
      el("span", {}, message("note.anchor", "Anchor")),
      el("select", { "data-property-note-anchor": true, "aria-label": message("note.anchor", "Anchor") },
        el("option", { value: "", disabled: true }, message("ui.mixed", "Mixed")),
        ...NOTE_ANCHORS.map(anchor => el("option", { value: anchor }, message("note.anchor." + anchor, NOTE_ANCHOR_LABELS[anchor])))
      )
    ),
    el("div", { class: "property-row", "data-property-note-text-color-row": true, hidden: true },
      el("span", {}, message("ui.textColor", "Text color")),
      el("div", { class: "property-color-control" },
        el("div", { class: "property-color-swatches", "data-property-note-text-color-swatches": true }, ...PAPER_COLOR_PRESETS.map(preset =>
          el("button", {
            type: "button",
            "data-note-text-color-swatch": preset.color,
            style: `--swatch-color: ${preset.color}`,
            "aria-label": message("color.noteText", "Set note text color {color}", { color: parameterMessage(preset.name) }),
            title: parameterMessage(preset.name),
            "aria-pressed": "false"
          })
        )),
        el("input", {
          type: "color",
          "aria-label": message("ui.customNoteTextColor", "Custom note text color"),
          title: message("ui.customTextColor", "Custom text color"),
          "data-property-note-text-color": true
        })
      )
    ),
    el("label", { class: "property-row", "data-property-note-font-size-row": true, hidden: true },
      el("span", {}, message("ui.size", "Size")),
      el("span", { class: "property-unit-control" },
        el("input", {
          type: "number",
          min: MIN_NOTE_FONT_SIZE_PX,
          max: MAX_NOTE_FONT_SIZE_PX,
          step: "1",
          "data-property-note-font-size": true
        }),
        el("span", {}, "px")
      )
    ),
    fillProperties(el, "note-background")
  );
}

function fillProperties<T extends object>(el: UiBuilder<T>["el"], target: "library-shape-fill" | "note-background") {
  const note = target === "note-background";
  const prefix = note ? "data-property-note-fill" : "data-property-library-shape-fill";
  return el("div", {
    class: "property-library-shape-fill-fields",
    [note ? "data-property-note-background-row" : prefix + "-fields"]: true,
    hidden: true
  },
    el("label", { class: "property-row" },
      el("span", {}, message("ui.fill", "Fill")),
      el("input", {
        class: "property-toggle",
        type: "checkbox",
        "aria-label": message("ui.fill", "Fill"),
        [prefix + "-enabled"]: true
      })
    ),
    el("div", { class: "property-row" },
      el("span", {}, message("shape.fillColor", "Fill color")),
      propertyColorControl(el, target)
    ),
    el("label", { class: "property-row" },
      el("span", {}, message("ui.fillOpacity", "Fill opacity")),
      el("input", {
        type: "number",
        min: "0",
        max: "1",
        step: "0.05",
        "aria-label": message("ui.fillOpacity", "Fill opacity"),
        [prefix + "-opacity"]: true
      })
    )
  );
}

export function schematicTextFontOptions<T extends object>(el: UiBuilder<T>["el"]) {
  return [
    el("option", { value: "sans" }, message("textFont.sans", "Sans serif")),
    el("option", { value: "serif" }, message("textFont.serif", "Serif")),
    el("option", { value: "mono" }, message("textFont.mono", "Monospace"))
  ];
}

function textFontProperty<T extends object>(el: UiBuilder<T>["el"], kind: "label" | "note") {
  return el("label", { class: "property-row", "data-property-text-font-row": kind, hidden: true },
    el("span", {}, message("textFont.label", "Font")),
    el("select", { "data-property-text-font": kind },
      el("option", { value: "" }, message("textFont.inherit", "Document default")),
      ...schematicTextFontOptions(el)
    )
  );
}

function dffControls<T extends object>(el: UiBuilder<T>["el"]) {
  const settings: [DffSettingProperty, string, string][] = [
    ["clockEdge", "Clock", "DFF clock edge"],
    ["setMode", "Set", "DFF set mode"],
    ["setActiveLevel", "Set active", "DFF set active level"],
    ["resetMode", "Reset", "DFF reset mode"],
    ["resetActiveLevel", "Reset active", "DFF reset active level"]
  ];
  return settings.map(([property, label, group]) =>
    el("div", { class: "property-row", "data-property-dff-row": property, hidden: true },
      el("span", {}, parameterMessage(label)),
      el("div", { class: "property-segmented", role: "group", "aria-label": parameterMessage(group), "data-property-dff-control": property },
        ...DFF_SETTING_OPTIONS[property].map(option => el("button", {
          type: "button", "aria-pressed": "false", "data-property-dff-setting": property, "data-property-dff-value": option.value
        }, parameterMessage(option.label)))
      )
    )
  );
}

function propertyColorControl<T extends object>(el: UiBuilder<T>["el"], target: "network" | "component" | "coupling" | "library-shape-fill" | "note-background") {
  const isNote = target === "note-background";
  const isFill = target === "library-shape-fill" || isNote;
  const name = isFill ? "fill" : target === "component" ? "symbol" : target;
  const defaultColor = isFill ? DEFAULT_LIBRARY_SHAPE_STYLE.fillColor : DEFAULT_COMPONENT_COLOR;
  const defaultLabel = isFill ? message("shape.defaultFillColor", "White (default)") : parameterMessage("Black (default)");
  const customLabel = isFill ? message("shape.customFillColor", "Custom fill color")
    : message(`color.custom.${target}`, `Custom ${target === "network" ? "wire or junction" : name} color`);
  const swatch = isNote ? "data-note-background-swatch" : `data-${target}-color-swatch`;
  const presets = isNote ? NOTE_BACKGROUND_COLOR_PRESETS : PAPER_COLOR_PRESETS;
  return el("div", { class: "property-color-control" },
    el("div", { class: "property-color-swatches", [isNote ? "data-property-note-background-swatches" : `data-property-${target}-color-swatches`]: true },
      el("button", {
        type: "button", class: "property-default-color-swatch", [swatch]: "default", style: `--swatch-color: ${defaultColor}`,
        "aria-label": isFill ? defaultLabel : message("color.default", "Use black (default) {target} color", { target: parameterMessage(name) }),
        title: defaultLabel, "aria-pressed": "false"
      }),
      ...presets.filter(preset => preset.color !== defaultColor).map(preset => el("button", {
        type: "button", [swatch]: preset.color, style: `--swatch-color: ${preset.color}`,
        "aria-label": message("color.set", "Set {target} color {color}", { target: parameterMessage(name), color: parameterMessage(preset.name) }),
        title: parameterMessage(preset.name), "aria-pressed": "false"
      }))
    ),
    el("input", {
      type: "color", "aria-label": customLabel, title: isFill ? customLabel : message("ui.customColor", "Custom color"),
      [isNote ? "data-property-note-background" : `data-property-${target}-color`]: true
    })
  );
}
