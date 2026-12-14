import nerdamer from "nerdamer/all";
import type { AnalysisFrequencyResponse } from "../types";

type Complex = { re: number; im: number };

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

class ComplexExpressionParser {
  private index = 0;

  constructor(private readonly text: string, private readonly sValue: Complex) {}

  parse(): Complex {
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

  private parseSum(): Complex {
    let value = this.parseTerm();
    for (;;) {
      if (this.consume("+")) value = add(value, this.parseTerm());
      else if (this.consume("-")) value = sub(value, this.parseTerm());
      else return value;
    }
  }

  private parseTerm(): Complex {
    let value = this.parseUnary();
    for (;;) {
      if (this.consume("*")) value = mul(value, this.parseUnary());
      else if (this.consume("/")) value = div(value, this.parseUnary());
      else return value;
    }
  }

  private parseUnary(): Complex {
    if (this.consume("+")) return this.parseUnary();
    if (this.consume("-")) {
      const value = this.parseUnary();
      return { re: -value.re, im: -value.im };
    }
    return this.parsePower();
  }

  private parsePower(): Complex {
    let value = this.parsePrimary();
    if (this.consume("^")) value = power(value, this.parseUnary());
    return value;
  }

  private parsePrimary(): Complex {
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
      return { re: Number(match[0]), im: 0 };
    }
    if (/[A-Za-z_]/.test(char)) {
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(this.text.slice(this.index));
      if (!match) throw new Error("Invalid symbol in the frequency response expression.");
      this.index += match[0].length;
      const name = match[0];
      if (this.consume("(")) {
        const argument = this.parseSum();
        if (!this.consume(")")) throw new Error("Unmatched function call in the frequency response expression.");
        if (name === "sqrt") return sqrt(argument);
        if (name === "exp") return exp(argument);
        if (name === "abs") return { re: magnitude(argument), im: 0 };
        if (name === "sin") return sin(argument);
        if (name === "cos") return cos(argument);
        if (name === "tan") return tan(argument);
        if (name === "log" || name === "ln") return log(argument);
        throw new Error(`Unsupported function ${name} in the frequency response expression.`);
      }
      if (name === "i") return { re: 0, im: 1 };
      if (name === "pi") return { re: Math.PI, im: 0 };
      if (name === "e") return { re: Math.E, im: 0 };
      if (name === "s") return this.sValue;
      throw new Error(`Unexpected symbol ${name} in the frequency response expression.`);
    }
    throw new Error("Invalid frequency response expression.");
  }
}

/** Evaluate a transfer expression at s = j2πf. */
export function transferFrequencyResponse(expression: string, frequencyHz: number): AnalysisFrequencyResponse {
  if (!Number.isFinite(frequencyHz) || frequencyHz <= 0) throw new Error("Enter a positive frequency in Hz.");
  let variables: string[];
  try {
    variables = nerdamer(expression).variables().filter((name: string) =>
      name !== "s" && name !== "i" && name !== "pi" && name !== "e");
  } catch (error) {
    throw new Error("Could not read the transfer function for frequency evaluation: "
      + (error instanceof Error ? error.message : String(error)));
  }
  if (variables.length) throw new Error(`Supply numeric values for ${variables.join(", ")}.`);
  let point: Complex;
  try {
    point = new ComplexExpressionParser(expression, { re: 0, im: 2 * Math.PI * frequencyHz }).parse();
  } catch (error) {
    throw new Error("Could not evaluate the transfer function at this frequency: "
      + (error instanceof Error ? error.message : String(error)));
  }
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
