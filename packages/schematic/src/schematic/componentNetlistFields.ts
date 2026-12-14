import { complexPassiveFields, complexPassiveInput, isComplexPassive } from "./complexPassiveModel";
import { CONTROL_PROBE_KEY, isControlledSource, isCurrentControlled } from "./controlledSourceModel";
import { diodeGeometry } from "./diodeGeometry";
import { DEFAULT_NETLIST_PROCESS, DIODE_INSTANCE_PARAMETERS, diodeModelOverride, isDeviceKind, NETLIST_MODEL_VALUE_KEY, processProfile } from "./netlist/profiles";
import { t, uiFormat } from "./schematicI18n";
import type { ComponentInstance, SchematicDocument } from "./types";

export function instanceParameterGroup(component: ComponentInstance | null) {
  if (component?.type === "nmos" || component?.type === "pmos") return "mos";
  if (component?.type === "diode") return component.type;
  if (component?.type === "switch" || component?.type === "spntSwitch" || component?.type === "transmissionGate") return "switch";
  if (component && isComplexPassive(component.type)) return "complex";
}

export function syncInstanceParameterFields(root: HTMLElement, component: ComponentInstance | null, force = false) {
  const group = instanceParameterGroup(component);
  for (const container of root.querySelectorAll<HTMLElement>("[data-property-instance-params]")) {
    container.hidden = !component || container.dataset.propertyInstanceParams !== group;
    if (!component || container.hidden) continue;
    if (isComplexPassive(component.type)) {
      for (const { field, key, labelKey, label, placeholder, unit } of complexPassiveFields(component.type)) {
        const input = container.querySelector<HTMLInputElement>(`[data-property-instance-param="${key}"]`)!;
        const caption = t(labelKey, label);
        input.setAttribute("aria-label", caption + " (" + unit + ")");
        input.placeholder = placeholder;
        const row = input.closest("label")!;
        row.querySelector("[data-complex-label]")!.textContent = caption;
        row.querySelector("[data-complex-unit]")!.textContent = unit;
        if (force || root.ownerDocument.activeElement !== input) input.value = complexPassiveInput(component, field);
      }
      continue;
    }
    for (const input of container.querySelectorAll<HTMLInputElement>("[data-property-instance-param]")) {
      if (force || root.ownerDocument.activeElement !== input) {
        input.value = component.values[input.dataset.propertyInstanceParam!] ?? "";
      }
    }
    syncDiodeArea(container);
  }
}

function syncDiodeArea(root: HTMLElement) {
  const area = root.querySelector<HTMLInputElement>("[data-property-diode-area]");
  if (!area) return;
  const dimension = (key: "w" | "l") =>
    root.querySelector<HTMLInputElement>('[data-property-instance-param="diode:' + key + '"]')!.value.trim()
      || DIODE_INSTANCE_PARAMETERS[key];
  const geometry = diodeGeometry(dimension("w"), dimension("l"), "micrometers");
  area.value = geometry ? geometry.area + " µm²" : "—";
}

export function bindDiodeAreaPreview(root: HTMLElement, signal: AbortSignal) {
  root.addEventListener("input", event => {
    const input = event.target as HTMLInputElement;
    const key = input.dataset.propertyInstanceParam;
    if (key === "diode:w" || key === "diode:l") {
      syncDiodeArea(input.closest<HTMLElement>("[data-property-instance-params]")!);
    }
  }, { signal });
}

export function syncControlProbeField(root: HTMLElement, component: ComponentInstance | null, draft = false) {
  const row = root.querySelector<HTMLElement>("[data-control-probe-row]");
  if (!row) return;
  row.hidden = !component || !isControlledSource(component.type);
  if (!component || row.hidden) return;
  const label = isCurrentControlled(component.type)
    ? t("parameter.controlCurrentProbe", "Current probe") : t("parameter.controlVoltageProbe", "Voltage probe");
  const input = row.querySelector<HTMLInputElement>("[data-control-probe-input]")!;
  row.querySelector("[data-control-probe-label]")!.textContent = label;
  row.querySelector<HTMLElement>("[data-control-probe-pick]")!.hidden = draft;
  input.setAttribute("aria-label", label);
  if (input.dataset.componentId !== component.id || root.ownerDocument.activeElement !== input) {
    input.value = component.values[CONTROL_PROBE_KEY] ?? "";
  }
  input.dataset.componentId = component.id;
}

export function syncDeviceModelFields(
  root: HTMLElement, component: ComponentInstance | null, process: SchematicDocument["netlistProcess"], force = false
) {
  const kind = component?.type;
  const profile = processProfile(process ?? DEFAULT_NETLIST_PROCESS);
  for (const row of root.querySelectorAll<HTMLElement>("[data-property-device-model]")) {
    if (!component || !kind || !isDeviceKind(kind)) {
      row.hidden = true;
      continue;
    }
    const section = kind === "diode" ? "diode"
      : kind === "resistor" || kind === "capacitor" || kind === "inductor" ? "passive" : "transistor";
    row.hidden = row.dataset.propertyDeviceModel !== section;
    if (row.hidden) continue;
    const storedModel = component.values[NETLIST_MODEL_VALUE_KEY] ?? "";
    const model = kind === "diode" ? diodeModelOverride(storedModel) : storedModel;
    const defaultModel = profile.defaults[kind];
    const select = row.querySelector<HTMLSelectElement>("[data-property-model-select]")!;
    const input = row.querySelector<HTMLInputElement>("[data-property-model-input]")!;
    const custom = profile.id === "custom";
    select.hidden = custom;
    input.hidden = !custom;
    if (custom) {
      if (force || input.dataset.componentId !== component.id || root.ownerDocument.activeElement !== input) input.value = model;
      input.dataset.componentId = component.id;
      input.placeholder = defaultModel;
      continue;
    }
    const caption = uiFormat("parameter.processDefaultModel", "Process default ({name})", { name: defaultModel });
    const choices = [...new Set([...profile.options[kind], ...(model ? [model] : [])])]
      .filter(name => kind !== "diode" || name !== defaultModel || name === model);
    const options = [["", caption], ...choices.map(name => [name, name])];
    if (select.options.length !== options.length || options.some(
      ([value, label], index) => select.options[index].value !== value || select.options[index].text !== label
    )) {
      select.replaceChildren(...options.map(([value, label]) => {
        const option = select.ownerDocument.createElement("option");
        option.value = value;
        option.text = label;
        return option;
      }));
    }
    select.dataset.componentId = component.id;
    select.value = model;
    select.title = model || caption;
  }
}
