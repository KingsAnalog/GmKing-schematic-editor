import nerdamer from "nerdamer/all";
import type {
  AnalysisFrequencyResponse,
  AnalysisFrequencySweep,
  AnalysisSweepSample,
  AnalysisTransferSummary
} from "../types";
import { validateFrequencySweepRange, type FrequencySweepOptions } from "./loopSweepOptions";

export type Complex = { re: number; im: number };

const add = (left: Complex, right: Complex): Complex => ({ re: left.re + right.re, im: left.im + right.im });
const sub = (left: Complex, right: Complex): Complex => ({ re: left.re - right.re, im: left.im - right.im });
const mul = (left: Complex, right: Complex): Complex => ({
  re: left.re * right.re - left.im * right.im,
  im: left.re * right.im + left.im * right.re
});
const div = (left: Complex, right: Complex): Complex => {
  const denominator = right.re * right.re + right.im * right.im;
  if (!denominator) throw new Error("The transfer function is undefined at this frequency.");
  return {
    re: (left.re * right.re + left.im * right.im) / denominator,
    im: (left.im * right.re - left.re * right.im) / denominator
  };
};
const exp = (value: Complex): Complex => {
  const magnitude = Math.exp(value.re);
  return { re: magnitude * Math.cos(value.im), im: magnitude * Math.sin(value.im) };
};
const log = (value: Complex): Complex => ({
  re: Math.log(Math.hypot(value.re, value.im)),
  im: Math.atan2(value.im, value.re)
});
const magnitude = (value: Complex) => Math.hypot(value.re, value.im);
const power = (base: Complex, exponent: Complex): Complex => {
  if (exponent.im === 0 && Number.isInteger(exponent.re) && Math.abs(exponent.re) <= 4096) {
    let result: Complex = { re: 1, im: 0 };
    let factor = base;
    let remaining = Math.abs(exponent.re);
    while (remaining > 0) {
      if (remaining % 2 === 1) result = mul(result, factor);
      factor = mul(factor, factor);
      remaining = Math.floor(remaining / 2);
    }
    return exponent.re < 0 ? div({ re: 1, im: 0 }, result) : result;
  }
  if (base.re === 0 && base.im === 0) return { re: 0, im: 0 };
  const root = log(base);
  return exp({ re: exponent.re * root.re - exponent.im * root.im, im: exponent.re * root.im + exponent.im * root.re });
};
const sqrt = (value: Complex): Complex => power(value, { re: 0.5, im: 0 });
const sin = (value: Complex): Complex => {
  const positive = exp({ re: -value.im, im: value.re });
  const negative = exp({ re: value.im, im: -value.re });
  return {
    re: (positive.re - negative.re) / 2,
    im: (positive.im - negative.im) / 2
  };
};
const cos = (value: Complex): Complex => {
  const positive = exp({ re: -value.im, im: value.re });
  const negative = exp({ re: value.im, im: -value.re });
  return {
    re: (positive.re + negative.re) / 2,
    im: (positive.im + negative.im) / 2
  };
};
const tan = (value: Complex): Complex => div(sin(value), cos(value));

type Evaluator = (sValue: Complex) => Complex;

export type DelayAnalysis =
  | { kind: "none" }
  | { kind: "known"; slope: number }
  | { kind: "unknown"; reason: "nonlinear" | "nonuniform" };

interface ParsedExpression {
  evaluate: Evaluator;
  delay: DelayAnalysis;
  eulerBase?: boolean;
}

const noDelay: DelayAnalysis = { kind: "none" };

function knownDelay(slope: number): DelayAnalysis {
  return slope === 0 ? noDelay : { kind: "known", slope };
}

function unknownDelay(reason: "nonlinear" | "nonuniform"): DelayAnalysis {
  return { kind: "unknown", reason };
}

function sameSlope(left: number, right: number) {
  return Math.abs(left - right) <= 1e-12 * Math.max(1e-15, Math.abs(left), Math.abs(right));
}

function sumDelay(left: DelayAnalysis, right: DelayAnalysis): DelayAnalysis {
  if (left.kind === "unknown") return left;
  if (right.kind === "unknown") return right;
  if (left.kind === "none" && right.kind === "none") return noDelay;
  if (left.kind === "none" || right.kind === "none") return unknownDelay("nonuniform");
  if (!sameSlope(left.slope, right.slope)) return unknownDelay("nonuniform");
  return knownDelay((left.slope + right.slope) / 2);
}

function productDelay(left: DelayAnalysis, right: DelayAnalysis, rightSign = 1): DelayAnalysis {
  if (left.kind === "unknown") return left;
  if (right.kind === "unknown") return right;
  const leftSlope = left.kind === "known" ? left.slope : 0;
  const rightSlope = right.kind === "known" ? right.slope : 0;
  return knownDelay(leftSlope + rightSign * rightSlope);
}

function closeComplex(left: Complex, right: Complex) {
  const scale = Math.max(1, magnitude(left), magnitude(right));
  return magnitude(sub(left, right)) <= 1e-10 * scale;
}

function affineInS(evaluate: Evaluator) {
  try {
    const one = evaluate({ re: 1, im: 0 });
    const two = evaluate({ re: 2, im: 0 });
    const slope = sub(two, one);
    const constant = sub(one, slope);
    for (const s of [
      { re: 3, im: 0 }, { re: 1, im: 1 }, { re: 1, im: -1 },
      { re: -1, im: 0 }, { re: 0.5, im: -0.3 }
    ]) {
      const expected = add(constant, mul(slope, s));
      if (!closeComplex(evaluate(s), expected)) return null;
    }
    return { slope, constant };
  } catch {
    return null;
  }
}

function exponentialDelay(argument: Evaluator): DelayAnalysis {
  const affine = affineInS(argument);
  if (!affine) return unknownDelay("nonlinear");
  const slope = affine.slope;
  if (!Number.isFinite(slope.re) || !Number.isFinite(slope.im)) return unknownDelay("nonlinear");
  if (Math.abs(slope.im) > 1e-12 * Math.max(1, Math.abs(slope.re))) return unknownDelay("nonlinear");
  return knownDelay(slope.re);
}

function transformedDelay(argument: DelayAnalysis): DelayAnalysis {
  if (argument.kind === "none") return noDelay;
  if (argument.kind === "unknown") return argument;
  return unknownDelay("nonlinear");
}

class ComplexExpressionParser {
  private index = 0;

  constructor(private readonly text: string, private readonly parameters: Record<string, number>) {}

  parse(): ParsedExpression {
    const value = this.parseSum();
    this.skipSpaces();
    if (this.index !== this.text.length) throw new Error("Unexpected text in the frequency response expression.");
    return value;
  }

  private skipSpaces() {
    while (/\s/.test(this.text[this.index] ?? "")) this.index += 1;
  }

  private peek() {
    this.skipSpaces();
    return this.text[this.index] ?? "";
  }

  private consume(expected: string) {
    if (this.peek() !== expected) return false;
    this.index += 1;
    return true;
  }

  private parseSum(): ParsedExpression {
    let value = this.parseTerm();
    for (;;) {
      if (this.consume("+")) {
        const left = value;
        const right = this.parseTerm();
        value = {
          evaluate: s => add(left.evaluate(s), right.evaluate(s)),
          delay: sumDelay(left.delay, right.delay)
        };
      } else if (this.consume("-")) {
        const left = value;
        const right = this.parseTerm();
        value = {
          evaluate: s => sub(left.evaluate(s), right.evaluate(s)),
          delay: sumDelay(left.delay, right.delay)
        };
      } else return value;
    }
  }

  private parseTerm(): ParsedExpression {
    let value = this.parseUnary();
    for (;;) {
      if (this.consume("*")) {
        const left = value;
        const right = this.parseUnary();
        value = {
          evaluate: s => mul(left.evaluate(s), right.evaluate(s)),
          delay: productDelay(left.delay, right.delay)
        };
      } else if (this.consume("/")) {
        const left = value;
        const right = this.parseUnary();
        value = {
          evaluate: s => div(left.evaluate(s), right.evaluate(s)),
          delay: productDelay(left.delay, right.delay, -1)
        };
      } else return value;
    }
  }

  private parseUnary(): ParsedExpression {
    if (this.consume("+")) return this.parseUnary();
    if (this.consume("-")) {
      const value = this.parseUnary();
      return {
        evaluate: s => {
          const argument = value.evaluate(s);
          return { re: -argument.re, im: -argument.im };
        },
        delay: value.delay
      };
    }
    return this.parsePower();
  }

  private parsePower(): ParsedExpression {
    let value = this.parsePrimary();
    if (this.consume("^")) {
      const base = value;
      const exponent = this.parseUnary();
      const evaluate: Evaluator = s => power(base.evaluate(s), exponent.evaluate(s));
      let delay: DelayAnalysis;
      if (base.eulerBase) {
        delay = exponentialDelay(exponent.evaluate);
      } else if (base.delay.kind === "unknown") {
        delay = base.delay;
      } else if (exponent.delay.kind === "unknown") {
        delay = exponent.delay;
      } else if (base.delay.kind === "known") {
        const exponentAffine = affineInS(exponent.evaluate);
        if (!exponentAffine) {
          delay = unknownDelay("nonlinear");
        } else if (Math.abs(exponentAffine.slope.re) > 1e-12 || Math.abs(exponentAffine.slope.im) > 1e-12
          || Math.abs(exponentAffine.constant.im) > 1e-12) {
          delay = unknownDelay("nonlinear");
        } else {
          delay = knownDelay(base.delay.slope * exponentAffine.constant.re);
        }
      } else {
        const exponentAffine = affineInS(exponent.evaluate);
        if (!exponentAffine) delay = unknownDelay("nonlinear");
        else if (Math.abs(exponentAffine.slope.re) > 1e-12 || Math.abs(exponentAffine.slope.im) > 1e-12
          || Math.abs(exponentAffine.constant.im) > 1e-12) {
          delay = unknownDelay("nonlinear");
        } else delay = noDelay;
      }
      value = { evaluate, delay };
    }
    return value;
  }

  private parsePrimary(): ParsedExpression {
    this.skipSpaces();
    const char = this.text[this.index] ?? "";
    if (char === "(") {
      this.index += 1;
      const value = this.parseSum();
      if (!this.consume(")")) throw new Error("Unmatched parenthesis in the frequency response expression.");
      return value;
    }
    if (/[0-9.]/.test(char)) {
      const match = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(this.text.slice(this.index));
      if (!match) throw new Error("Invalid number in the frequency response expression.");
      this.index += match[0].length;
      const constant: Complex = { re: Number(match[0]), im: 0 };
      return { evaluate: () => constant, delay: noDelay };
    }
    if (/[A-Za-z_]/.test(char)) {
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(this.text.slice(this.index));
      if (!match) throw new Error("Invalid symbol in the frequency response expression.");
      this.index += match[0].length;
      const name = match[0];
      if (this.consume("(")) {
        const argument = this.parseSum();
        if (!this.consume(")")) throw new Error("Unmatched function call in the frequency response expression.");
        const delay = name === "exp"
          ? exponentialDelay(argument.evaluate) : transformedDelay(argument.delay);
        if (name === "sqrt") return { evaluate: s => sqrt(argument.evaluate(s)), delay };
        if (name === "exp") return { evaluate: s => exp(argument.evaluate(s)), delay };
        if (name === "abs") return { evaluate: s => ({ re: magnitude(argument.evaluate(s)), im: 0 }), delay };
        if (name === "sin") return { evaluate: s => sin(argument.evaluate(s)), delay };
        if (name === "cos") return { evaluate: s => cos(argument.evaluate(s)), delay };
        if (name === "tan") return { evaluate: s => tan(argument.evaluate(s)), delay };
        if (name === "log" || name === "ln") return { evaluate: s => log(argument.evaluate(s)), delay };
        throw new Error(`Unsupported function ${name} in the frequency response expression.`);
      }
      if (name === "i") return { evaluate: () => ({ re: 0, im: 1 }), delay: noDelay };
      if (name === "pi") return { evaluate: () => ({ re: Math.PI, im: 0 }), delay: noDelay };
      if (name === "e") return { evaluate: () => ({ re: Math.E, im: 0 }), delay: noDelay, eulerBase: true };
      if (name === "s") return { evaluate: s => s, delay: noDelay };
      if (Object.hasOwn(this.parameters, name)) {
        const value = this.parameters[name];
        if (!Number.isFinite(value)) throw new Error(`The parameter ${name} is not finite.`);
        const constant: Complex = { re: value, im: 0 };
        return { evaluate: () => constant, delay: noDelay };
      }
      throw new Error(`Unexpected symbol ${name} in the frequency response expression.`);
    }
    throw new Error("Invalid frequency response expression.");
  }
}

export interface CompiledComplexExpression {
  evaluate: (frequencyHz: number) => Complex;
  delay: DelayAnalysis;
}

export function compileComplexExpressionAnalysis(
  expression: string,
  parameters: Record<string, number> = {}
): CompiledComplexExpression {
  let variables: string[];
  try {
    variables = nerdamer(expression).variables().filter((name: string) =>
      name !== "s" && name !== "i" && name !== "pi" && name !== "e");
  } catch (error) {
    throw new Error("Could not read the transfer function for frequency evaluation: "
      + (error instanceof Error ? error.message : String(error)));
  }
  const missing = variables.filter((name: string) => !Object.hasOwn(parameters, name));
  if (missing.length) throw new Error(`Supply numeric values for ${missing.join(", ")}.`);
  let parsed: ParsedExpression;
  try {
    parsed = new ComplexExpressionParser(expression, parameters).parse();
  } catch (error) {
    throw new Error("Could not evaluate the transfer function for frequency evaluation: "
      + (error instanceof Error ? error.message : String(error)));
  }
  const evaluate = parsed.evaluate;
  return {
    delay: parsed.delay,
    evaluate: frequencyHz => {
      if (!Number.isFinite(frequencyHz) || frequencyHz <= 0) throw new Error("Enter a positive frequency in Hz.");
      try {
        return evaluate({ re: 0, im: 2 * Math.PI * frequencyHz });
      } catch (error) {
        throw new Error("Could not evaluate the transfer function at this frequency: "
          + (error instanceof Error ? error.message : String(error)));
      }
    }
  };
}

/** Evaluate a transfer expression at s = j2πf. */
export function compileComplexExpression(
  expression: string,
  parameters: Record<string, number> = {}
): (frequencyHz: number) => Complex {
  return compileComplexExpressionAnalysis(expression, parameters).evaluate;
}

export function transferFrequencyResponse(expression: string, frequencyHz: number): AnalysisFrequencyResponse {
  const point = compileComplexExpression(expression)(frequencyHz);
  const gain = magnitude(point);
  if (!Number.isFinite(gain) || !Number.isFinite(point.re) || !Number.isFinite(point.im)) {
    throw new Error("The transfer function has a non-finite value at this frequency.");
  }
  if (gain === 0) throw new Error("The transfer function has zero magnitude at this frequency.");
  return {
    frequencyHz,
    magnitude: gain,
    phaseDeg: Math.atan2(point.im, point.re) * 180 / Math.PI
  };
}

export function numericCoefficients(terms: string[], parameters: Record<string, number>, kind = "sweep") {
  return terms.map(term => {
    const value = nerdamer(term, parameters);
    if (value.variables().length) throw new Error("Supply numeric values for " + value.variables().join(", ") + ".");
    const number = Number(value.evaluate().text());
    if (!Number.isFinite(number)) throw new Error(`A ${kind} coefficient is not finite.`);
    return number;
  });
}

export function evaluateAtImaginaryAxis(coefficients: number[], omega: number) {
  let real = 0;
  let imaginary = 0;
  for (let index = coefficients.length - 1; index >= 0; index -= 1) {
    const nextReal = coefficients[index] - omega * imaginary;
    imaginary = omega * real;
    real = nextReal;
  }
  return { real, imaginary };
}

export function unwrapPhase(phase: number, reference?: number) {
  if (reference === undefined) return phase;
  return phase + 360 * Math.round((reference - phase) / 360);
}

export function frequencyGrid(startHz: number, stopHz: number, points: number) {
  const start = Math.log(startHz);
  const width = Math.log(stopHz) - start;
  return Array.from({ length: points }, (_, index) => Math.exp(start + width * index / (points - 1)));
}

export function failedFrequencySweep(options: FrequencySweepOptions, message: string): AnalysisFrequencySweep {
  return {
    startHz: options.startHz,
    stopHz: options.stopHz,
    points: options.points ?? 512,
    samples: [],
    diagnostics: [message]
  };
}

export function sweepFrequencyResponse(
  summary: AnalysisTransferSummary | undefined,
  expression: string | undefined,
  options: FrequencySweepOptions
): AnalysisFrequencySweep {
  validateFrequencySweepRange(options);
  const points = options.points ?? 512;
  const result: AnalysisFrequencySweep = {
    startHz: options.startHz,
    stopHz: options.stopHz,
    points,
    samples: [],
    diagnostics: []
  };
  const grid = frequencyGrid(options.startHz, options.stopHz, points);
  let evaluateExpression: ((frequencyHz: number) => Complex) | undefined;
  let delayAnalysis: DelayAnalysis = noDelay;
  let numerator: number[] | undefined;
  let denominator: number[] | undefined;
  if (summary) {
    numerator = numericCoefficients(summary.numerator.coefficients, options.parameters);
    denominator = numericCoefficients(summary.denominator.coefficients, options.parameters);
    if (numerator.every(value => value === 0)) {
      result.samples = grid.map(() => null);
      result.diagnostics.push("Zero transfer function in the sweep range.");
      return result;
    }
  } else if (expression !== undefined) {
    if (expression.trim() === "0") {
      result.samples = grid.map(() => null);
      result.diagnostics.push("Zero transfer function in the sweep range.");
      return result;
    }
    const compiled = compileComplexExpressionAnalysis(expression, options.parameters);
    evaluateExpression = compiled.evaluate;
    delayAnalysis = compiled.delay;
  } else {
    throw new Error("A transfer function is required for frequency sweep.");
  }
  if (delayAnalysis.kind === "unknown") {
    result.diagnostics.push(
      "The exact delay phase branch could not be determined reliably; use a denser sweep or a rational approximation."
    );
  }

  let previousResidualPhase: number | undefined;
  let undefinedCount = 0;
  let zeroCount = 0;
  for (const frequencyHz of grid) {
    let point: Complex;
    let undefinedPoint = false;
    try {
      if (numerator && denominator) {
        const omega = 2 * Math.PI * frequencyHz;
        const n = evaluateAtImaginaryAxis(numerator, omega);
        const d = evaluateAtImaginaryAxis(denominator, omega);
        const denominatorMagnitude = Math.hypot(d.real, d.imaginary);
        let denominatorScale = 0;
        for (let index = denominator.length - 1; index >= 0; index -= 1) {
          denominatorScale = Math.abs(denominator[index]) + omega * denominatorScale;
        }
        if (denominatorMagnitude <= 1e-13 * denominatorScale) {
          undefinedPoint = true;
          point = { re: 0, im: 0 };
        } else {
          point = {
            re: (n.real * d.real + n.imaginary * d.imaginary) / (denominatorMagnitude * denominatorMagnitude),
            im: (n.imaginary * d.real - n.real * d.imaginary) / (denominatorMagnitude * denominatorMagnitude)
          };
        }
      } else {
        point = evaluateExpression!(frequencyHz);
      }
    } catch {
      undefinedPoint = true;
      point = { re: 0, im: 0 };
    }
    if (undefinedPoint) {
      undefinedCount += 1;
      result.samples.push(null);
      continue;
    }
    const gain = Math.hypot(point.re, point.im);
    if (!Number.isFinite(gain) || !Number.isFinite(point.re) || !Number.isFinite(point.im)) {
      undefinedCount += 1;
      result.samples.push(null);
      continue;
    }
    if (gain === 0) {
      zeroCount += 1;
      result.samples.push(null);
      continue;
    }
    const rawPhase = Math.atan2(point.im, point.re) * 180 / Math.PI;
    const delayPhaseDeg = delayAnalysis.kind === "known" ? 360 * frequencyHz * delayAnalysis.slope : 0;
    const residualRawPhase = delayAnalysis.kind === "known"
      ? ((rawPhase - delayPhaseDeg + 180) % 360 + 360) % 360 - 180
      : rawPhase;
    const residualPhase = unwrapPhase(residualRawPhase, previousResidualPhase);
    previousResidualPhase = residualPhase;
    const phaseDeg = residualPhase + delayPhaseDeg;
    const sample: AnalysisSweepSample = {
      frequencyHz,
      magnitude: gain,
      magnitudeDb: 20 * Math.log10(gain),
      phaseDeg
    };
    result.samples.push(sample);
  }
  if (undefinedCount + zeroCount > 0) {
    result.diagnostics.push("Some frequencies have zero or undefined gain.");
  }
  return result;
}
