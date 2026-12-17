import { parseEngineeringValue } from "../../shared/engineeringUnits";
import { reservedAnalysisSymbol } from "../../shared/analysisSymbols";

export interface FrequencySweepOptions {
  startHz: number;
  stopHz: number;
  points?: number;
  parameters: Record<string, number>;
}

export type LoopSweepOptions = FrequencySweepOptions;

export function validateFrequencySweepRange(
  { startHz, stopHz, points = 512 }: FrequencySweepOptions,
  label: "loop" | "frequency" = "frequency"
) {
  if (!Number.isFinite(startHz) || !Number.isFinite(stopHz) || startHz <= 0 || stopHz <= startHz) {
    throw new Error(`Choose a valid positive ${label} sweep range.`);
  }
  if (!Number.isInteger(points) || points < 2 || points > 8192) {
    throw new Error(`Enter a ${label} sweep point count between 2 and 8192.`);
  }
}

export function validateLoopSweepRange(options: FrequencySweepOptions) {
  validateFrequencySweepRange(options, "loop");
}

export function parseFrequencySweepOptions(
  start: string,
  stop: string,
  points: string,
  assignments: string,
  label: "loop" | "frequency" = "frequency"
): FrequencySweepOptions {
  const options = {
    startHz: parseEngineeringValue(start, { baseUnit: "Hz" }) ?? NaN,
    stopHz: parseEngineeringValue(stop, { baseUnit: "Hz" }) ?? NaN,
    points: points.trim() ? Number(points) : undefined,
    parameters: {} as Record<string, number>
  };
  validateFrequencySweepRange(options, label);
  for (const entry of assignments.split(/[\r\n,]+/).map(line => line.trim()).filter(Boolean)) {
    const match = /^([a-zA-Z][a-zA-Z0-9_]*)\s*=\s*(.+)$/.exec(entry);
    const name = match?.[1];
    const value = parseEngineeringValue(match?.[2]);
    if (!name || name === "s" || reservedAnalysisSymbol(name) || value === null || !Number.isFinite(value)) {
      throw new Error(`Invalid ${label} sweep parameter: ${entry}. Use NAME=value in SI units.`);
    }
    if (Object.hasOwn(options.parameters, name)) throw new Error(`Duplicate ${label} sweep parameter: ${name}.`);
    options.parameters[name] = value;
  }
  return options;
}

export function parseLoopSweepOptions(start: string, stop: string, points: string, assignments: string): LoopSweepOptions {
  return parseFrequencySweepOptions(start, stop, points, assignments, "loop");
}
