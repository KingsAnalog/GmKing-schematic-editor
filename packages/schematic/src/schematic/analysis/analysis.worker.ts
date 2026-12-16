import { analyzeClosedLoop, analyzeDifferential, analyzeProbeLoop, analyzeSchematic } from "./analysis";
import type { SchematicAnalysisWorkerRequest, SchematicAnalysisWorkerResponse } from "./analysisWorkerClient";
import { sweepLoopResponse } from "./loopFrequencyResponse";
import { failedFrequencySweep, sweepFrequencyResponse } from "./frequencyResponse";
import type { AnalysisResult } from "../types";
import type { FrequencySweepOptions } from "./loopSweepOptions";

function applyFrequencySweep(target: AnalysisResult, options: FrequencySweepOptions) {
  if (!target.transferExpression) {
    target.diagnostics.push("A frequency sweep requires a transfer function.");
    return;
  }
  try {
    target.frequencySweep = sweepFrequencyResponse(target.transferSummary, target.transferExpression, options);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    target.diagnostics.push(message);
    target.frequencySweep = failedFrequencySweep(options, message);
  }
}

self.addEventListener("message", (event: MessageEvent<SchematicAnalysisWorkerRequest>) => {
  const request = event.data;
  const { id, document } = request;
  try {
    const result: SchematicAnalysisWorkerResponse["result"] = "closedLoop" in request
      ? analyzeClosedLoop(document, request.closedLoop)
      : "probeLoop" in request ? analyzeProbeLoop(document, request.probeLoop)
      : "differential" in request ? analyzeDifferential(document, request.differential)
      : analyzeSchematic(document, request.selection, request.quantity,
        "selection" in request ? request.frequencyHz : undefined);
    if ("sweep" in request && request.sweep && result.ok) {
      try {
        if ("probeLoop" in request || "closedLoop" in request) {
          if (!result.transferSummary) throw new Error("A loop sweep requires a rational transfer polynomial.");
          result.loopSweep = sweepLoopResponse(result.transferSummary, request.sweep);
        } else if ("differential" in request) {
          if (!result.differentialResults) throw new Error("A differential sweep requires modal transfer functions.");
          applyFrequencySweep(result.differentialResults.differential, request.sweep);
          applyFrequencySweep(result.differentialResults.common, request.sweep);
        } else {
          applyFrequencySweep(result, request.sweep);
        }
      } catch (error) {
        result.diagnostics.push(error instanceof Error ? error.message : String(error));
      }
    }
    self.postMessage({ id, result } satisfies SchematicAnalysisWorkerResponse);
  } catch (error) {
    self.postMessage({
      id,
      result: {
        ok: false,
        diagnostics: [error instanceof Error ? error.message : "Symbolic analysis failed."]
      }
    } satisfies SchematicAnalysisWorkerResponse);
  }
});

export {};
