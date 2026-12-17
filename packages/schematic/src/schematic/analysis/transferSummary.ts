import nerdamer from "nerdamer/all";
import type { AnalysisPolynomial, AnalysisTransferSummary } from "../types";
import { cancelVerifiedTransferFactors, expandPolynomial } from "./rationalPolynomial";
import { reservedAnalysisSymbol } from "../../shared/analysisSymbols";

const MAX_SUMMARY_EXPRESSION = 6000;
const MAX_NUMERIC_DEGREE = 12;

type Formatter = (expression: string) => string;
type TransferDisplay = AnalysisTransferSummary & { expression: string };
type LinearTerms = [string, string];

export function summarizeTransfer(expression: string, toTeX: Formatter): TransferDisplay | undefined {
  if (expression.length > MAX_SUMMARY_EXPRESSION || reservedAnalysisSymbol(expression)) return;
  try {
    const rational = cancelVerifiedTransferFactors(expression);
    let [numerator, denominator] = cancelNumericFactors(coefficients(rational.numerator), coefficients(rational.denominator));
    if (denominator.every(term => term === "0")) return;
    while (numerator.length > 1 && numerator[0] === "0" && denominator[0] === "0") {
      numerator.shift();
      denominator.shift();
    }
    if (denominator.find(term => term !== "0")?.startsWith("-")) {
      const negate = (coefficient: string) => nerdamer("-(" + coefficient + ")").toString();
      numerator = numerator.map(negate);
      denominator = denominator.map(negate);
    }
    const zeroTransfer = numerator.every(term => term === "0");
    const dc = zeroTransfer ? "0" : denominator[0] === "0" ? null : quotient(numerator[0], denominator[0]);
    const expandedTex = expandedTransferTex(numerator, denominator, dc, toTeX);
    const numeratorFactors = quadraticLinearTerms(numerator);
    const denominatorFactors = quadraticLinearTerms(denominator);
    const normalizedTex = dc && dc !== "0"
      ? normalizedTransfer(numerator, denominator, dc, toTeX, numeratorFactors, denominatorFactors)
      : expandedTex;
    // Keep useful exact factors. Otherwise avoid repeating long DC coefficients.
    const useExpanded = !numeratorFactors && !denominatorFactors && expandedTex.length * 1.2 < normalizedTex.length;
    const highFrequency = zeroTransfer ? "0" : nerdamer("(" + quotient(numerator.at(-1)!, denominator.at(-1)!)
      + ")*s^(" + (numerator.length - denominator.length) + ")").toString();
    return {
      expression: nerdamer("(" + polynomialExpression(numerator) + ")/(" + polynomialExpression(denominator) + ")").toString(),
      numerator: describePolynomial(numerator, toTeX, numeratorFactors),
      denominator: describePolynomial(denominator, toTeX, denominatorFactors),
      dcTex: dc === null ? "\\lim_{s\\to 0}|H(s)|=\\infty" : toTeX(dc),
      highFrequencyTex: toTeX(highFrequency),
      expandedTex,
      compactTex: zeroTransfer ? "0" : useExpanded ? expandedTex : normalizedTex
    };
  } catch {
    // Expressions outside the rational-polynomial model still have an exact raw form.
    return undefined;
  }
}

export function simplifyRational(expression: string): string {
  try {
    const original = nerdamer(expression);
    if (expression.length > 600) return original.toString();
    // Nerdamer's general simplifier can alter signs or approximate numeric fractions.
    const equivalent = (candidate: ReturnType<typeof nerdamer>) => {
      const left = "(" + original.numerator().toString() + ")*(" + candidate.denominator().toString() + ")";
      const right = "(" + candidate.numerator().toString() + ")*(" + original.denominator().toString() + ")";
      return nerdamer("expand((" + left + ")-(" + right + "))").toString() === "0";
    };
    const candidate = nerdamer("simplify(" + original.toString() + ")");
    if (equivalent(candidate)) return candidate.toString();
    const rational = nerdamer("rationalize(" + original.toString() + ")");
    return equivalent(rational) ? rational.toString() : original.toString();
  } catch {
    return expression;
  }
}

function coefficients(expression: string): string[] {
  const terms = nerdamer("coeffs(expand(" + expression + "),s)").symbol.elements;
  if (!terms) throw new Error("Expected a polynomial in s.");
  const result = terms.map((term: unknown) => String(term));
  if (result.some((term: string) => nerdamer(term).variables().includes("s"))) throw new Error("Expected coefficients independent of s.");
  return result;
}

function polynomialExpression(terms: string[]) {
  return terms.flatMap((term, degree) => term === "0" ? [] : [degree ? "(" + term + ")*s^" + degree : term]).join("+") || "0";
}

function cancelNumericFactors(numerator: string[], denominator: string[]): [string[], string[]] {
  if (numerator.length < 2 || denominator.length < 2
    || Math.max(numerator.length, denominator.length) > MAX_NUMERIC_DEGREE + 1
    || [...numerator, ...denominator].some(term => !/^-?\d+(?:\/\d+)?$/.test(term))) {
    return [numerator, denominator];
  }
  // Work over exact rational coefficients. Converting roots to floats before
  // cancellation would also remove physically distinct, closely spaced roots.
  let previous = denominator;
  let current = numerator;
  while (current.length > 1) {
    const { remainder } = divideNumericPolynomial(previous, current);
    if (!remainder.length) {
      return [divideNumericPolynomial(numerator, current).quotient, divideNumericPolynomial(denominator, current).quotient];
    }
    [previous, current] = [current, remainder];
  }
  return [numerator, denominator];
}

function divideNumericPolynomial(dividend: string[], divisor: string[]) {
  const remainder = dividend.slice();
  const quotient = Array.from({ length: Math.max(0, dividend.length - divisor.length + 1) }, () => "0");
  while (remainder.length >= divisor.length) {
    const offset = remainder.length - divisor.length;
    const ratio = nerdamer("(" + remainder.pop() + ")/(" + divisor.at(-1) + ")").toString();
    quotient[offset] = ratio;
    for (let index = 0; index < divisor.length - 1; index += 1) {
      remainder[index + offset] = nerdamer("(" + remainder[index + offset] + ")-(" + ratio + ")*(" + divisor[index] + ")").toString();
    }
    while (remainder.at(-1) === "0") remainder.pop();
  }
  return { quotient, remainder };
}

function quotient(numerator: string, denominator: string) {
  if (numerator.length + denominator.length <= 500 && /[a-zA-Z]/.test(numerator + denominator)) {
    try {
      const [first] = expandedAddends(numerator);
      for (const term of expandedAddends(denominator).slice(0, 8)) {
        const ratio = nerdamer("(" + first + ")/(" + term + ")").toString();
        if (expandPolynomial("(" + ratio + ")*(" + denominator + ")-(" + numerator + ")") === "0") return ratio;
      }
    } catch {
      // Leave ratios that cannot be verified to the regular formatter.
    }
  }
  const factor = (expression: string): string => {
    if (expression.length > 350 || !/[a-zA-Z]/.test(expression)) return expression;
    try {
      const candidate = nerdamer("factor(" + expression + ")").toString();
      return expandPolynomial("(" + candidate + ")-(" + expression + ")") === "0" ? candidate : expression;
    } catch {
      return expression;
    }
  };
  return nerdamer(simplifyRational("(" + factor(numerator) + ")/(" + factor(denominator) + ")")).toString();
}

function expandedAddends(expression: string): string[] {
  const expanded = nerdamer("expand(" + expression + ")").symbol;
  const groups = nerdamer.getCore().groups;
  if (expanded.group !== groups.CP && expanded.group !== groups.PL) return [expanded.toString()];
  const coefficient = expanded.multiplier.toString();
  return Object.values(expanded.symbols).map(term => nerdamer("(" + coefficient + ")*(" + term + ")").toString());
}

function polynomialTex(coefficients: string[], toTeX: Formatter) {
  const terms = coefficients.flatMap((coefficient, degree) => {
    if (coefficient === "0") return [];
    if (!degree) return [toTeX(coefficient)];
    const power = degree === 1 ? "s" : "s^" + degree;
    return [toTeX("(" + coefficient + ")*" + power)];
  });
  return terms.join(" + ").replace(/ \+ -/g, " - ") || "0";
}

function expandedTransferTex(numerator: string[], denominator: string[], dc: string | null, toTeX: Formatter) {
  if (denominator.length === 1 && denominator[0] === "1") return polynomialTex(numerator, toTeX);
  if (numerator.length === 1 && denominator.length === 1) return dc === null ? "\\infty" : toTeX(dc);
  return "\\frac{" + polynomialTex(numerator, toTeX) + "}{" + polynomialTex(denominator, toTeX) + "}";
}

function normalizedTransfer(numerator: string[], denominator: string[], dc: string, toTeX: Formatter,
  numeratorFactors?: LinearTerms, denominatorFactors?: LinearTerms) {
  const normalize = (polynomial: string[], factors?: LinearTerms) => {
    const constant = polynomial[0];
    if (factors) {
      const displayed = factors.map(term => "\\left(" + polynomialTex(["1", quotient(term, constant)], toTeX) + "\\right)");
      const grouped = new Map<string, number>();
      displayed.forEach(term => grouped.set(term, (grouped.get(term) ?? 0) + 1));
      return Array.from(grouped, ([term, count]) => count === 1 ? term : term + "^{" + count + "}").join("");
    }
    return polynomialTex(polynomial.map((term, degree) => degree ? quotient(term, constant) : "1"), toTeX);
  };
  const gain = toTeX(dc);
  if (numerator.length === 1 && denominator.length === 1) return gain;
  if (denominator.length === 1) {
    const normalized = normalize(numerator, numeratorFactors);
    return gain === "1" ? normalized : gain + "\\left(" + normalized + "\\right)";
  }
  return (gain === "1" ? "" : gain + "\\,") + "\\frac{" + normalize(numerator, numeratorFactors)
    + "}{" + normalize(denominator, denominatorFactors) + "}";
}

function quadraticLinearTerms(polynomial: string[]): LinearTerms | undefined {
  if (polynomial.length !== 3 || polynomial[0] === "0" || polynomial.join("").length > 500) return;
  try {
    const [constant, linear, quadratic] = polynomial;
    const product = expandPolynomial("(" + constant + ")*(" + quadratic + ")");
    const verified = (a: string, b: string) => expandPolynomial("(" + a + ")*(" + b + ")-(" + product + ")") === "0";
    const half = nerdamer("(" + linear + ")/2").toString();
    if (verified(half, half)) return [half, half];
    if (polynomial.every(term => /^-?\d+(?:\/\d+)?$/.test(term))) {
      const discriminant = nerdamer("(" + linear + ")^2-4*(" + product + ")").toString();
      if (discriminant.startsWith("-")) return;
      const root = nerdamer("sqrt(" + discriminant + ")").toString();
      if (!/^\d+(?:\/\d+)?$/.test(root)
        || nerdamer("(" + root + ")^2-(" + discriminant + ")").toString() !== "0") return;
      const a = nerdamer("((" + linear + ")-(" + root + "))/2").toString();
      const b = nerdamer("(" + linear + ")-(" + a + ")").toString();
      if (verified(a, b)) return [a, b];
      return;
    }

    // Test exact two-factor decompositions of the linear coefficient.
    const terms = expandedAddends(linear);
    if (terms.length < 2 || terms.length > 7) return;
    const selectSum = (mask: number) => nerdamer(terms.filter((_term, i) => mask & (1 << i)).join("+")).toString();
    const full = (1 << terms.length) - 1;
    for (let mask = 1; mask < full; mask += 2) {
      const a = selectSum(mask);
      const b = selectSum(full ^ mask);
      if (verified(a, b)) return [a, b];
    }
  } catch {
    // The quadratic root formula still applies if factor verification fails.
  }
}

function describePolynomial(coefficients: string[], toTeX: Formatter, factors?: LinearTerms): AnalysisPolynomial {
  const trailing = coefficients.findIndex(term => term !== "0");
  if (trailing < 0) return { coefficients };
  const terms = coefficients.slice(trailing);
  const rootsTex = Array.from({ length: trailing }, () => "0");
  let rootCoefficientsTex: string | undefined;
  if (terms.length === 2) rootsTex.push(toTeX(quotient("-(" + terms[0] + ")", terms[1])));
  if (terms.length === 3) {
    if (factors) {
      rootsTex.push(...factors.map(term => toTeX(quotient("-(" + terms[0] + ")", term))));
    } else if (terms[1] === "0" && terms[0] === "1" && nerdamer(terms[2]).variables().length) {
      rootsTex.push("\\pm\\frac{j}{\\sqrt{" + toTeX(terms[2]) + "}}");
    } else {
      const [c, b, a] = terms.map(toTeX);
      if (!terms.every(term => /^-?\d+(?:\/\d+)?$/.test(term))) {
        rootsTex.push("\\frac{-a_1\\pm\\sqrt{a_1^2-4a_2a_0}}{2a_2}");
        rootCoefficientsTex = "\\begin{aligned}a_0&=" + c + "\\\\a_1&=" + b + "\\\\a_2&=" + a + "\\end{aligned}";
      } else {
        rootsTex.push("\\frac{-\\left(" + b + "\\right)\\pm\\sqrt{\\left(" + b + "\\right)^2-4\\left(" + a + "\\right)\\left(" + c + "\\right)}}{2\\left(" + a + "\\right)}");
      }
    }
  }
  const numericRoots = findNumericRoots(terms);
  if (numericRoots) numericRoots.unshift(...Array.from({ length: trailing }, () => ({ real: 0, imaginary: 0 })));
  return { coefficients, rootsTex: terms.length <= 3 ? rootsTex : undefined, rootCoefficientsTex, numericRoots };
}

function findNumericRoots(terms: string[]): AnalysisPolynomial["numericRoots"] {
  const degree = terms.length - 1;
  if (!degree) return [];
  if (degree > MAX_NUMERIC_DEGREE || terms.some(term => nerdamer(term).variables().length)) return;
  try {
    const values = terms.map(term => Number(nerdamer(term).evaluate().valueOf()));
    if (values.some(value => !Number.isFinite(value))) return;
    // Rescale s to balance the endpoint coefficients before solving, then check the residual.
    const scale = Math.exp((Math.log(Math.abs(values[0])) - Math.log(Math.abs(values[degree]))) / degree);
    const scaled = values.map((value, index) => value * scale ** index / values[0]);
    if (scaled.some(value => !Number.isFinite(value))) return;
    const expression = scaled.map((value, index) => "(" + value + ")*s^" + index).join("+");
    const roots = nerdamer("roots(expand(" + expression + "))").symbol.elements;
    if (roots?.length !== degree) return;
    const pairs = roots.map((root: unknown) => {
      const real = Number(nerdamer("realpart(" + root + ")").evaluate().text());
      const imaginary = Number(nerdamer("imagpart(" + root + ")").evaluate().text());
      let residualReal = 0, residualImaginary = 0, bound = 0;
      const magnitude = Math.hypot(real, imaginary);
      for (const coefficient of scaled.slice().reverse()) {
        const nextReal = residualReal * real - residualImaginary * imaginary + coefficient;
        residualImaginary = residualReal * imaginary + residualImaginary * real;
        residualReal = nextReal;
        bound = bound * magnitude + Math.abs(coefficient);
      }
      if (!(Math.hypot(residualReal, residualImaginary) <= 1e-7 * bound)) throw new Error("Inaccurate root.");
      return { real: real * scale, imaginary: imaginary * scale };
    });
    return pairs.every(({ real, imaginary }: { real: number; imaginary: number }) => Number.isFinite(real) && Number.isFinite(imaginary))
      ? pairs : undefined;
  } catch {
    return undefined;
  }
}
