import nerdamer from "nerdamer/all";

type Fraction = { numerator: string; denominator: string };
type AlgebraNode = {
  group: number;
  value: string;
  multiplier: { toString(): string };
  power?: { toString(): string };
  symbols?: Record<string, AlgebraNode>;
  contains(name: string, all: boolean): boolean;
  toString(): string;
};

const groups = nerdamer.getCore().groups;
const MAX_TERMS_LENGTH = 8000;

export function expandPolynomial(expression: string): string {
  if (expression.length > MAX_TERMS_LENGTH) throw new Error("Polynomial budget exceeded.");
  const expanded = nerdamer("expand(" + expression + ")").toString();
  if (expanded.length > MAX_TERMS_LENGTH) throw new Error("Polynomial budget exceeded.");
  return expanded;
}

const expand = expandPolynomial;

export function dividePolynomial(polynomial: string, divisor: string): string | null {
  if (divisor === "1") return polynomial;
  if (divisor === "-1") return expand("-(" + polynomial + ")");
  if (polynomial === "0") return "0";
  if (polynomial === divisor) return "1";
  const [quotient, remainder] = nerdamer("div((" + polynomial + "),(" + divisor + "))").symbol.elements ?? [];
  if (remainder?.toString() === "0" && expand("(" + quotient + ")*(" + divisor + ")-(" + polynomial + ")") === "0") {
    return quotient.toString() as string;
  }
  return null;
}

function sum(a: Fraction, b: Fraction): Fraction {
  if (a.denominator === b.denominator) {
    return { numerator: expand("(" + a.numerator + ")+(" + b.numerator + ")"), denominator: a.denominator };
  }
  return {
    numerator: expand("(" + a.numerator + ")*(" + b.denominator + ")+(" + b.numerator + ")*(" + a.denominator + ")"),
    denominator: expand("(" + a.denominator + ")*(" + b.denominator + ")")
  };
}

function product(a: Fraction, b: Fraction): Fraction {
  return {
    numerator: expand("(" + a.numerator + ")*(" + b.numerator + ")"),
    denominator: expand("(" + a.denominator + ")*(" + b.denominator + ")")
  };
}

function fractionFor(node: AlgebraNode): Fraction {
  if (node.group === groups.N) return { numerator: node.toString(), denominator: "1" };
  const power = Number(node.power?.toString() ?? "1");
  let fraction: Fraction;
  if (node.group === groups.CP || node.group === groups.PL) {
    fraction = Object.values(node.symbols!).map(fractionFor).reduce(sum);
  } else if (node.group === groups.CB) {
    fraction = Object.values(node.symbols!).map(fractionFor).reduce(product);
  } else if (node.group === groups.S) {
    fraction = { numerator: node.value, denominator: "1" };
  } else {
    if (node.contains("s", true)) throw new Error("Non-rational frequency dependence.");
    return { numerator: node.toString(), denominator: "1" };
  }
  if (!Number.isInteger(power) || Math.abs(power) > 32) throw new Error("Unsupported polynomial power.");
  if (power < 0) [fraction.numerator, fraction.denominator] = [fraction.denominator, fraction.numerator];
  const multiplier = node.multiplier.toString();
  return {
    numerator: expand("(" + multiplier + ")*(" + fraction.numerator + ")^" + Math.abs(power)),
    denominator: expand("(" + fraction.denominator + ")^" + Math.abs(power))
  };
}

export function exactRationalPolynomial(expression: string): Fraction {
  const form = fractionFor(nerdamer(expression).symbol);
  if (form.numerator === "0") return { numerator: "0", denominator: "1" };
  if (form.denominator === "0") throw new Error("Zero denominator.");
  if (form.denominator === "1") return form;
  if (form.numerator.length + form.denominator.length > 1500) return form;
  try {
    const common = nerdamer("gcd((" + form.numerator + "),(" + form.denominator + "))").toString();
    if (common === "1" || common === "0") return form;
    const numerator = dividePolynomial(form.numerator, common);
    const denominator = dividePolynomial(form.denominator, common);
    return numerator && denominator ? { numerator, denominator } : form;
  } catch {
    return form;
  }
}

export function cancelVerifiedTransferFactors(expression: string): Fraction {
  let fraction = exactRationalPolynomial(expression);
  if (fraction.numerator === "0" || fraction.denominator === "1") return fraction;
  try {
    fraction = cancelCommonMonomial(fraction);
    let { numerator, denominator } = fraction;
    // Some CAS gcd results miss factors over the symbolic coefficient ring.
    // Cancel only factors whose division is exact on both sides.
    const factors = verifiedFactors(numerator);
    const numeratorTerms: string[] | undefined = nerdamer("coeffs(" + numerator + ",s)").symbol.elements?.map(String);
    if (numeratorTerms?.length === 2 && numeratorTerms[0] !== "0") {
      // In A+B*s, a polynomial B/A gives a primitive linear factor even
      // when the CAS does not factor out the shared parameter expression A.
      const coefficient = divideExpandedPolynomial(numeratorTerms[1], numeratorTerms[0]);
      if (coefficient !== null) factors.push(expand("1+(" + coefficient + ")*s"));
    }
    for (const factor of factors) {
      // A factorizer can return (s+R)^3 even when the denominator shares
      // only (s+R)^2. Check its possible multiplicities in descending order.
      const powered = /^(\(.+\)|[a-zA-Z]\w*)\^(\d+)$/.exec(factor);
      const exponent = powered ? Math.min(32, Number(powered[2])) : 1;
      for (let degree = exponent; degree >= 1; degree -= 1) {
        const candidate = powered ? powered[1] + "^" + degree : factor;
        const reducedDenominator = divideExpandedPolynomial(denominator, candidate);
        if (reducedDenominator === null) continue;
        const reducedNumerator = divideExpandedPolynomial(numerator, candidate);
        if (reducedNumerator === null) continue;
        numerator = reducedNumerator;
        denominator = reducedDenominator;
        break;
      }
    }
    return { numerator, denominator };
  } catch {
    return fraction;
  }
}

function verifiedFactors(polynomial: string) {
  if (polynomial.length > 450) return [];
  const factored = nerdamer("factor(" + polynomial + ")").symbol as AlgebraNode;
  if (expand(factored.toString()) !== polynomial) return [];
  const multiplier = factored.multiplier.toString();
  const factors = factored.group === groups.CB ? Object.values(factored.symbols!).map(String)
    : [nerdamer("(" + factored + ")/(" + multiplier + ")").toString()];
  return [multiplier, ...factors].filter(factor => factor !== "1" && factor !== "-1");
}

export function clearPolynomialDenominators(fractions: Fraction[]) {
  try {
    const powers = new Map<string, number>();
    for (const { denominator } of fractions) {
      for (const [variable, exponent] of monomialPowers(nerdamer(denominator).symbol as AlgebraNode)) {
        powers.set(variable, Math.max(exponent, powers.get(variable) ?? 0));
      }
    }
    const scale = Array.from(powers, ([variable, exponent]) => variable + "^" + exponent).join("*") || "1";
    return fractions.map(({ numerator, denominator }) => expand("(" + numerator + ")*(" + scale + ")/(" + denominator + ")"));
  } catch {
    const denominators = [...new Set(fractions.map(entry => entry.denominator).filter(value => value !== "1"))];
    return fractions.map(({ numerator, denominator }) => expand("(" + numerator + ")*("
      + (denominators.filter(value => value !== denominator).map(value => "(" + value + ")").join("*") || "1") + ")"));
  }
}

function cancelCommonMonomial({ numerator, denominator }: Fraction): Fraction {
  const terms = [numerator, denominator].flatMap(expression => {
    const node = nerdamer(expression).symbol as AlgebraNode;
    return node.group === groups.CP || node.group === groups.PL ? Object.values(node.symbols!) : [node];
  });
  const powers = terms.map(monomialPowers);
  const common = Array.from(powers[0], ([variable, exponent]) =>
    [variable, Math.min(exponent, ...powers.slice(1).map(term => term.get(variable) ?? 0))] as const);
  const factor = common.filter(([, power]) => power > 0).map(([variable, power]) => variable + "^" + power).join("*");
  if (!factor) return { numerator, denominator };
  return { numerator: expand("(" + numerator + ")/(" + factor + ")"), denominator: expand("(" + denominator + ")/(" + factor + ")") };
}

function monomialPowers(node: AlgebraNode) {
  const factors = node.group === groups.CB ? Object.values(node.symbols!) : [node];
  const powers = new Map<string, number>();
  for (const factor of factors) {
    if (factor.group === groups.N) continue;
    const power = Number(factor.power?.toString() ?? "1");
    if (factor.group !== groups.S || !Number.isSafeInteger(power) || power < 0) {
      throw new Error("Expected an expanded polynomial term.");
    }
    powers.set(factor.value, power);
  }
  return powers;
}

function leadingMonomial(expression: string, variables: string[]) {
  const node = nerdamer(expression).symbol as AlgebraNode;
  const sum = node.group === groups.CP || node.group === groups.PL;
  const terms = sum ? Object.values(node.symbols!) : [node];
  const ranked = terms.map(term => {
    const powers = monomialPowers(term);
    return { term, exponents: variables.map(variable => powers.get(variable) ?? 0) };
  });
  ranked.sort((left, right) => {
    const firstDifference = left.exponents.findIndex((value, index) => value !== right.exponents[index]);
    return firstDifference < 0 ? 0 : right.exponents[firstDifference] - left.exponents[firstDifference];
  });
  const leading = ranked[0];
  return { ...leading, expression: sum ? "(" + node.multiplier + ")*(" + leading.term + ")" : leading.term.toString() };
}

function divideExpandedPolynomial(polynomial: string, divisor: string) {
  if (polynomial === "0" || divisor === "1") return polynomial;
  if (polynomial === divisor) return "1";
  const expandedDivisor = expand(divisor);
  const variables = Array.from(new Set([...nerdamer(polynomial).variables(), ...nerdamer(expandedDivisor).variables()])).sort();
  // Put s first so frequency factors are reduced before component parameters.
  const ordered = ["s", ...variables.filter(variable => variable !== "s")];
  const leadingDivisor = leadingMonomial(expandedDivisor, ordered);
  const terms: string[] = [];
  let remainder = polynomial;
  while (remainder !== "0" && terms.length < 48) {
    const leading = leadingMonomial(remainder, ordered);
    if (leading.exponents.some((exponent, index) => exponent < leadingDivisor.exponents[index])) return null;
    const term = nerdamer("(" + leading.expression + ")/(" + leadingDivisor.expression + ")").toString();
    terms.push(term);
    remainder = expand("(" + remainder + ")-(" + term + ")*(" + expandedDivisor + ")");
  }
  return remainder === "0" ? expand(terms.join("+") || "0") : null;
}
