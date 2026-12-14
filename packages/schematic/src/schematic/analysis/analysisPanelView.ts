import { typesetMath } from "../../shared/mathjax";
import { t } from "../schematicI18n";
import { localizeAnalysisDiagnostic } from "../schematicUiText";
import type { AnalysisMode, AnalysisPolynomial, AnalysisPortSelection, AnalysisQuantity, AnalysisResult, SchematicDocument } from "../types";
import { analysisChoices, type AnalysisChoiceField } from "./analysisChoices";
import { resolveComponentAnalysisModel } from "./componentAnalysisRegistry";
import { isRequiredSmallSignalParameter, smallSignalParameters, smallSignalParameterTex, smallSignalSetting } from "./smallSignalModel";
import { parseLoopSweepOptions } from "./loopSweepOptions";
import { parseAnalysisFrequency } from "./analysisFrequencyOptions";

const COMPUTE_BUTTON_TEXT = "Compute H(s), ZIN(s), Zout(s)";
const ANALYSIS_OUTPUT_SELECTOR = "[data-analysis-transfer], [data-analysis-zin], [data-analysis-zout], [data-analysis-summary], [data-analysis-transfer-label]";
const ANALYSIS_PORT_FIELDS = ["inputP", "inputN", "outputP", "outputN"] as const;

type AnalysisPortField = typeof ANALYSIS_PORT_FIELDS[number];

type AnalysisOutputTargets = {
  transfer: HTMLElement;
  zin: HTMLElement;
  zout: HTMLElement;
};

export function setAnalysisBusy(root: HTMLElement, busy: boolean): void {
  const button = root.querySelector<HTMLButtonElement>("[data-analysis='compute']");
  if (button) {
    button.disabled = busy;
    const mode = root.querySelector<HTMLElement>("[data-analysis-mode]")?.dataset.analysisMode;
    if (mode === "loop" || mode === "differential") {
      const name = mode === "loop" ? t("analysis.computeLoop", "Compute T(s)")
        : t("analysis.computeDifferential", "Compute differential and common gain");
      button.textContent = busy ? t("analysis.computing", "Computing...") : name;
      button.setAttribute("aria-label", name);
    } else renderComputeButton(button, busy, !!root.querySelector("[data-analysis='zin']"));
  }
  root.querySelectorAll<HTMLButtonElement>("[data-analysis='zin'], [data-analysis='zout'], [data-analysis='cancel']").forEach(action => {
    if (action.dataset.analysis === "cancel") action.hidden = !busy;
    else action.disabled = busy || (action.dataset.analysis === "zout" && !!analysisChoiceValue(root, "currentOutput"));
  });

  const progress = root.querySelector<HTMLElement>("[data-analysis-progress]");
  if (progress) {
    progress.hidden = !busy;
    progress.setAttribute("aria-busy", String(busy));
  }
}

export function renderAnalysisMode(root: HTMLElement, document: SchematicDocument, selection: AnalysisPortSelection) {
  const panel = root.querySelector<HTMLElement>("[data-analysis-mode]");
  if (!panel) return;
  const mode: AnalysisMode = selection.mode ?? "normal";
  panel.dataset.analysisMode = mode;
  panel.querySelectorAll<HTMLButtonElement>("[data-analysis-set-mode]").forEach(button =>
    button.setAttribute("aria-pressed", String(button.dataset.analysisSetMode === mode)));
  const title = panel.querySelector<HTMLElement>("[data-analysis-title]");
  if (title) {
    title.textContent = mode === "loop" ? t("analysis.returnRatio", "Loop return ratio")
      : mode === "differential" ? t("analysis.modalResults", "Modal transfer functions") : t("ui.transferFunction", "Transfer Function");
  }
  renderDifferentialInputs(panel, document, selection.differentialInput);
  const select = panel.querySelector<HTMLSelectElement>("[data-analysis-choice=loopProbeId]");
  const excitationRow = panel.querySelector<HTMLElement>("[data-analysis-loop-excitation-row]");
  const excitation = panel.querySelector<HTMLSelectElement>("[data-analysis-loop-excitation]");
  if (!select || !excitationRow || !excitation) return;
  const choices = analysisChoices(document, "loopProbeId");
  const options = [["", t("analysis.chooseLoopProbe", "Select a current probe")], ...choices.map(choice => [choice.value, choice.label])];
  if (options.length !== select.options.length || options.some(([value, label], index) =>
    select.options[index]?.value !== value || select.options[index]?.textContent !== label)) {
    select.replaceChildren(...options.map(([value, label]) => createAnalysisPortOption(select.ownerDocument, value, label)));
  }
  select.value = choices.some(choice => choice.value === selection.loopProbeId) ? selection.loopProbeId! : "";
  excitationRow.hidden = choices.find(choice => choice.value === select.value)?.component.type !== "diffIProbe";
  excitation.value = selection.loopExcitation ?? "differential";
}

export function readAnalysisLoopSweep(root: HTMLElement) {
  if (!root.querySelector<HTMLInputElement>("[data-analysis-sweep-enabled]")?.checked) return;
  const read = (name: string) => root.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    '[data-analysis-sweep-field="' + name + '"]'
  )?.value ?? "";
  return parseLoopSweepOptions(read("start"), read("stop"), read("points"), read("parameters"));
}

export function readAnalysisFrequency(root: HTMLElement): number | undefined {
  const raw = root.querySelector<HTMLInputElement>("[data-analysis-frequency]")?.value ?? "";
  return raw.trim() ? parseAnalysisFrequency(raw) : undefined;
}

function renderDifferentialInputs(
  panel: HTMLElement, document: SchematicDocument, pair: AnalysisPortSelection["differentialInput"]
) {
  const kind = panel.querySelector<HTMLSelectElement>("[data-differential-input-kind]");
  if (!kind) return;
  kind.value = pair?.kind ?? "nets";
  panel.toggleAttribute("data-differential-source-input", !!pair);
  const choices = pair ? analysisChoices(document, "sourceId").filter(choice =>
    resolveComponentAnalysisModel(choice.component) === pair.kind) : [];
  for (const side of ["positiveId", "negativeId"] as const) {
    const select = panel.querySelector<HTMLSelectElement>("[data-differential-source=" + side + "]");
    if (!select) continue;
    const row = select.closest<HTMLElement>(".net-pick-row");
    if (row) row.hidden = !pair;
    const options = [["", t("analysis.chooseSource", "Select a source")], ...choices.map(choice => [choice.value, choice.label])];
    if (options.length !== select.options.length || options.some(([value, label], index) =>
      select.options[index]?.value !== value || select.options[index]?.textContent !== label)) {
      select.replaceChildren(...options.map(([value, label]) => createAnalysisPortOption(select.ownerDocument, value, label)));
    }
    const otherId = pair?.[side === "positiveId" ? "negativeId" : "positiveId"];
    for (const option of select.options) option.disabled = !!option.value && option.value === otherId;
    select.value = choices.some(choice => choice.value === pair?.[side]) ? pair![side] : "";
  }
}

function renderComputeButton(button: HTMLButtonElement, busy: boolean, separateImpedance: boolean) {
  if (separateImpedance) {
    button.setAttribute("aria-label", t("analysis.runTransfer", "Compute H(s)"));
    button.textContent = busy ? t("analysis.computing", "Computing...") : t("analysis.runTransfer", "Compute H(s)");
    return;
  }
  button.setAttribute("aria-label", t("analysis.computeLabel", COMPUTE_BUTTON_TEXT));
  if (busy) {
    button.textContent = t("analysis.computing", "Computing...");
    return;
  }
  const document = button.ownerDocument;
  const inputSubscript = document.createElement("sub");
  inputSubscript.textContent = "IN";
  const outputSubscript = document.createElement("sub");
  outputSubscript.textContent = "out";
  button.replaceChildren(
    document.createTextNode(t("ui.computeFormula", "Compute H(s), Z")),
    inputSubscript,
    document.createTextNode(t("ui.formulaSeparator", "(s), Z")),
    outputSubscript,
    document.createTextNode("(s)")
  );
}

export function renderAnalysisDiagnostics(root: HTMLElement, diagnostics: readonly string[]): void {
  const target = root.querySelector<HTMLElement>("[data-analysis-diagnostics]");
  if (!target) return;

  const messages = diagnostics.length ? diagnostics : [t("analysis.noDiagnostics", "No netlist diagnostics.")];
  const paragraphs = messages.map((diagnostic) => {
    const paragraph = target.ownerDocument.createElement("p");
    paragraph.textContent = diagnostic === "Solving symbolic MNA equations..."
      ? t("analysis.solving", diagnostic) : localizeAnalysisDiagnostic(diagnostic);
    return paragraph;
  });
  target.replaceChildren(...paragraphs);
}

export function renderAnalysisResultOutput(root: HTMLElement, result: AnalysisResult, quantity: AnalysisQuantity = "all"): void {
  const targets = findAnalysisOutputTargets(root);
  if (!targets) return;

  if (!result.ok) {
    clearAnalysisOutputs(root, quantity);
    return;
  }

  const elements = [];
  if (result.differentialResults) {
    const panel = root.querySelector<HTMLElement>("[data-analysis-summary]");
    const document = root.ownerDocument;
    panel?.replaceChildren();
    const modes = [
      [t("analysis.differentialGain", "Differential mode"), "H_d", result.differentialResults.differential],
      [t("analysis.commonGain", "Common mode"), "H_{cm}", result.differentialResults.common]
    ] as const;
    for (const [caption, symbol, gain] of modes) {
      const group = document.createElement("section");
      const heading = document.createElement("h4");
      heading.textContent = caption;
      group.append(heading);
      if (gain.transferTex !== undefined) {
        if (gain.transferLabel && gain.transferUnit) {
          const label = document.createElement("div");
          label.textContent = gain.transferLabel + ", " + gain.transferUnit;
          group.append(label);
        }
        const output = document.createElement("output");
        output.textContent = "\\[" + symbol + "(s)=" + gain.transferTex + "\\]";
        group.append(output);
        elements.push(output, ...appendTransferSummary(group, gain));
      } else {
        const error = document.createElement("p");
        error.textContent = gain.diagnostics.map(localizeAnalysisDiagnostic).join(" ");
        group.append(error);
      }
      panel?.append(group);
    }
    if (panel && result.cmrr) {
      const formula = appendCmrr(panel, result.cmrr);
      if (formula) elements.push(formula);
    }
  }
  if (result.transferTex !== undefined) {
    const symbol = result.loopMode === "differential" ? "T_d" : result.loopMode === "common" ? "T_{cm}" : result.loopMode ? "T" : "H";
    targets.transfer.textContent = "\\[" + symbol + "(s)=" + result.transferTex + "\\]";
    elements.push(targets.transfer, ...renderTransferSummary(root, result));
  }
  if (result.inputImpedanceTex !== undefined) {
    targets.zin.textContent = `\\[Z_{in}(s)=${result.inputImpedanceTex}\\]`;
    elements.push(targets.zin);
  }
  if (result.outputImpedanceTex !== undefined) {
    targets.zout.textContent = `\\[Z_{out}(s)=${result.outputImpedanceTex}\\]`;
    elements.push(targets.zout);
  }
  typesetMath(elements);
}

export function clearAnalysisOutputs(root: HTMLElement, quantity: AnalysisQuantity = "all"): void {
  const selector = quantity === "all" ? ANALYSIS_OUTPUT_SELECTOR : quantity === "transfer"
    ? "[data-analysis-transfer], [data-analysis-summary], [data-analysis-transfer-label]" : `[data-analysis-${quantity}]`;
  root.querySelectorAll<HTMLElement>(selector).forEach((output) => {
    output.textContent = "";
  });
}

export function readAnalysisPortSelection(root: HTMLElement): AnalysisPortSelection {
  const kind = root.querySelector<HTMLSelectElement>("[data-differential-input-kind]")?.value;
  const selection: AnalysisPortSelection = {
    inputP: readAnalysisPortValue(root, "inputP"),
    inputN: readAnalysisPortValue(root, "inputN"),
    outputP: readAnalysisPortValue(root, "outputP"),
    outputN: readAnalysisPortValue(root, "outputN")
  };
  if (kind === "voltageSource" || kind === "currentSource") {
    selection.differentialInput = {
      kind,
      positiveId: root.querySelector<HTMLSelectElement>("[data-differential-source=positiveId]")?.value ?? "",
      negativeId: root.querySelector<HTMLSelectElement>("[data-differential-source=negativeId]")?.value ?? ""
    };
  }
  return selection;
}

export function renderAnalysisPortOptions(root: HTMLElement, nets: Iterable<string>, selection: AnalysisPortSelection) {
  const netList = Array.from(nets);
  const selectableNets = new Set(netList);
  root.querySelectorAll<HTMLSelectElement>("[data-net-select]").forEach((select) => {
    const field = parseAnalysisPortField(select.dataset.netSelect);
    const optionValues = ["", ...netList];
    if (!analysisPortOptionsMatch(select, optionValues)) {
      const options = [
        createAnalysisPortOption(select.ownerDocument, "", t("analysis.selectNet", "Select net")),
        ...netList.map((net) => createAnalysisPortOption(select.ownerDocument, net, net))
      ];
      select.replaceChildren(...options);
    }
    const placeholder = select.children[0];
    if (placeholder) placeholder.textContent = t("analysis.selectNet", "Select net");
    const selectedValue = field ? selection[field] : "";
    select.value = selectedValue && selectableNets.has(selectedValue) ? selectedValue : "";
  });
}

function analysisPortOptionsMatch(select: HTMLSelectElement, values: readonly string[]) {
  const options = Array.from(select.children) as HTMLOptionElement[];
  return options.length === values.length && options.every((option, index) => option.value === values[index]);
}

export function trySetAnalysisPortValue(root: HTMLElement, field: AnalysisPortField, value: string) {
  const select = selectForAnalysisPort(root, field);
  if (!select) return false;
  select.value = value;
  return true;
}

export function setActiveAnalysisPortPick(root: HTMLElement, field: AnalysisPortField | AnalysisChoiceField | null, pairChoice?: AnalysisChoiceField) {
  root.querySelectorAll<HTMLElement>("[data-pick-net], [data-net-select], [data-analysis-choice]").forEach((element) => {
    const candidate = element.dataset.pickNet ?? element.dataset.netSelect ?? element.dataset.analysisChoice;
    element.classList.toggle("is-picking", !!field && (candidate === field || candidate === pairChoice));
  });
}

function findAnalysisOutputTargets(root: HTMLElement): AnalysisOutputTargets | null {
  const transfer = root.querySelector<HTMLElement>("[data-analysis-transfer]");
  const zin = root.querySelector<HTMLElement>("[data-analysis-zin]");
  const zout = root.querySelector<HTMLElement>("[data-analysis-zout]");
  if (!transfer || !zin || !zout) return null;
  return { transfer, zin, zout };
}

function readAnalysisPortValue(root: HTMLElement, field: AnalysisPortField) {
  return selectForAnalysisPort(root, field)?.value ?? "";
}

function selectForAnalysisPort(root: HTMLElement, field: AnalysisPortField) {
  return root.querySelector<HTMLSelectElement>(`[data-net-select="${field}"]`);
}

function createAnalysisPortOption(document: Document, value: string, label: string) {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  return option;
}

function parseAnalysisPortField(value: string | undefined): AnalysisPortField | null {
  return ANALYSIS_PORT_FIELDS.includes(value as AnalysisPortField) ? (value as AnalysisPortField) : null;
}


export function analysisChoiceValue(root: HTMLElement, field: AnalysisChoiceField) {
  return root.querySelector<HTMLSelectElement>('[data-analysis-choice="' + field + '"]')?.value || undefined;
}

export function setAnalysisChoice(root: HTMLElement, field: AnalysisChoiceField, value: string) {
  const select = root.querySelector<HTMLSelectElement>('[data-analysis-choice="' + field + '"]');
  if (select) select.value = value;
}

export function renderAnalysisChoices(root: HTMLElement, document: SchematicDocument, selection: AnalysisPortSelection) {
  for (const field of ["sourceId", "currentOutput"] as const) {
    const select = root.querySelector<HTMLSelectElement>('[data-analysis-choice="' + field + '"]');
    if (!select) continue;
    const choices = analysisChoices(document, field);
    const [key, label] = field === "sourceId"
      ? ["analysis.testVoltage", "Test voltage (two nets)"] : ["analysis.measureVoltage", "Voltage (two nets)"];
    const options = [["", t(key, label)], ...choices.map(choice => [choice.value, choice.label])];
    if (options.length !== select.options.length || options.some(([value, label], index) =>
      select.options[index]?.value !== value || select.options[index]?.textContent !== label)) {
      select.replaceChildren(...options.map(([value, label]) => createAnalysisPortOption(select.ownerDocument, value, label)));
    }
    select.value = selection[field] && choices.some(choice => choice.value === selection[field]) ? selection[field]! : "";
  }
  root.querySelectorAll<HTMLSelectElement>("[data-net-select]").forEach(select => {
    const row = select.closest<HTMLElement>(".net-pick-row");
    if (row) row.hidden = (selection.mode ?? "normal") === "normal"
      && !!analysisChoiceValue(root, select.dataset.netSelect?.startsWith("input") ? "sourceId" : "currentOutput");
  });
}

export function renderSmallSignalSettings(root: HTMLElement, schematic: SchematicDocument, selection: AnalysisPortSelection) {
  const section = root.querySelector<HTMLDetailsElement>("[data-analysis-model]");
  const select = root.querySelector<HTMLSelectElement>("[data-analysis-model-device]");
  const panel = root.querySelector<HTMLElement>("[data-analysis-model-parameters]");
  if (!section || !select || !panel) return;
  const devices = schematic.components.filter(device => !device.temporarilyDeleted && smallSignalParameters(device));
  section.hidden = devices.length === 0;
  const currentId = select.value;
  const document = select.ownerDocument;
  select.replaceChildren(...devices.map(device => createAnalysisPortOption(document, device.id, device.ref)));
  const selected = devices.find(device => device.id === currentId) ?? devices[0];
  if (!selected) {
    panel.replaceChildren();
    return;
  }
  select.value = selected.id;
  panel.replaceChildren(...Object.entries(smallSignalParameters(selected)!).map(([name, unit]) => {
    const row = document.createElement("label");
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.dataset.analysisParameterToggle = name;
    toggle.setAttribute("aria-label", t("analysis.enableParameter", "Enable parameter") + " " + name);
    const setting = smallSignalSetting(selected, selection.smallSignal, name);
    toggle.checked = setting !== "off";
    toggle.disabled = isRequiredSmallSignalParameter(name) || selected.type === "multiply";
    const value = document.createElement("input");
    value.type = "text";
    value.dataset.analysisParameterValue = name;
    value.placeholder = t("analysis.symbolicValue", "Symbolic");
    value.setAttribute("aria-label", selected.ref + " " + name + " (" + unit + ")");
    value.value = toggle.checked ? setting : "";
    value.disabled = !toggle.checked;
    const label = document.createElement("span");
    label.dataset.analysisParameterLabel = "";
    label.textContent = "\\(" + smallSignalParameterTex(name, selected.ref) + "\\) (" + unit + ")";
    row.append(toggle, label, value);
    return row;
  }));
  if (section.open) typesetSmallSignalLabels(section);
}

export function typesetSmallSignalLabels(section: HTMLDetailsElement) {
  typesetMath(Array.from(section.querySelectorAll("[data-analysis-parameter-label]")));
}

function renderTransferSummary(root: HTMLElement, result: AnalysisResult): HTMLElement[] {
  const label = root.querySelector<HTMLElement>("[data-analysis-transfer-label]");
  if (label && result.transferLabel) label.textContent = result.transferLabel + ", " + result.transferUnit;
  const panel = root.querySelector<HTMLElement>("[data-analysis-summary]");
  if (!panel) return [];
  panel.replaceChildren();
  const formulas = appendTransferSummary(panel, result);
  if (result.loopSweep) appendLoopSweep(panel, result.loopSweep);
  return formulas;
}

function appendCmrr(panel: HTMLElement, cmrr: NonNullable<AnalysisResult["cmrr"]>) {
  const document = panel.ownerDocument;
  const group = document.createElement("section");
  group.dataset.analysisCmrr = cmrr.status;
  const heading = document.createElement("h4");
  heading.textContent = t("analysis.cmrr", "Common-mode rejection (CMRR)");
  group.append(heading);
  panel.append(group);
  if (cmrr.status === "finite" || cmrr.status === "infinite") {
    const formula = document.createElement("output");
    formula.textContent = cmrr.status === "finite"
      ? "\\[\\mathrm{CMRR}_{\\mathrm{dB}}(s)=20\\log_{10}\\left|" + cmrr.tex + "\\right|\\]"
      : "\\[\\mathrm{CMRR}_{\\mathrm{dB}}(s)=\\infty\\]";
    group.append(formula);
    if (cmrr.status === "infinite") {
      const reason = document.createElement("p");
      reason.textContent = t("analysis.cmrrInfinite", "Ideal infinite rejection: common-mode excitation produces zero differential output.");
      group.append(reason);
    }
    return formula;
  }
  const reason = document.createElement("p");
  reason.textContent = cmrr.status === "undefined"
    ? t("analysis.cmrrUndefined", "Undefined: both differential-output gains are zero.")
    : "diagnostic" in cmrr ? localizeAnalysisDiagnostic(cmrr.diagnostic) : "";
  group.append(reason);
}

function appendLoopSweep(panel: HTMLElement, sweep: NonNullable<AnalysisResult["loopSweep"]>) {
  const document = panel.ownerDocument;
  const group = document.createElement("section");
  group.dataset.analysisLoopSweepResult = "";
  const heading = document.createElement("h4");
  heading.textContent = t("analysis.sweepCrossings", "Loop sweep crossings");
  const range = document.createElement("p");
  const number = (value: number) => String(Number(value.toPrecision(6)));
  range.textContent = number(sweep.startHz) + " – " + number(sweep.stopHz) + " Hz";
  group.append(heading, range);
  if (sweep.unityCrossings.length || sweep.phaseCrossings.length) {
    const table = document.createElement("table");
    const head = document.createElement("thead");
    const body = document.createElement("tbody");
    const row = (parent: HTMLElement, tag: "th" | "td", values: string[]) => {
      const tr = document.createElement("tr");
      for (const value of values) {
        const cell = document.createElement(tag);
        if (tag === "th") cell.setAttribute("scope", "col");
        cell.textContent = value;
        tr.append(cell);
      }
      parent.append(tr);
    };
    row(head, "th", [t("analysis.sweepCrossing", "Crossing"), t("analysis.sweepFrequency", "Frequency (Hz)"), t("analysis.sweepMargin", "Margin")]);
    for (const crossing of sweep.unityCrossings) {
      row(body, "td", [t("analysis.sweepPhaseMargin", "0 dB · phase"), number(crossing.frequencyHz), number(crossing.phaseMarginDeg) + "°"]);
    }
    for (const crossing of sweep.phaseCrossings) {
      row(body, "td", [t("analysis.sweepGainMargin", "Phase · gain"), number(crossing.frequencyHz), number(crossing.gainMarginDb) + " dB"]);
    }
    table.append(head, body);
    group.append(table);
  }
  for (const diagnostic of sweep.diagnostics) {
    const message = document.createElement("p");
    message.textContent = localizeAnalysisDiagnostic(diagnostic);
    group.append(message);
  }
  panel.append(group);
}

function appendTransferSummary(panel: HTMLElement, result: AnalysisResult): HTMLElement[] {
  const document = panel.ownerDocument;
  const formula = (tex: string) => {
    const output = document.createElement("output");
    output.textContent = "\\[" + tex + "\\]";
    return output;
  };
  const section = (title: string, content: HTMLElement | string) => {
    const heading = document.createElement("h4");
    heading.textContent = title;
    const element = typeof content === "string" ? document.createElement("p") : content;
    if (typeof content === "string") element.textContent = content;
    panel.append(heading, element);
  };
  for (const note of result.modelNotes ?? []) {
    const line = document.createElement("p");
    line.textContent = note;
    panel.append(line);
  }
  if (result.frequencyResponse) appendFrequencyResponse(panel, result.frequencyResponse);
  const summary = result.transferSummary;
  if (!summary) {
    panel.append(t("analysis.summaryUnavailable", "The expression could not be expressed as a polynomial within the calculation budget."));
    return [];
  }
  const roots = (polynomial: AnalysisPolynomial) => {
    if (polynomial.coefficients.every(term => term === "0")) return t("analysis.zeroTransfer", "Zero transfer");
    if (polynomial.numericRoots?.length) {
      const number = (value: number) => Number(value.toPrecision(6));
      return polynomial.numericRoots.map(({ real, imaginary }) => {
        const value = imaginary === 0 ? String(number(real))
          : number(real) + (imaginary < 0 ? " − " : " + ") + number(Math.abs(imaginary)) + "j";
        return value + " rad/s" + (real > 0 ? " (" + t("analysis.rightHalfPlane", "right half-plane") + ")" : "");
      }).join(", ");
    }
    if (polynomial.rootsTex?.length) {
      const expressions = polynomial.rootsTex.map(formula);
      if (expressions.length === 1 && !polynomial.rootCoefficientsTex) return expressions[0];
      const group = document.createElement("div");
      group.replaceChildren(...expressions);
      if (polynomial.rootCoefficientsTex) {
        const details = document.createElement("details");
        const title = document.createElement("summary");
        title.textContent = t("analysis.rootCoefficients", "Show polynomial coefficients");
        details.append(title, formula(polynomial.rootCoefficientsTex));
        group.append(details);
      }
      return group;
    }
    if (polynomial.coefficients.length === 1) return t("analysis.noFiniteRoots", "No finite roots");
    return t("analysis.polynomialRoots", "Roots are defined by the polynomial in the expanded form.");
  };
  const dc = formula(summary.dcTex);
  dc.dataset.analysisDc = "";
  section(t("analysis.dcGain", "DC small-signal gain"), dc);
  if (summary.highFrequencyTex !== undefined) {
    section(t("analysis.highFrequency", "High-frequency asymptote"), formula(summary.highFrequencyTex));
  }
  section(t("analysis.zeros", "Zeros"), roots(summary.numerator));
  section(t("analysis.poles", "Poles"), roots(summary.denominator));
  if (summary.compactTex !== summary.expandedTex) {
    const details = document.createElement("details");
    const caption = document.createElement("summary");
    caption.textContent = t("analysis.expandedTransfer", "Show expanded form");
    details.append(caption, formula(summary.expandedTex));
    panel.append(details);
  }
  return Array.from(panel.querySelectorAll("output"));
}

function appendFrequencyResponse(panel: HTMLElement, response: NonNullable<AnalysisResult["frequencyResponse"]>) {
  const document = panel.ownerDocument;
  const group = document.createElement("section");
  group.dataset.analysisFrequencyResponse = "";
  const heading = document.createElement("h4");
  heading.textContent = t("analysis.frequencyResponse", "Frequency response");
  const line = document.createElement("p");
  const number = (value: number) => {
    const rounded = Number(value.toPrecision(6));
    return String(Object.is(rounded, -0) ? 0 : rounded);
  };
  line.textContent = `${t("analysis.frequency", "Frequency (Hz)")}: ${number(response.frequencyHz)} Hz · `
    + `${t("analysis.magnitude", "Magnitude")}: ${number(response.magnitude)} · `
    + `${t("analysis.phase", "Phase")}: ${number(response.phaseDeg)}°`;
  group.append(heading, line);
  panel.append(group);
}
