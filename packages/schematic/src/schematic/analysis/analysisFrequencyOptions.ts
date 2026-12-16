import { parseEngineeringValue } from "../../shared/engineeringUnits";

export function parseAnalysisFrequency(raw: string): number {
  const value = raw.trim() ? parseEngineeringValue(raw.trim(), { baseUnit: "Hz" }) : null;
  if (value === null || !Number.isFinite(value) || value <= 0) {
    throw new Error("Enter a positive frequency in Hz.");
  }
  return value;
}
