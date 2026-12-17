import nerdamer from "nerdamer/all";
import { smallSignalParameterTex } from "./smallSignalModel";

const factorOrder = [/^\d/, /^s\b/, /^gm(?:b)?(?:_|$)/, /^ro(?:_|$)/, /^rpi(?:_|$)/, /^r[ds](?:_|$)/, /^A/, /^G/, /^R/, /^L/, /^C/];
const factorNames = new Intl.Collator("en", { numeric: true });

export function formatAnalysisTex(expression: string): string {
  let tex: string;
  try {
    tex = nerdamer(expression).toTeX();
  } catch {
    tex = expression
      .replace(/\^\((-?\d+)\)/g, "^{$1}")
      .replace(/\*/g, "\\cdot ")
      .replace(/\//g, "\\div ");
  }
  return orderProducts(tex).replace(
    /\b(?:(gmb|gm|ro|rpi|rd|rs|Cgs|Cgd|Cgb|Cdb|Csb|Cpi|Cmu|Cj|Cd)_(?:\{([A-Za-z0-9_]+)\}|([A-Za-z0-9_]+))|([RLCG])([A-Z][A-Z0-9]*)\b|([A-Za-z]+)(\d+)\b)/g,
    (_match, parameter, bracedRef, ref, family, suffix, name, digits) => parameter
      ? smallSignalParameterTex(parameter, bracedRef ?? ref)
      : family ? family + "_{" + suffix + "}" : name + "_{" + digits + "}"
  );
}

function factorRank(factor: string): number {
  const rank = factorOrder.findIndex(pattern => pattern.test(factor));
  return rank < 0 ? factorOrder.length : rank;
}

function joinProduct(factors: string[], last: string): string {
  if (!factors.length) return last;
  const ranked = [...factors, last].map(factor => ({ text: factor.trim(), rank: factorRank(factor.trim()) }));
  ranked.sort((a, b) => a.rank - b.rank
    || (a.rank < factorOrder.length ? factorNames.compare(a.text, b.text) : 0));
  return ranked.map(factor => factor.text).join("\\,");
}

// Keep Nerdamer's fraction, power and group boundaries. Only reorder explicit
// product factors within each additive term, including inside those groups.
function orderProducts(tex: string): string {
  const tokens = tex.match(/\\(?:left|right)\s*(?:[()[\]|.]|\\[{}])|\\[A-Za-z]+|\\.|[{}+\-=,]|[^\\{}+\-=,]+/g) ?? [];
  let index = 0;

  function group(close?: "}" | "\\right"): string {
    let output = "";
    let factor = "";
    let factors: string[] = [];
    while (index < tokens.length) {
      const token = tokens[index++];
      if (token === "}" && close === "}" || token.startsWith("\\right") && close === "\\right") {
        return output + joinProduct(factors, factor) + token;
      }
      if (token === "{" || token.startsWith("\\left")) {
        factor += token + group(token === "{" ? "}" : "\\right");
      } else if (token === "\\cdot") {
        factors.push(factor);
        factor = "";
      } else if (token === "+" || token === "-" || token === "=" || token === ",") {
        output += joinProduct(factors, factor) + token;
        factors = [];
        factor = "";
      } else {
        factor += token;
      }
    }
    return output + joinProduct(factors, factor);
  }

  return group();
}
