export function reservedAnalysisSymbol(expression: string): string | undefined {
  return /\b(?:e|pi|i|Infinity|NaN)\b/i.exec(expression)?.[0];
}
