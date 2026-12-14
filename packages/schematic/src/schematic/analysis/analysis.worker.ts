import { analyzeClosedLoop, analyzeDifferential, analyzeProbeLoop, analyzeSchematic } from "./analysis";
import type { SchematicAnalysisWorkerRequest, SchematicAnalysisWorkerResponse } from "./analysisWorkerClient";
import { sweepLoopResponse } from "./loopFrequencyResponse";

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
        if (!result.transferSummary) throw new Error("A loop sweep requires a rational transfer polynomial.");
        result.loopSweep = sweepLoopResponse(result.transferSummary, request.sweep);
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
