import { inductorTap } from "../inductorModel";
import { resolveComponentDef } from "../catalog";
import { componentPinPoint } from "../netlist";
import { componentVisualBounds } from "../view-geometry";
import type { ComponentInstance, Point, SchematicDocument } from "../types";
import { BRANCH_CURRENT_MODELS, resolveComponentAnalysisModel } from "./componentAnalysisRegistry";

export type AnalysisChoiceField = "sourceId" | "currentOutput" | "loopProbeId";
export interface AnalysisChoice { value: string; label: string; component: ComponentInstance; terminal?: string }

export function analysisChoices(document: SchematicDocument, field: AnalysisChoiceField): AnalysisChoice[] {
  return document.components.filter(component => !component.temporarilyDeleted).flatMap(component => {
    const model = resolveComponentAnalysisModel(component);
    if (field === "loopProbeId") return component.type === "iprobe" || component.type === "diffIProbe"
      ? [{ value: component.id, label: component.ref, component }] : [];
    if (field === "sourceId") {
      if (model !== "voltageSource" && model !== "currentSource") return [];
      return [{ value: component.id, label: (model === "voltageSource" ? "V(" : "I(") + component.ref + ")", component }];
    }
    if (model === "inductor" && inductorTap(component) !== "none") return [
      { value: JSON.stringify([component.id, "p"]), label: "I(" + component.ref + ", p→ct)", component, terminal: "p" },
      { value: JSON.stringify([component.id, "n"]), label: "I(" + component.ref + ", ct→n)", component, terminal: "n" }
    ];
    if (model === "mosfet" || model === "bjt") return resolveComponentDef(component).pins.map(pin => ({
      value: JSON.stringify([component.id, pin.id]), label: "I(" + component.ref + "." + pin.label + ")", component, terminal: pin.id
    }));
    return BRANCH_CURRENT_MODELS.includes(model)
      ? [{ value: JSON.stringify([component.id]), label: "I(" + component.ref + ", p→n)", component }]
      : [];
  });
}

export function pickAnalysisChoice(choices: AnalysisChoice[], point: Point) {
  let nearest: AnalysisChoice | undefined;
  let distance = Infinity;
  for (const choice of choices) {
    const rect = componentVisualBounds(choice.component);
    if (point.x < rect.x - 6 || point.x > rect.x + rect.width + 6
      || point.y < rect.y - 6 || point.y > rect.y + rect.height + 6) continue;
    const anchor = choice.terminal ? componentPinPoint(choice.component, choice.terminal) : choice.component;
    const candidate = Math.hypot(point.x - anchor.x, point.y - anchor.y);
    if (candidate < distance) {
      nearest = choice;
      distance = candidate;
    }
  }
  return nearest;
}
