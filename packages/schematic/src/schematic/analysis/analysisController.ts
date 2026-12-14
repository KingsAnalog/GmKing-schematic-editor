import { cloneSchematicDocument } from "../document/documentModel";
import { extractNetlist } from "../netlist";
import { t } from "../schematicI18n";
import { analysisChoices, pickAnalysisChoice, type AnalysisChoiceField } from "./analysisChoices";
import {
  analysisPortLabel,
  nearestVoltageNet,
  normalizeAnalysisPortSelection,
  sortAnalysisNets,
  type VoltageNetPick
} from "./analysisNetSelectionModel";
import {
  clearAnalysisOutputs,
  analysisChoiceValue,
  renderAnalysisChoices,
  renderAnalysisMode,
  renderSmallSignalSettings,
  setAnalysisChoice,
  readAnalysisPortSelection,
  readAnalysisLoopSweep,
  readAnalysisFrequency,
  renderAnalysisDiagnostics,
  renderAnalysisPortOptions,
  renderAnalysisResultOutput,
  setAnalysisBusy,
  setActiveAnalysisPortPick,
  trySetAnalysisPortValue,
  typesetSmallSignalLabels
} from "./analysisPanelView";
import {
  SchematicAnalysisWorkerClient,
  type SchematicAnalysisWorkerPayload
} from "./analysisWorkerClient";
import type { AnalysisMode, AnalysisPortSelection, AnalysisQuantity, AnalysisResult, ExtractedNetlist, Point, SchematicDocument } from "../types";

const ANALYSIS_PORT_FIELDS = ["inputP", "inputN", "outputP", "outputN"] as const;

type AnalysisPortField = typeof ANALYSIS_PORT_FIELDS[number];
type PickField = AnalysisPortField | AnalysisChoiceField;

export interface SchematicAnalysisClient {
  run(runId: number, payload: SchematicAnalysisWorkerPayload): Promise<AnalysisResult>;
  cancel?(): void;
}

export interface SchematicAnalysisControllerOptions {
  getDocument(): SchematicDocument;
  getSelectedComponentId?(): string | undefined;
  prepareNetPick(): void;
  focusCanvas(): void;
  setStatus(message: string): void;
  onActivePickChange?(): void;
  persistWorkspaceState(): void;
  workerClient?: SchematicAnalysisClient;
  findVoltageNetAtPoint?: (document: SchematicDocument, point: Point) => VoltageNetPick | null;
  locateComponent?(id: string): void;
}

export class SchematicAnalysisController {
  private activeNetField: PickField | null = null;
  private pairedVoltagePick: { choice: AnalysisChoiceField; positive: string } | null = null;
  private analysisRunId = 0;
  private readonly workerClient: SchematicAnalysisClient;
  private readonly findVoltageNetAtPoint: (document: SchematicDocument, point: Point) => VoltageNetPick | null;
  private bindingController: AbortController | null = null;
  private currentNetNames: string[] = [];
  private diagnostics: readonly string[] = [];
  private busy = false;
  private smallSignal: NonNullable<AnalysisPortSelection["smallSignal"]> = {};
  private diagnosticTargets: string[] = [];
  private transferResult: AnalysisResult | undefined;
  private mode: AnalysisMode = "normal";
  private loopProbeId = "";
  private loopExcitation: "differential" | "common" = "differential";

  constructor(
    private readonly root: HTMLElement,
    private readonly options: SchematicAnalysisControllerOptions
  ) {
    this.workerClient = options.workerClient ?? new SchematicAnalysisWorkerClient();
    this.findVoltageNetAtPoint = options.findVoltageNetAtPoint ?? nearestVoltageNet;
  }

  bind() {
    if (this.bindingController) return;
    const realm = this.root.ownerDocument.defaultView;
    const AbortControllerCtor = realm?.AbortController ?? AbortController;
    this.bindingController = new AbortControllerCtor();
    const { signal } = this.bindingController;
    this.root.addEventListener("click", (event) => this.handleClick(event), { signal });
    this.root.addEventListener("change", (event) => this.handleChange(event), { signal });
    this.root.addEventListener("focusin", (event) => this.handleFocusIn(event), { signal });
    this.root.addEventListener("toggle", (event) => {
      const details = event.target as HTMLDetailsElement;
      if (details?.open && details.hasAttribute("data-analysis-model")) typesetSmallSignalLabels(details);
    }, { signal, capture: true });
  }

  destroy() {
    this.bindingController?.abort();
    this.bindingController = null;
    this.cancelPendingCompute();
  }

  beginPick(field: PickField) {
    this.options.prepareNetPick();
    this.pairedVoltagePick = null;
    this.setActiveNetField(field);
    this.options.focusCanvas();
    if (field === "loopProbeId") {
      this.options.setStatus(t("analysis.pickLoopProbe", "Click a current probe on the canvas."));
      return;
    }
    if (field === "sourceId" || field === "currentOutput") {
      const message = analysisChoiceValue(this.root, field)
        ? t("analysis.pickComponent", "Click a source, branch device, or transistor terminal on the canvas.")
        : field === "sourceId"
          ? t("analysis.pickExcitation", "Click the positive test-voltage net, or click an independent source.")
          : t("analysis.pickObservation", "Click the positive output net, or click a device to measure its current.");
      this.options.setStatus(message);
      return;
    }
    this.options.setStatus(`Pick ${analysisPortLabel(field)} by clicking a wire or wire node on the schematic.`);
  }

  clearActivePick() {
    this.setActiveNetField(null);
  }

  hasActivePick() {
    return this.activeNetField !== null;
  }

  hasActiveComponentPick() {
    return this.activeNetField === "sourceId" || this.activeNetField === "currentOutput"
      || this.activeNetField === "loopProbeId" || !!this.pairedVoltagePick;
  }

  pickNet(point: Point, componentId?: string) {
    if (!this.activeNetField) return false;
    const field = this.activeNetField;
    if (field === "loopProbeId") {
      const choices = analysisChoices(this.options.getDocument(), field);
      const picked = componentId ? choices.find(choice => choice.value === componentId) : pickAnalysisChoice(choices, point);
      if (picked) {
        this.loopProbeId = picked.value;
        this.cancelPendingCompute();
        this.updateChoices();
        this.options.persistWorkspaceState();
      } else this.options.setStatus(t("analysis.pickLoopProbe", "Click a current probe on the canvas."));
      return true;
    }
    if (field === "sourceId" || field === "currentOutput") {
      const componentMode = !!analysisChoiceValue(this.root, field);
      const choices = componentId || componentMode ? analysisChoices(this.options.getDocument(), field) : [];
      const picked = pickAnalysisChoice(componentId ? choices.filter(choice => choice.component.id === componentId) : choices, point);
      if (picked) {
        setAnalysisChoice(this.root, field, picked.value);
        this.cancelPendingCompute();
        this.updateChoices();
        this.setActiveNetField(null);
        this.options.persistWorkspaceState();
      } else if (componentMode) {
        this.options.setStatus(t("analysis.noComponent", "No compatible device at this location."));
      } else {
        const positive = this.findVoltageNetAtPoint(this.options.getDocument(), point)?.net;
        if (!positive) {
          this.options.setStatus(t("analysis.noVoltageNet", "Click a wire or junction to pick a voltage net."));
          return true;
        }
        this.pairedVoltagePick = { choice: field, positive };
        this.setActiveNetField(field === "sourceId" ? "inputN" : "outputN");
        this.options.setStatus(t("analysis.pickNegative", "Positive net: {net}. Click the negative net.").replace("{net}", positive));
      }
      return true;
    }
    const picked = this.findVoltageNetAtPoint(this.options.getDocument(), point);
    if (!picked) {
      this.options.setStatus(`No wire node near click for ${analysisPortLabel(field)}. Voltage picks use wires, not component pins.`);
      return true;
    }
    const pair = this.pairedVoltagePick;
    if (pair) {
      if (pair.choice === "sourceId" && pair.positive === picked.net) {
        this.options.setStatus(t("analysis.pickDifferentInput", "Choose a different net for the negative test-voltage terminal."));
        return true;
      }
      trySetAnalysisPortValue(this.root, pair.choice === "sourceId" ? "inputP" : "outputP", pair.positive);
      trySetAnalysisPortValue(this.root, field, picked.net);
      this.cancelPendingCompute();
      this.options.setStatus(t("analysis.pairPicked", "Voltage port selected: {nets}.").replace("{nets}", pair.positive + " / " + picked.net));
      this.options.persistWorkspaceState();
      return true;
    }
    if (trySetAnalysisPortValue(this.root, field, picked.net)) {
      this.cancelPendingCompute();
      this.options.setStatus(`${analysisPortLabel(field)} set to ${picked.net}.`);
      this.setActiveNetField(null);
      this.options.persistWorkspaceState();
    }
    return true;
  }

  refreshNetSelectors(
    netlist: ExtractedNetlist = extractNetlist(this.options.getDocument()),
    requestedSelection: AnalysisPortSelection = this.selection()
  ) {
    this.refreshNetSelectorsFromNames(netlist.nets.keys(), requestedSelection);
    this.renderDiagnostics(netlist.diagnostics);
  }

  refreshNetSelectorsFromNames(
    nets: Iterable<string>,
    requestedSelection: AnalysisPortSelection = this.selection()
  ) {
    this.currentNetNames = sortAnalysisNets(nets);
    const selection = normalizeAnalysisPortSelection(requestedSelection, this.currentNetNames);
    renderAnalysisPortOptions(this.root, this.currentNetNames, selection);
    this.updateChoices(requestedSelection, true);
  }

  selection(): AnalysisPortSelection {
    const selection = readAnalysisPortSelection(this.root);
    const sourceId = analysisChoiceValue(this.root, "sourceId");
    const currentOutput = analysisChoiceValue(this.root, "currentOutput");
    if (sourceId) selection.sourceId = sourceId;
    if (currentOutput) selection.currentOutput = currentOutput;
    if (Object.keys(this.smallSignal).length) selection.smallSignal = this.smallSignal;
    if (this.mode !== "normal") selection.mode = this.mode;
    if (this.loopProbeId) selection.loopProbeId = this.loopProbeId;
    if (this.loopExcitation === "common") selection.loopExcitation = this.loopExcitation;
    return selection;
  }

  refreshLanguage() {
    renderAnalysisPortOptions(this.root, this.currentNetNames, this.selection());
    this.updateChoices(this.selection(), true);
    setAnalysisBusy(this.root, this.busy);
    this.renderDiagnostics(this.diagnostics, this.diagnosticTargets);
    if (this.transferResult) renderAnalysisResultOutput(this.root, this.transferResult, "transfer");
  }

  setSelection(selection: AnalysisPortSelection) {
    const normalized = normalizeAnalysisPortSelection(selection, this.currentNetNames);
    ANALYSIS_PORT_FIELDS.forEach((key) => {
      trySetAnalysisPortValue(this.root, key, normalized[key]);
    });
    this.smallSignal = selection.smallSignal ?? {};
    this.mode = selection.mode ?? "normal";
    this.loopProbeId = selection.loopProbeId ?? "";
    this.loopExcitation = selection.loopExcitation ?? "differential";
    this.updateChoices(selection, true);
  }

  cancelPendingCompute() {
    this.analysisRunId += 1;
    this.workerClient.cancel?.();
    this.clearActivePick();
    this.transferResult = undefined;
    this.setBusy(false);
    this.clearOutputs();
    this.renderDiagnostics([]);
  }

  async compute(quantity: AnalysisQuantity = "all") {
    const runId = ++this.analysisRunId;
    this.clearActivePick();
    this.setBusy(true);
    if (quantity === "transfer" || quantity === "all") this.transferResult = undefined;
    clearAnalysisOutputs(this.root, quantity);
    this.renderDiagnostics(["Solving symbolic MNA equations..."]);

    try {
      const document = cloneSchematicDocument(this.options.getDocument());
      const selection = this.selection();
      const sweep = this.mode === "loop" ? readAnalysisLoopSweep(this.root) : undefined;
      const frequencyHz = this.mode === "normal" ? readAnalysisFrequency(this.root) : undefined;
      const payload: SchematicAnalysisWorkerPayload = this.mode === "differential" ? { document, differential: selection }
        : this.mode === "loop" ? { document, probeLoop: {
          probeId: this.loopProbeId, excitation: this.loopExcitation, smallSignal: selection.smallSignal
        }, ...(sweep ? { sweep } : {}) } : { document, selection,
          ...(quantity === "all" ? {} : { quantity }), ...(frequencyHz !== undefined ? { frequencyHz } : {}) };
      const result = await this.workerClient.run(runId, payload);
      if (runId !== this.analysisRunId) return;
      this.renderResult(result, quantity);
    } catch (error) {
      if (runId !== this.analysisRunId) return;
      this.renderResult({
        ok: false,
        diagnostics: [error instanceof Error ? error.message : "Symbolic analysis failed."]
      }, quantity);
    } finally {
      if (runId === this.analysisRunId) this.setBusy(false);
    }
  }

  private handleClick(event: Event) {
    const target = event.target as HTMLElement | null;
    const mode = target?.closest<HTMLButtonElement>("[data-analysis-set-mode]")?.dataset.analysisSetMode;
    if (mode === "normal" || mode === "differential" || mode === "loop") {
      if (mode !== this.mode) {
        this.mode = mode;
        if (mode === "loop") {
          const selected = this.options.getSelectedComponentId?.();
          if (selected && analysisChoices(this.options.getDocument(), "loopProbeId").some(choice => choice.value === selected)) {
            this.loopProbeId = selected;
          }
        }
        this.cancelPendingCompute();
        this.updateChoices();
        this.options.persistWorkspaceState();
      }
      return;
    }
    const pickButton = target?.closest<HTMLButtonElement>("[data-pick-net]");
    if (pickButton) {
      const value = pickButton.dataset.pickNet;
      const field = value === "sourceId" || value === "currentOutput" || value === "loopProbeId" ? value : parseAnalysisPortField(value);
      if (field) this.beginPick(field);
      return;
    }

    const button = target?.closest<HTMLButtonElement>("[data-analysis]");
    if (button?.dataset.analysis === "compute") void this.compute("transfer");
    if (button?.dataset.analysis === "zin") void this.compute("zin");
    if (button?.dataset.analysis === "zout") void this.compute("zout");
    if (button?.dataset.analysis === "cancel") {
      this.analysisRunId += 1;
      this.workerClient.cancel?.();
      this.setBusy(false);
      this.renderDiagnostics(["Symbolic analysis canceled."]);
    }
    const locate = target?.closest<HTMLButtonElement>("[data-analysis-locate]");
    if (locate?.dataset.analysisLocate) this.options.locateComponent?.(locate.dataset.analysisLocate);
  }

  private handleChange(event: Event) {
    const target = event.target as HTMLElement | null;
    if (target?.closest("[data-analysis-sweep-enabled], [data-analysis-sweep-field], [data-analysis-frequency]")) {
      this.cancelPendingCompute();
      return;
    }
    const excitation = target?.closest<HTMLSelectElement>("[data-analysis-loop-excitation]");
    if (excitation) this.loopExcitation = excitation.value === "common" ? "common" : "differential";
    const loopProbe = target?.closest<HTMLSelectElement>("[data-analysis-choice=loopProbeId]");
    if (loopProbe) this.loopProbeId = loopProbe.value;
    const select = target?.closest<HTMLSelectElement>("[data-net-select]");
    if (select || excitation || target?.closest("[data-analysis-choice], [data-differential-input-kind], [data-differential-source]")) {
      this.cancelPendingCompute();
      this.updateChoices();
      this.options.persistWorkspaceState();
    }
    const device = this.root.querySelector<HTMLSelectElement>("[data-analysis-model-device]")?.value;
    if (target?.closest("[data-analysis-model-device]")) this.updateChoices(this.selection(), true);
    const input = target?.closest<HTMLInputElement>("[data-analysis-parameter-toggle], [data-analysis-parameter-value]");
    if (device && input) {
      const parameter = input.dataset.analysisParameterToggle ?? input.dataset.analysisParameterValue!;
      const existing = this.smallSignal[device] ?? {};
      const value = input.type === "checkbox" ? (input.checked ? "" : "off") : input.value;
      this.smallSignal = { ...this.smallSignal, [device]: { ...existing, [parameter]: value } };
      this.cancelPendingCompute();
      if (input.type === "checkbox") this.updateChoices(this.selection(), true);
      this.options.persistWorkspaceState();
    }
  }

  private handleFocusIn(event: Event) {
    const target = event.target as HTMLElement | null;
    const select = target?.closest<HTMLSelectElement>("[data-net-select]");
    const field = parseAnalysisPortField(select?.dataset.netSelect);
    if (field) {
      this.pairedVoltagePick = null;
      this.refreshNetSelectors();
      this.setActiveNetField(field);
    }
  }

  private setActiveNetField(field: PickField | null) {
    const wasPicking = this.hasActivePick();
    this.activeNetField = field;
    if (!field) this.pairedVoltagePick = null;
    setActiveAnalysisPortPick(this.root, field, this.pairedVoltagePick?.choice);
    if (wasPicking !== this.hasActivePick()) this.options.onActivePickChange?.();
  }

  private updateChoices(selection = this.selection(), renderModels = false) {
    if (!this.root.querySelector("[data-analysis-choice]")) return;
    const document = this.options.getDocument();
    renderAnalysisChoices(this.root, document, selection);
    renderAnalysisMode(this.root, document, selection);
    if (renderModels) renderSmallSignalSettings(this.root, document, selection);
    setAnalysisBusy(this.root, this.busy);
  }

  private renderResult(result: AnalysisResult, quantity: AnalysisQuantity) {
    if (result.ok && (result.transferTex !== undefined || result.differentialResults)) this.transferResult = result;
    this.renderDiagnostics(result.diagnostics, result.targets);
    renderAnalysisResultOutput(this.root, result, quantity);
  }

  private clearOutputs() {
    clearAnalysisOutputs(this.root);
  }

  private setBusy(busy: boolean) {
    this.busy = busy;
    setAnalysisBusy(this.root, busy);
  }

  private renderDiagnostics(diagnostics: readonly string[], targets: string[] = []) {
    this.diagnostics = diagnostics;
    this.diagnosticTargets = targets;
    renderAnalysisDiagnostics(this.root, diagnostics);
    const panel = this.root.querySelector("[data-analysis-diagnostics]");
    for (const id of this.diagnosticTargets) {
      if (!panel || !this.options.locateComponent) break;
      const button = panel.ownerDocument.createElement("button");
      button.type = "button";
      button.dataset.analysisLocate = id;
      button.textContent = t("analysis.locate", "Locate component");
      panel.append(button);
    }
  }
}

function parseAnalysisPortField(value: string | undefined): AnalysisPortField | null {
  return ANALYSIS_PORT_FIELDS.includes(value as AnalysisPortField) ? (value as AnalysisPortField) : null;
}
