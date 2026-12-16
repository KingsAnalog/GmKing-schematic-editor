import type { AnalysisTransferSummary, LoopSweep } from "../types";
import { validateLoopSweepRange, type LoopSweepOptions } from "./loopSweepOptions";
import { evaluateAtImaginaryAxis, frequencyGrid, numericCoefficients, unwrapPhase } from "./frequencyResponse";

export function sweepLoopResponse(summary: AnalysisTransferSummary, options: LoopSweepOptions): LoopSweep {
  const { startHz, stopHz, parameters } = options;
  const points = options.points ?? 512;
  validateLoopSweepRange(options);
  const numerator = numericCoefficients(summary.numerator.coefficients, parameters, "loop");
  const denominator = numericCoefficients(summary.denominator.coefficients, parameters, "loop");
  const at = (frequencyHz: number, reference = 0) => {
    const omega = 2 * Math.PI * frequencyHz;
    const n = evaluateAtImaginaryAxis(numerator, omega);
    const d = evaluateAtImaginaryAxis(denominator, omega);
    const gainDb = 20 * (Math.log10(Math.hypot(n.real, n.imaginary)) - Math.log10(Math.hypot(d.real, d.imaginary)));
    const phaseDeg = unwrapPhase((Math.atan2(n.imaginary, n.real) - Math.atan2(d.imaginary, d.real)) * 180 / Math.PI, reference);
    return Number.isFinite(gainDb) && Number.isFinite(phaseDeg) ? { frequencyHz, gainDb, phaseDeg } : null;
  };
  type Sample = NonNullable<ReturnType<typeof at>>;
  const refine = (left: Sample, right: Sample, field: "gainDb" | "phaseDeg", target: number) => {
    for (let step = 0; step < 30; step += 1) {
      const frequency = Math.exp((Math.log(left.frequencyHz) + Math.log(right.frequencyHz)) / 2);
      const middle = at(frequency, (left.phaseDeg + right.phaseDeg) / 2);
      if (!middle) return null;
      if (Math.abs(middle[field] - target) < 1e-8) return middle;
      if ((middle[field] < target) === (left[field] < target)) left = middle;
      else right = middle;
    }
    return right;
  };

  const result: LoopSweep = { startHz, stopHz, samples: [], unityCrossings: [], phaseCrossings: [], diagnostics: [] };
  const crosses = (left: number, right: number, level: number) =>
    (left < level && right >= level) || (left > level && right <= level);
  let previous: Sample | null = null;
  for (const frequency of frequencyGrid(startHz, stopHz, points)) {
    const sample = at(frequency, previous?.phaseDeg);
    result.samples.push(sample);
    if (previous && sample) {
      if (crosses(previous.gainDb, sample.gainDb, 0)) {
        const crossing = refine(previous, sample, "gainDb", 0);
        if (crossing) result.unityCrossings.push({
          frequencyHz: crossing.frequencyHz, phaseMarginDeg: 180 + crossing.phaseDeg
        });
      }
      const minPhase = Math.min(previous.phaseDeg, sample.phaseDeg);
      const maxPhase = Math.max(previous.phaseDeg, sample.phaseDeg);
      for (let level = 180 + 360 * Math.ceil((minPhase - 180) / 360); level <= maxPhase; level += 360) {
        if (!crosses(previous.phaseDeg, sample.phaseDeg, level)) continue;
        const crossing = refine(previous, sample, "phaseDeg", level);
        if (crossing) result.phaseCrossings.push({ frequencyHz: crossing.frequencyHz, gainMarginDb: -crossing.gainDb });
      }
    }
    previous = sample;
  }
  if (result.samples.some(sample => !sample)) result.diagnostics.push("Some frequencies have zero or undefined loop magnitude.");
  if (!result.unityCrossings.length) result.diagnostics.push("No 0 dB crossing found in the sweep range.");
  if (!result.phaseCrossings.length) result.diagnostics.push("No negative-real-axis phase crossing found in the sweep range.");
  if (result.unityCrossings.length > 1 || result.phaseCrossings.length > 1) result.diagnostics.push("Multiple loop crossings found.");
  return result;
}
