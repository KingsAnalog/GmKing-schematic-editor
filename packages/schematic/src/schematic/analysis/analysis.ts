import { amplifierCircuit, amplifierNumber, amplifierParameters, isBehavioralAmplifier, isDifferentialAmplifier,
  isSingleInputAmplifier, validAmplifierNumber, type AmplifierElement } from "../amplifierModel";
import { isNonlinearAnalogBuffer, nonlinearAnalogBufferDiagnostic, singleInputAmplifierParameters } from "../singleInputAmplifierModel";
import { fixedSwitchPlan } from "../fixedSwitchModel";
import { sumPlan } from "../sumModel";
import { multiplyBiasRaw, multiplyGainRaw, multiplyPlan } from "../multiplyModel";
import { delayAnalysisPlan, delayPadeNote } from "../delayModel";
import {
  continuousFunctionBlockDiagnostic,
  continuousFunctionBlockResponse,
  DIFFERENTIATOR_HIGH_FREQUENCY_KEY,
  FILTER_F0_VALUE_KEY,
  FILTER_Q_VALUE_KEY,
  FUNCTION_BLOCK_LEAK_FREQUENCY_KEY,
  functionBlockFieldValue,
  isContinuousFunctionBlockType,
  type ContinuousFunctionBlockValues
} from "../continuousFunctionBlockModel";
import { filterKindForInstance } from "../functionBlockModel";
import nerdamer from "nerdamer/all";
import { complexPassiveEquivalent, isComplexPassive } from "../complexPassiveModel";
import { matchDefaultSmallSignal, matchDifferentialCircuit } from "./differentialModel";
import { controlProbeDiagnostic, currentProbePinPairs, findControlProbe, isControlledSource, isCurrentControlled } from "../controlledSourceModel";
import { extractNetlist } from "../netlist";
import type { AnalysisPortSelection, AnalysisQuantity, AnalysisResult, ClosedLoopSelection, ExtractedNetlist, NetlistComponent, ProbeLoopSelection, SchematicDocument } from "../types";
import { BRANCH_CURRENT_MODELS, resolveComponentAnalysisModel } from "./componentAnalysisRegistry";
import { buildWindingPlan } from "../windingModel";
import { normalizeDeviceConfig, NETLIST_MODEL_VALUE_KEY } from "../netlist/profiles";
import { resolveSchematicNets, type NetResolution } from "../netResolution";
import { inductorTap } from "../inductorModel";
import { parseEngineeringValue } from "../../shared/engineeringUnits";
import { exactNumber, smallSignalParameters, smallSignalSetting, smallSignalTerms, smallSignalValue, type SmallSignalTerm } from "./smallSignalModel";
import { formatAnalysisTex as toTeX } from "./analysisTex";
import { reservedAnalysisSymbol } from "../../shared/analysisSymbols";
import { simplifyRational, summarizeTransfer } from "./transferSummary";
import { transferFrequencyResponse } from "./frequencyResponse";
import { clearPolynomialDenominators, dividePolynomial, exactRationalPolynomial, expandPolynomial } from "./rationalPolynomial";

type Matrix = string[][];
type SolveMode = "transfer" | "impedance";
type TestPort = { p: string; n: string; branchKey: string };

const ZERO = "0";
const ONE = "1";
const OUTPUT_SIMPLIFY_LIMIT = 40;
const MAX_EXACT_MINOR_ORDER = 12;

function simplify(expression: string) {
  if (expression.length > 16000) throw new Error("The symbolic expression exceeded the analysis budget. Try assigning numeric component values.");
  try {
    return nerdamer(expression).toString();
  } catch {
    return expression;
  }
}

function simplifyOutput(expression: string) {
  if (expression.length > OUTPUT_SIMPLIFY_LIMIT) return expression;
  const simplified = simplifyRational(expression);
  if (simplified.length > OUTPUT_SIMPLIFY_LIMIT) return simplified;
  const candidates = [simplified, expandTopLevelInverseDenominator(simplified)].filter((candidate): candidate is string => !!candidate);
  return candidates.sort((a, b) => expressionScore(a) - expressionScore(b))[0] ?? simplified;
}

function expandTopLevelInverseDenominator(expression: string) {
  if (expression.length > OUTPUT_SIMPLIFY_LIMIT) return null;
  const inner = topLevelInverseInner(expression);
  if (!inner) return null;
  try {
    return simplifyRational(`1/(expand(${inner}))`);
  } catch {
    return null;
  }
}

function topLevelInverseInner(expression: string) {
  const suffix = "^(-1)";
  const trimmed = expression.trim();
  if (!trimmed.endsWith(suffix)) return null;
  const base = trimmed.slice(0, -suffix.length).trim();
  // A trailing inverse may belong to one factor of a product. Expanding the
  // whole expression as a denominator would also invert its numerator.
  if (!(base.startsWith("(") && base.endsWith(")") && wrapsWholeExpression(base))) return null;
  return stripWrappingParens(base);
}

function stripWrappingParens(expression: string) {
  let result = expression.trim();
  while (result.startsWith("(") && result.endsWith(")") && wrapsWholeExpression(result)) {
    result = result.slice(1, -1).trim();
  }
  return result;
}

function wrapsWholeExpression(expression: string) {
  let depth = 0;
  for (let index = 0; index < expression.length; index += 1) {
    const char = expression[index];
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (depth === 0 && index < expression.length - 1) return false;
  }
  return depth === 0;
}

function expressionScore(expression: string) {
  return expression.length + (expression.match(/\^\(-1\)/g)?.length ?? 0) * 4 + (expression.match(/\^\(-/g)?.length ?? 0) * 2;
}

function rawSub(a: string, b: string) {
  if (b === ZERO) return a;
  if (a === b) return ZERO;
  return `(${a})-(${b})`;
}

function rawMul(a: string, b: string) {
  if (a === ZERO || b === ZERO) return ZERO;
  if (a === ONE) return b;
  if (b === ONE) return a;
  if (a === "-1") return rawNeg(b);
  if (b === "-1") return rawNeg(a);
  return `(${a})*(${b})`;
}

function rawDiv(a: string, b: string) {
  if (a === ZERO) return ZERO;
  if (a === b) return ONE;
  if (b === ONE) return a;
  return `(${a})/(${b})`;
}

function rawNeg(a: string) {
  if (a === ZERO) return ZERO;
  if (a === "-1") return ONE;
  return `-(${a})`;
}

function add(a: string, b: string) {
  if (a === ZERO) return b;
  if (b === ZERO) return a;
  return simplify(`(${a})+(${b})`);
}

function sub(a: string, b: string) {
  if (b === ZERO) return a;
  return simplify(`(${a})-(${b})`);
}

function mul(a: string, b: string) {
  if (a === ZERO || b === ZERO) return ZERO;
  if (a === ONE) return b;
  if (b === ONE) return a;
  return simplify(`(${a})*(${b})`);
}

function div(a: string, b: string) {
  if (a === ZERO) return ZERO;
  if (b === ONE) return a;
  return simplify(`(${a})/(${b})`);
}

function neg(a: string) {
  if (a === ZERO) return ZERO;
  return simplify(`-(${a})`);
}

function isZero(expression: string) {
  return simplify(expression) === ZERO;
}

class MnaSystem {
  readonly variables: string[] = [];
  readonly nodeVar = new Map<string, number>();
  readonly branchVar = new Map<string, number>();
  readonly windingCurrents = new Map<string, { key: string; sign: string }>();
  readonly floatingReferences = new Map<string, string>();
  private readonly floatingPortNets = new Set<string>();
  private readonly links?: Map<string, Set<string>>;
  a: Matrix = [];
  z: string[] = [];

  constructor(nets: string[], trackWindingIslands = false) {
    if (trackWindingIslands) this.links = new Map();
    nets.filter((net) => net !== "0").forEach((net) => this.addVariable(`V_${net}`, "node", net));
  }

  private addVariable(name: string, kind: "node" | "branch", key: string) {
    const index = this.variables.length;
    this.variables.push(name);
    if (kind === "node") this.nodeVar.set(key, index);
    if (kind === "branch") this.branchVar.set(key, index);
    this.a.forEach((row) => row.push(ZERO));
    this.a.push(Array.from({ length: this.variables.length }, () => ZERO));
    this.z.push(ZERO);
    return index;
  }

  addBranch(key: string) {
    const existing = this.branchVar.get(key);
    if (existing !== undefined) return existing;
    return this.addVariable(`I_${key}`, "branch", key);
  }

  private node(net: string) {
    return net === "0" ? null : this.nodeVar.get(net) ?? null;
  }

  addA(row: number | null, col: number | null, value: string) {
    if (row === null || col === null || isZero(value)) return;
    this.a[row][col] = add(this.a[row][col], value);
  }

  addZ(row: number | null, value: string) {
    if (row === null || isZero(value)) return;
    this.z[row] = add(this.z[row], value);
  }

  private link(p: string, n: string) {
    if (!this.links || p === n) return;
    for (const [from, to] of [[p, n], [n, p]]) {
      let neighbors = this.links.get(from);
      if (!neighbors) this.links.set(from, neighbors = new Set());
      neighbors.add(to);
    }
  }

  trackFloatingPort(net: string) { this.floatingPortNets.add(net); }

  referenceFloatingPorts() {
    if (!this.links) return;
    const seen = new Set<string>();
    for (const start of this.floatingPortNets) {
      if (seen.has(start)) continue;
      const island = new Set([start]);
      for (const net of island) for (const next of this.links.get(net) ?? []) island.add(next);
      island.forEach(net => seen.add(net));
      if (island.has("0")) continue;
      const indices = [...island].map(net => this.nodeVar.get(net)!);
      // Only remove a redundant KCL equation when neither the current balance
      // nor any existing constraint fixes this island's reference voltage.
      const allZero = (terms: string[]) => simplify(terms.reduce(add, ZERO)) === ZERO;
      if (!allZero(indices.map(index => this.z[index]))
        || !this.a.every((row, index) => allZero(indices.map(i => row[i]))
          && allZero(indices.map(i => this.a[i][index])))) continue;
      island.forEach(net => this.floatingReferences.set(net, start));
      const anchor = indices[0];
      this.a[anchor] = this.a[anchor].map((_value, column) => column === anchor ? ONE : ZERO);
      this.z[anchor] = ZERO;
    }
  }

  requireVoltageReference(p: string, n: string) {
    if (this.floatingReferences.get(p) !== this.floatingReferences.get(n)) {
      throw new Error("Voltage between electrically isolated nodes is undefined. Measure across the same floating port or connect its common-mode reference.");
    }
  }

  stampAdmittance(p: string, n: string, admittance: string) {
    if (p === n || isZero(admittance)) return;
    this.link(p, n);
    const pIndex = this.node(p);
    const nIndex = this.node(n);
    this.addA(pIndex, pIndex, admittance);
    this.addA(nIndex, nIndex, admittance);
    this.addA(pIndex, nIndex, neg(admittance));
    this.addA(nIndex, pIndex, neg(admittance));
  }

  stampCurrentSource(p: string, n: string, current: string) {
    this.addZ(this.node(p), neg(current));
    this.addZ(this.node(n), current);
  }

  stampVoltageSource(key: string, p: string, n: string, voltage: string) {
    this.link(p, n);
    const branch = this.addBranch(key);
    this.addA(this.node(p), branch, ONE);
    this.addA(this.node(n), branch, "-1");
    this.addA(branch, this.node(p), ONE);
    this.addA(branch, this.node(n), "-1");
    this.addZ(branch, voltage);
    return branch;
  }

  stampImpedance(key: string, p: string, n: string, impedance: string) {
    const branch = this.stampVoltageSource(key, p, n, ZERO);
    this.addA(branch, branch, neg(impedance));
  }

  stampVcvs(key: string, p: string, n: string, cp: string, cn: string, gain: string) {
    const branch = this.stampVoltageSource(key, p, n, ZERO);
    this.addA(branch, this.node(cp), neg(gain));
    this.addA(branch, this.node(cn), gain);
  }

  stampVoltageControlledSum(key: string, p: string, n: string, terms: readonly { net: string; gain: string }[]) {
    const branch = this.stampVoltageSource(key, p, n, ZERO);
    for (const term of terms) this.addA(branch, this.node(term.net), neg(term.gain));
    return branch;
  }

  stampVccs(p: string, n: string, cp: string, cn: string, gm: string) {
    if (p === n || cp === cn) return;
    this.addA(this.node(p), this.node(cp), gm);
    this.addA(this.node(p), this.node(cn), neg(gm));
    this.addA(this.node(n), this.node(cp), neg(gm));
    this.addA(this.node(n), this.node(cn), gm);
  }

  stampCccs(p: string, n: string, controlBranchKey: string, gain: string) {
    const control = this.branchVar.get(controlBranchKey);
    if (control === undefined) return;
    this.addA(this.node(p), control, gain);
    this.addA(this.node(n), control, neg(gain));
  }

  stampCcvs(key: string, p: string, n: string, controlBranches: readonly string[], transresistance: string) {
    const branch = this.stampVoltageSource(key, p, n, ZERO);
    controlBranches.forEach((controlKey, index) => {
      const control = this.branchVar.get(controlKey);
      if (control !== undefined) this.addA(branch, control, index === 0 ? neg(transresistance) : transresistance);
    });
  }
}

function solveLinear(system: MnaSystem) {
  let exact: Map<string, string> | undefined;
  try {
    const matrix = polynomialMatrix(system);
    exact = system.variables.length <= MAX_EXACT_MINOR_ORDER
      ? solveByMinors(system, matrix)
      : solveFractionFree(system, matrix);
  } catch {
    // Arbitrary impedance expressions may fall outside polynomial MNA.
  }
  return exact ?? solveGaussJordan(system);
}

function polynomialMatrix(system: MnaSystem, differential?: { positive: number; negative: number }): Matrix {
  return system.a.map((entries, index) => {
    const row = entries.slice();
    if (differential) {
      // Vp = Vout + Vn. Use Vout directly as an unknown so the two
      // single-ended solutions never need to be expanded and subtracted.
      row[differential.negative] = add(row[differential.negative], row[differential.positive]);
    }
    return clearPolynomialDenominators([...row, system.z[index]].map(exactRationalPolynomial));
  });
}

function solveByMinors(system: MnaSystem, matrix: Matrix, variable?: number | null) {
  // Use a common determinant for every solved variable to avoid introducing
  // a pole at the zeros of an intermediate Gaussian-elimination pivot.
  // The same row order is used for all determinants, so its permutation sign cancels.
  const size = system.variables.length;
  const rows = matrix.map(entries => ({
    entries, nonzero: entries.slice(0, size).filter(entry => entry !== ZERO).length
  })).sort((a, b) => a.nonzero - b.nonzero);
  const determinant = (replaceColumn = -1): string => {
    const minors = new Map<number, string>([[0, ONE]]);
    const expandMinor = (rowIndex: number, columns: number): string => {
      const cached = minors.get(columns);
      if (cached !== undefined) return cached;
      const row = rows[rowIndex];
      let result = ZERO;
      let sign = 1;
      for (let remaining = columns; remaining; remaining &= remaining - 1) {
        const bit = remaining & -remaining;
        const column = 31 - Math.clz32(bit);
        const entry = row.entries[column === replaceColumn ? size : column];
        if (entry !== ZERO) {
          const term = rawMul(entry, expandMinor(rowIndex + 1, columns ^ bit));
          if (term !== ZERO) result = sign > 0 ? `(${result})+(${term})` : rawSub(result, term);
        }
        sign = -sign;
      }
      const polynomial = result === ZERO ? ZERO : expandPolynomial(result);
      minors.set(columns, polynomial);
      return polynomial;
    };
    return expandMinor(0, (1 << rows.length) - 1);
  };
  const denominator = determinant();
  if (denominator === ZERO) throw new Error("Symbolic MNA matrix is singular.");
  const indices = variable === undefined ? system.variables.map((_name, index) => index) : variable === null ? [] : [variable];
  return new Map(indices.map(index => [system.variables[index], simplify(rawDiv(determinant(index), denominator))]));
}

function solveSymmetricDifferentialVoltage(system: MnaSystem, positive: number, negative: number, excitation = -1) {
  const indices = system.variables.map((_name, index) => index);
  const nodes = new Set(system.nodeVar.values());
  const pairs = indices.map(() => -1);
  const signs = indices.map(() => 1);
  const matrix = system.a;
  const signed = (value: string, sign: number) => sign === 1 ? value : neg(value);
  const compatible = (i: number, j: number, sign: number) =>
    nodes.has(i) === nodes.has(j) && matrix[i][i] === matrix[j][j]
    && system.z[i] === signed(system.z[j], excitation * sign)
    && indices.every(k => pairs[k] < 0 || (
      matrix[i][k] === signed(matrix[j][pairs[k]], sign * signs[k])
      && matrix[k][i] === signed(matrix[pairs[k]][j], sign * signs[k])
    ));
  const assign = (i: number, j: number, sign: number) => {
    pairs[i] = j; pairs[j] = i;
    signs[i] = sign; signs[j] = sign;
  };
  let budget = 500;
  const search = (): boolean => {
    const i = indices.find(index => pairs[index] < 0);
    if (i === undefined) return true;
    if (--budget < 0) return false;
    for (const j of indices) {
      if (pairs[j] >= 0) continue;
      for (const sign of nodes.has(i) ? [1] : [1, -1]) {
        if (!compatible(i, j, sign) || matrix[i][j] !== matrix[j][i]) continue;
        assign(i, j, sign);
        if (search()) return true;
        pairs[i] = -1; pairs[j] = -1;
      }
    }
    return false;
  };
  if (!compatible(positive, negative, 1) || matrix[positive][negative] !== matrix[negative][positive]) return;
  assign(positive, negative, 1);
  if (!search()) return;

  // Exact bilateral symmetry decomposes the equations into common and
  // differential solutions. Check the common system for singularity too.
  const project = (parity: number) => {
    const keep = indices.filter(i => i < pairs[i] || (i === pairs[i] && signs[i] === parity));
    const reduced = new MnaSystem([]);
    reduced.variables.push(...keep.map(i => system.variables[i]));
    reduced.a = keep.map(i => keep.map(j => j === pairs[j] ? matrix[i][j]
      : add(matrix[i][j], signed(matrix[i][pairs[j]], parity * signs[j]))));
    reduced.z = keep.map(i => parity === excitation ? system.z[i] : ZERO);
    return { reduced, keep };
  };
  const unexcited = project(-excitation).reduced;
  solveByMinors(unexcited, polynomialMatrix(unexcited), null);
  const { reduced, keep } = project(excitation);
  const representative = Math.min(positive, negative);
  const solved = solveByMinors(reduced, polynomialMatrix(reduced), keep.indexOf(representative));
  const value = solved.get(system.variables[representative])!;
  return excitation === 1 ? value : mul(representative === positive ? "2" : "-2", value);
}

function solveDifferentialVoltage(system: MnaSystem, p: string, n: string) {
  const positive = system.nodeVar.get(p);
  const negative = system.nodeVar.get(n);
  if (positive !== undefined && negative !== undefined && positive !== negative
    && system.variables.length <= MAX_EXACT_MINOR_ORDER) {
    try {
      const symmetric = solveSymmetricDifferentialVoltage(system, positive, negative);
      if (symmetric !== undefined) return symmetric;
      return solveByMinors(system, polynomialMatrix(system, { positive, negative }), positive).get(system.variables[positive])!;
    } catch {
      // Use the general solution when an exact determinant exceeds its budget.
    }
  }
  return voltageDifference(solveLinear(system), p, n);
}

function solveFractionFree(system: MnaSystem, matrix: Matrix) {
  const size = system.variables.length;
  if (!size) return new Map<string, string>();
  let previous = ONE;
  for (let pivot = 0; pivot < size - 1; pivot += 1) {
    const unitRow = matrix.findIndex((row, index) => index >= pivot && (row[pivot] === ONE || row[pivot] === "-1"));
    const pivotRow = unitRow >= 0 ? unitRow : matrix.findIndex((row, index) => index >= pivot && row[pivot] !== ZERO);
    if (pivotRow < 0) throw new Error("Symbolic MNA matrix is singular.");
    [matrix[pivot], matrix[pivotRow]] = [matrix[pivotRow], matrix[pivot]];
    const diagonal = matrix[pivot][pivot];
    for (let row = pivot + 1; row < size; row += 1) {
      const factor = matrix[row][pivot];
      for (let col = pivot + 1; col <= size; col += 1) {
        const numerator = expandPolynomial(rawSub(rawMul(diagonal, matrix[row][col]), rawMul(factor, matrix[pivot][col])));
        const entry = dividePolynomial(numerator, previous);
        if (entry === null) return undefined;
        matrix[row][col] = entry;
      }
      matrix[row][pivot] = ZERO;
    }
    previous = diagonal;
  }
  const denominator = matrix[size - 1][size - 1];
  if (denominator === ZERO) throw new Error("Symbolic MNA matrix is singular.");
  const numerators = Array.from({ length: size }, () => ZERO);
  for (let row = size - 1; row >= 0; row -= 1) {
    let value = rawMul(denominator, matrix[row][size]);
    for (let col = row + 1; col < size; col += 1) value = rawSub(value, rawMul(matrix[row][col], numerators[col]));
    const entry = dividePolynomial(expandPolynomial(value), matrix[row][row]);
    if (entry === null) return undefined;
    numerators[row] = entry;
  }
  return new Map(system.variables.map((variable, index) => [variable, simplify(rawDiv(numerators[index], denominator))]));
}

function solveGaussJordan(system: MnaSystem) {
  const n = system.variables.length;
  const m = system.a.map((row, rowIndex) => [...row, system.z[rowIndex]]);

  for (let pivot = 0; pivot < n; pivot += 1) {
    // Consume ideal source and probe constraints before dividing by circuit admittances.
    const unitRow = m.findIndex((row, index) => index >= pivot && (row[pivot] === ONE || row[pivot] === "-1"));
    let pivotRow = unitRow >= 0 ? unitRow : pivot;
    while (pivotRow < n && isZero(m[pivotRow][pivot])) pivotRow += 1;
    if (pivotRow === n) {
      throw new Error("Symbolic MNA matrix is singular.");
    }
    if (pivotRow !== pivot) {
      [m[pivot], m[pivotRow]] = [m[pivotRow], m[pivot]];
    }

    const pivotValue = m[pivot][pivot];
    for (let col = pivot; col <= n; col += 1) {
      m[pivot][col] = div(m[pivot][col], pivotValue);
    }

    for (let row = 0; row < n; row += 1) {
      if (row === pivot) continue;
      const factor = m[row][pivot];
      if (isZero(factor)) continue;
      for (let col = pivot; col <= n; col += 1) {
        m[row][col] = sub(m[row][col], mul(factor, m[pivot][col]));
      }
    }
  }

  const solution = new Map<string, string>();
  system.variables.forEach((variable, index) => solution.set(variable, simplify(m[index][n])));
  return solution;
}

function netVoltage(solution: Map<string, string>, net: string) {
  return net === "0" ? ZERO : solution.get(`V_${net}`) ?? ZERO;
}

function voltageDifference(solution: Map<string, string>, p: string, n: string) {
  return sub(netVoltage(solution, p), netVoltage(solution, n));
}

function valueOf(component: NetlistComponent) {
  if (isComplexPassive(component.instance.type)) {
    const { series, params } = complexPassiveEquivalent(component.instance, name => {
      const reserved = reservedAnalysisSymbol(name);
      if (reserved) throw new Error(component.instance.ref + ': "' + reserved + '" is reserved in symbolic analysis. Use a different parameter name.');
      return name;
    });
    const { rval, lval, cval } = params;
    const resistance = rval ? series ? rval : div(ONE, rval) : ZERO;
    const inductance = lval ? mul("s", lval) : ZERO;
    const capacitance = cval ? mul("s", cval) : ZERO;
    return add(resistance, series
      ? add(inductance, cval ? div(ONE, capacitance) : ZERO)
      : add(lval ? div(ONE, inductance) : ZERO, capacitance));
  }
  const valueKey = component.def.valueKey;
  const value = valueKey
    ? component.instance.values[valueKey] ?? component.def.defaultValues?.[valueKey] ?? component.instance.ref
    : component.instance.ref;
  const numeric = parseEngineeringValue(value);
  if (numeric !== null && Number.isFinite(numeric)) return exactNumber(numeric);
  const reserved = reservedAnalysisSymbol(value);
  if (reserved) throw new Error(component.instance.ref + ': "' + reserved + '" is reserved in symbolic analysis. Use a different parameter name.');
  return value;
}

function analysisModelOf(component: NetlistComponent) {
  return resolveComponentAnalysisModel(component.instance);
}

function analysisComponents(netlist: ExtractedNetlist) {
  return netlist.components.filter((component) => analysisModelOf(component) !== "annotation");
}

function probeBranchKeys(probe: NetlistComponent) {
  return probe.instance.type === "diffIProbe"
    ? currentProbePinPairs(probe.instance.type).map((_, index) => "@" + probe.instance.id + ":" + index)
    : [probe.instance.ref];
}

function analysisControlProbe(source: NetlistComponent, netlist: ExtractedNetlist) {
  return findControlProbe(source.instance, netlist.components, entry => entry.instance);
}

function samePort(aP: string, aN: string, bP: string, bN: string) {
  return (aP === bP && aN === bN) || (aP === bN && aN === bP);
}

function stampComponent(
  system: MnaSystem,
  component: NetlistComponent,
  terms: readonly SmallSignalTerm[],
  options: { mode: SolveMode; sourceId?: string; removedSourceId?: string; polarity: string; drive?: string; resistanceBranches: boolean; control?: NetlistComponent; smallSignal?: AnalysisPortSelection["smallSignal"] }
) {
  const value = valueOf(component);
  const model = analysisModelOf(component);
  if (model === "fixedSwitch") {
    const plan = fixedSwitchPlan(component.instance, { visiblePins: component.def.pins.map(pin => pin.id) });
    for (const branch of plan.branches) {
      system.stampAdmittance(component.pins[branch.from], component.pins[branch.to], `1/(${branch.resistance})`);
    }
    return;
  }
  if (model === "sum") {
    const plan = sumPlan(component.instance);
    const output = plan.outputPinId ? component.pins[plan.outputPinId] : "";
    if (!output) throw new Error(plan.errors[0] ?? component.instance.ref + ": the SUM output is not configured.");
    const sumTerms = plan.terms.map(term => ({ net: component.pins[term.pinId], gain: term.sign }));
    if (sumTerms.some(term => !term.net)) throw new Error(component.instance.ref + ": a SUM input pin is floating.");
    system.stampVoltageControlledSum(component.instance.ref, output, "0", sumTerms);
    return;
  }
  if (model === "multiply") {
    const plan = analysisMultiplyPlan(component, options.smallSignal);
    if (!plan.output || plan.errors.length) throw new Error(plan.errors[0] ?? component.instance.ref + ": the multiplier is incomplete.");
    system.stampVoltageControlledSum(component.instance.ref, plan.output, "0", plan.terms);
    return;
  }
  if (model === "delay") {
    const plan = delayAnalysisPlan(component.instance);
    if (!plan.transfer || plan.error) throw new Error(plan.error ?? component.instance.ref + ": the delay model is incomplete.");
    system.stampVcvs("@delay:" + component.instance.id, component.pins.out, "0", component.pins.in, "0", plan.transfer);
    return;
  }
  if (model === "functionBlock") {
    const response = analysisFunctionBlockResponse(component);
    system.stampVcvs("@fb:" + component.instance.id, component.pins.out, "0", component.pins.in, "0", response.transfer);
    return;
  }
  if (model === "resistor" && options.resistanceBranches) {
    system.stampImpedance(component.instance.ref, component.pins.p, component.pins.n, value);
  } else if (model === "resistor") {
    system.stampAdmittance(component.pins.p, component.pins.n, `1/(${value})`);
  }
  if (model === "impedance") system.stampImpedance(component.instance.ref, component.pins.p, component.pins.n, value);
  if (model === "admittance") system.stampAdmittance(component.pins.p, component.pins.n, value);
  if (model === "capacitor") system.stampAdmittance(component.pins.p, component.pins.n, `s*(${value})`);
  if (model === "currentSource") {
    const current = options.drive ?? (options.mode === "transfer" && options.sourceId === component.instance.id ? ONE : ZERO);
    system.stampCurrentSource(component.pins.p, component.pins.n, current);
  }
  if (model === "voltageSource") {
    if (component.instance.id === options.removedSourceId) return;
    const voltage = options.drive ?? (options.mode === "transfer" && options.sourceId === component.instance.id ? options.polarity : ZERO);
    system.stampVoltageSource(component.instance.ref, component.pins.p, component.pins.n, voltage);
  }
  for (const term of terms) {
    if (options.resistanceBranches && term.resistance) {
      system.stampImpedance("@" + component.instance.id + ":" + term.parameter, term.p, term.n, term.resistance);
    } else {
      system.stampVccs(term.p, term.n, term.cp, term.cn, term.gain);
    }
  }
  const control = options.control;
  if (control) {
    const { p, n } = component.pins;
    if (model === "vcvs") system.stampVcvs(component.instance.ref, p, n, control.pins.p, control.pins.n, value);
    if (model === "vccs") system.stampVccs(p, n, control.pins.p, control.pins.n, value);
    if (model === "cccs") probeBranchKeys(control).forEach((key, index) => system.stampCccs(p, n, key, index === 0 ? value : neg(value)));
    if (model === "ccvs") system.stampCcvs(component.instance.ref, p, n, probeBranchKeys(control), value);
  }
}

function analysisMultiplyPlan(component: NetlistComponent, settings: AnalysisPortSelection["smallSignal"]) {
  const { instance, pins } = component;
  const plan = multiplyPlan(instance);
  const errors = plan.errors.map(error => error.message);
  const read = (raw: string, label: string, unit: string) => {
    const value = parseEngineeringValue(raw, { baseUnit: unit });
    if (value !== null && Number.isFinite(value)) return exactNumber(value);
    if (/^[a-zA-Z][a-zA-Z0-9_]*$/.test(raw) && !reservedAnalysisSymbol(raw)) return raw;
    throw new Error(`${label}: use a valid operating-point value or symbol.`);
  };
  let gain = "0";
  try {
    gain = read(multiplyGainRaw(instance), `${instance.ref}.main`, "");
  } catch (error) {
    errors.push((error as Error).message);
  }
  const biases = plan.inputPinIds.map(pinId => {
    const raw = multiplyBiasRaw(instance, pinId, settings);
    if (raw === undefined) {
      errors.push(`${instance.ref}.${pinId}: missing DC operating point V0; enter it in Analysis > Small-signal models.`);
      return "0";
    }
    try {
      return read(raw, `${instance.ref}.${pinId}`, "V");
    } catch (error) {
      errors.push((error as Error).message);
      return "0";
    }
  });
  const output = plan.outputPinId ? pins[plan.outputPinId] : undefined;
  if (plan.outputPinId && !output) {
    errors.push(`${instance.ref}.${plan.outputPinId}: multiplier output terminal is floating.`);
  }
  const terms = plan.inputPinIds.flatMap((pinId, index) => {
    const net = pins[pinId];
    if (!net) {
      errors.push(`${instance.ref}.${pinId}: multiplier input terminal is floating.`);
      return [];
    }
    let coefficient = gain;
    for (let other = 0; other < biases.length; other += 1) {
      if (other !== index) coefficient = mul(coefficient, biases[other]);
    }
    return [{ net, gain: coefficient }];
  });
  return { output, terms, errors, inputPinIds: plan.inputPinIds, outputPinId: plan.outputPinId };
}

function analysisSingleInputAmplifierPlan(component: NetlistComponent) {
  const { instance, pins } = component;
  if (!isSingleInputAmplifier(instance.type)) return;
  if (isNonlinearAnalogBuffer(instance)) throw new Error(nonlinearAnalogBufferDiagnostic(instance.ref));
  const plan = singleInputAmplifierParameters(instance, ({ field, raw, unit }) => {
    if (!raw) return field + "_" + instance.ref.replace(/[^a-zA-Z0-9]/g, "_");
    const value = amplifierNumber(raw, unit);
    if (value !== null && validAmplifierNumber(field, value)) return exactNumber(value);
    if (value === null && (field === "gain" || /^[a-zA-Z][a-zA-Z0-9_]*$/.test(raw))
      && !reservedAnalysisSymbol(raw)) return raw;
    throw new Error(instance.ref + "." + field + ": use a valid amplifier value or symbol.");
  });
  const gain = plan.sign === "-1"
    ? (plan.params.gain === "0" ? "0" : "-(" + plan.params.gain + ")")
    : plan.params.gain;
  const prefix = "@amp:" + instance.id + ":";
  const elements = amplifierCircuit(plan.circuitType, { ...plan.params, gain },
    { inp: pins.in, inn: "0", outp: pins.out, outn: "0", vdd: "0", vss: "0" }, name => prefix + name);
  return { elements, prefix, floatingOutput: undefined };
}

function analysisFunctionBlockResponse(component: NetlistComponent) {
  const { instance } = component;
  const diagnostic = continuousFunctionBlockDiagnostic(instance);
  if (diagnostic) throw new Error(diagnostic);
  if (!isContinuousFunctionBlockType(instance.type)) {
    throw new Error(instance.ref + ": no continuous-time transfer model.");
  }
  const read = (key: string, unit: string, options: { positive?: boolean; nonnegative?: boolean } = {}) => {
    const raw = functionBlockFieldValue(instance, key).trim();
    const value = amplifierNumber(raw, unit);
    if (value !== null && Number.isFinite(value)
      && (!options.positive || value > 0) && (!options.nonnegative || value >= 0)) return exactNumber(value);
    if (value === null && /^[a-zA-Z][a-zA-Z0-9_]*$/.test(raw) && !reservedAnalysisSymbol(raw)) return raw;
    throw new Error(instance.ref + "." + key + ": use a valid continuous-time value or symbol.");
  };
  const values: ContinuousFunctionBlockValues = { gain: read("gain", "") };
  if (instance.type === "integrator") {
    values[FUNCTION_BLOCK_LEAK_FREQUENCY_KEY] = read(FUNCTION_BLOCK_LEAK_FREQUENCY_KEY, "Hz", { nonnegative: true });
  } else if (instance.type === "differentiator") {
    values[DIFFERENTIATOR_HIGH_FREQUENCY_KEY] = read(DIFFERENTIATOR_HIGH_FREQUENCY_KEY, "Hz", { positive: true });
  } else {
    values[FILTER_F0_VALUE_KEY] = read(FILTER_F0_VALUE_KEY, "Hz", { positive: true });
    values[FILTER_Q_VALUE_KEY] = read(FILTER_Q_VALUE_KEY, "", { positive: true });
  }
  return continuousFunctionBlockResponse(instance.type, filterKindForInstance(instance), values);
}

function delayHasFeedback(component: NetlistComponent, components: readonly NetlistComponent[]) {
  const input = component.pins.in;
  const output = component.pins.out;
  if (!input || !output) return false;
  if (input === output) return true;
  const parent = new Map<string, string>();
  const find = (value: string): string => {
    const current = parent.get(value) ?? value;
    if (current === value) return value;
    const root = find(current);
    parent.set(value, root);
    return root;
  };
  const union = (left: string, right: string) => {
    const a = find(left);
    const b = find(right);
    if (a !== b) parent.set(a, b);
  };
  const ground = (net: string) => !net || net === "0" || net.toUpperCase() === "GND";
  for (const other of components) {
    if (other.instance.id === component.instance.id) continue;
    const nets = [...new Set(Object.values(other.pins).filter(net => !ground(net)))];
    for (let index = 1; index < nets.length; index += 1) union(nets[0], nets[index]);
  }
  return find(input) === find(output);
}

function analysisAmplifierPlan(component: NetlistComponent, settings: AnalysisPortSelection["smallSignal"]) {
  const { instance, pins } = component;
  const type = instance.type;
  if (isSingleInputAmplifier(type)) return analysisSingleInputAmplifierPlan(component);
  if (!isBehavioralAmplifier(type)) return;
  const params = amplifierParameters({ ...instance, type }, ({ field, raw, unit }) => {
    if (!raw) return field + "_" + instance.ref.replace(/[^a-zA-Z0-9]/g, "_");
    const value = amplifierNumber(raw, unit);
    if (value !== null && validAmplifierNumber(field, value)) return exactNumber(value);
    if (value === null && (field === "gain" || /^[a-zA-Z][a-zA-Z0-9_]*$/.test(raw))
      && !reservedAnalysisSymbol(raw)) return raw;
    throw new Error(instance.ref + "." + field + ": use a valid amplifier value or symbol.");
  }, settings?.[instance.id]);
  const diff = isDifferentialAmplifier(type);
  const vss = pins.vss ?? "0";
  const outp = diff ? pins.outp : pins.out;
  const outn = diff ? pins.outn : vss;
  const prefix = "@amp:" + instance.id + ":";
  const elements = amplifierCircuit(type, params, { inp: pins.inp, inn: pins.inn, outp, outn,
    vdd: pins.vdd ?? "0", vss }, name => prefix + name);
  return { elements, prefix, floatingOutput: diff && params.vcm === undefined ? outp : undefined };
}

function stampAmplifier(system: MnaSystem, elements: readonly AmplifierElement[], prefix: string) {
  for (const el of elements) {
    if (el.kind === "r") system.stampAdmittance(el.p, el.n, div(ONE, el.value));
    if (el.kind === "c") system.stampAdmittance(el.p, el.n, mul("s", el.value));
    if (el.kind === "dc") system.stampVoltageSource(prefix + "V" + el.name, el.p, el.n, ZERO);
    if (el.kind === "e") system.stampVcvs(prefix + "E" + el.name, el.p, el.offset ?? el.n, el.cp, el.cn, el.value);
    if (el.kind === "g") system.stampVccs(el.p, el.n, el.cp, el.cn, el.value);
  }
}

function stampWindings(system: MnaSystem, document: SchematicDocument, components: NetlistComponent[],
  plan: ReturnType<typeof buildWindingPlan>) {
  if (plan.issues.length) throw new Error(plan.issues.map(issue => issue.message).join(" "));
  const byId = new Map(components.map(component => [component.instance.id, component]));
  const stamped = new Map<(typeof plan.mutual)[number]["a"], { key: string; value: string }>();
  const defaultModel = normalizeDeviceConfig({ process: document.netlistProcess }).devices.inductor;
  for (const [id, segments] of plan.segments) {
    const component = byId.get(id);
    if (!component) continue;
    const { instance, pins } = component;
    const model = instance.values[NETLIST_MODEL_VALUE_KEY] || defaultModel;
    if ((segments.length > 1 || plan.coupled.has(id)) && model.toUpperCase() !== "L") {
      throw new Error(instance.ref + " needs the ideal L model for tapped or coupled winding analysis.");
    }
    const value = valueOf(component);
    const numeric = parseEngineeringValue(instance.values.main);
    if (numeric !== null && numeric <= 0) throw new Error(instance.ref + " requires positive inductance.");
    for (const segment of segments) {
      const key = segment.suffix ? "@" + id + segment.suffix : instance.ref;
      const inductance = segment.divisor === 1 ? value : div(value, String(segment.divisor));
      system.stampImpedance(key, pins[segment.from], pins[segment.to], mul("s", inductance));
      if (plan.coupled.has(id)) system.trackFloatingPort(pins[segment.from]);
      stamped.set(segment, { key, value: inductance });
      const pin = segment.from === "ct" ? segment.to : segment.from;
      const forward = segment.from === "p" || segment.to === "n";
      system.windingCurrents.set(JSON.stringify([id, segment.suffix ? pin : null]), { key, sign: forward ? ONE : "-1" });
    }
  }
  for (const link of plan.mutual) {
    const first = stamped.get(link.a);
    const second = stamped.get(link.b);
    if (!first || !second) continue;
    const reserved = reservedAnalysisSymbol(link.coefficient);
    if (reserved) throw new Error('"' + reserved + '" is reserved in symbolic analysis. Use a different coupling parameter name.');
    const m = link.internal ? first.value
      : mul(link.coefficient, "sqrt(" + mul(first.value, second.value) + ")");
    const a = system.branchVar.get(first.key)!;
    const b = system.branchVar.get(second.key)!;
    const impedance = neg(mul("s", m));
    system.addA(a, b, impedance);
    system.addA(b, a, impedance);
  }
}

function buildSystem(
  document: SchematicDocument, netlist: ExtractedNetlist, selection: AnalysisPortSelection, source: NetlistComponent | undefined, mode: SolveMode,
  testPort?: TestPort, drives?: ReadonlyMap<string, string>
) {
  const components = analysisComponents(netlist);
  const supplies = new Set(netlist.components.filter(({ instance }) => instance.type === "vdd").map(({ pins }) => pins.vdd));
  const componentNets = components.flatMap(component => {
    const model = analysisModelOf(component);
    if (model === "fixedSwitch") {
      return fixedSwitchPlan(component.instance, { visiblePins: component.def.pins.map(pin => pin.id) })
        .branches.flatMap(branch => [component.pins[branch.from], component.pins[branch.to]]);
    }
    if (model === "functionBlock") return [component.pins.in, component.pins.out];
    if (model === "sum") {
      const plan = sumPlan(component.instance);
      return [
        plan.outputPinId ? component.pins[plan.outputPinId] : "",
        ...plan.terms.map(term => component.pins[term.pinId])
      ];
    }
    return Object.values(component.pins);
  });
  const nets = new Set([selection.inputP, selection.inputN, ...componentNets]);
  for (const net of supplies) nets.add(net);
  if (mode === "transfer" && !selection.currentOutput) {
    nets.add(selection.outputP);
    nets.add(selection.outputN);
  }
  if (testPort) {
    nets.add(testPort.p);
    nets.add(testPort.n);
  }
  const amplifiers = components.flatMap(component => {
    const plan = analysisAmplifierPlan(component, selection.smallSignal);
    if (!plan) return [];
    for (const el of plan.elements) {
      nets.add(el.p);
      nets.add(el.n);
      if ("cp" in el) {
        nets.add(el.cp);
        nets.add(el.cn);
      }
    }
    return [plan];
  });
  const deviceTerms = components.map(component => {
    let junction = "@diode:" + component.instance.id;
    if (component.instance.type === "diode") {
      while (nets.has(junction)) junction += "_";
    }
    const terms = smallSignalTerms(component, selection.smallSignal, junction);
    if (terms.some(term => term.p === junction || term.n === junction)) nets.add(junction);
    return terms;
  });
  // Explicit resistance branches avoid multiplying reciprocal parameters in the
  // determinants. Keep the nodal form for larger mixed circuits.
  const resistanceBranches = nets.size + components.length <= MAX_EXACT_MINOR_ORDER
    || components.every(component =>
      ["ground", "resistor", "capacitor", "voltageSource", "currentSource", "currentProbe"].includes(analysisModelOf(component))
    );
  const windingPlan = buildWindingPlan(document);
  const system = new MnaSystem([...nets].filter(Boolean),
    windingPlan.coupled.size > 0 || amplifiers.some(plan => plan.floatingOutput !== undefined));
  for (const plan of amplifiers) {
    stampAmplifier(system, plan.elements, plan.prefix);
    if (plan.floatingOutput !== undefined) system.trackFloatingPort(plan.floatingOutput);
  }
  // Current-controlled stamps use branch indices, so create every probe first.
  for (const component of components) {
    if (component.instance.type !== "iprobe" && component.instance.type !== "diffIProbe") continue;
    const keys = probeBranchKeys(component);
    probeChannels(component).forEach(([p, n], index) => system.stampVoltageSource(keys[index], p, n, ZERO));
  }
  stampWindings(system, document, components, windingPlan);
  components.forEach((component, index) => {
    if (analysisModelOf(component) === "inductor" || isBehavioralAmplifier(component.instance.type)
      || isSingleInputAmplifier(component.instance.type)) return;
    stampComponent(system, component, deviceTerms[index], {
      control: isControlledSource(component.instance.type) ? analysisControlProbe(component, netlist) : undefined,
      mode,
      sourceId: source?.instance.id,
      drive: drives?.get(component.instance.id),
      removedSourceId: testPort?.branchKey === "Zin_test" && source && analysisModelOf(source) === "voltageSource"
        ? source.instance.id : undefined,
      polarity: !selection.sourceId && source?.pins.p === selection.inputN ? "-1" : ONE,
      resistanceBranches,
      smallSignal: selection.smallSignal
    });
  });
  if (mode === "transfer") {
    if (!source) {
      system.stampVoltageSource("@Vin_test", selection.inputP, selection.inputN, ONE);
    }
  } else if (testPort) {
    if (testPort.branchKey === "Zout_test" && !source) {
      system.stampVoltageSource("@Vin_test", selection.inputP, selection.inputN, ZERO);
    }
    system.stampCurrentSource(testPort.n, testPort.p, ONE);
  }
  const connectivity = idealVoltageConnectivity(components);
  if (!source && (mode === "transfer" || testPort?.branchKey === "Zout_test")) {
    connectivity.join(selection.inputP, selection.inputN);
  }
  for (const supply of supplies) {
    if (supply && connectivity.join(supply, "0")) system.stampVoltageSource("@VDD_" + supply, supply, "0", ZERO);
  }
  return system;
}

function validate(
  netlist: ExtractedNetlist,
  selection: AnalysisPortSelection,
  quantity: AnalysisQuantity,
  resolution: NetResolution
) {
  const diagnostics = [...netlist.diagnostics];
  const components = analysisComponents(netlist);
  const nets = new Set(netlist.nets.keys());
  if (!nets.has("0")) diagnostics.push("No reference ground. Add a ground symbol or a net label named 0.");
  const needed = quantity === "zin" || selection.currentOutput
    ? (["inputP", "inputN"] as const) : (["inputP", "inputN", "outputP", "outputN"] as const);
  needed.forEach((key) => {
    const value = selection[key];
    if (!value || !nets.has(value)) diagnostics.push(`Missing or invalid ${key} net selection.`);
  });
  components
    .filter((component) => analysisModelOf(component) === "blackBox")
    .forEach((component) => {
      diagnostics.push(component.instance.type === "transmissionGate"
        ? `${component.instance.ref} transmission gate does not support small-signal analysis.`
        : `${component.instance.ref} is a black box without a symbolic analysis model.`);
    });
  components.forEach((component) => {
    const floating = (pinId: string) => {
      const net = resolution.nets.get(component.pins[pinId]);
      return !net || (component.pins[pinId] !== "0" && !net.explicit && net.pins.length === 1 && !net.wireIds.length);
    };
    const parameters = smallSignalParameters(component.instance);
    if (parameters && component.instance.type !== "multiply") {
      for (const pin of component.def.pins) {
        if (floating(pin.id)) {
          diagnostics.push(`${component.instance.ref}.${pin.label}: small-signal terminal is floating.`);
        }
      }
      try {
        if (isBehavioralAmplifier(component.instance.type)) analysisAmplifierPlan(component, selection.smallSignal);
        else for (const [name, unit] of Object.entries(parameters)) {
          smallSignalValue(component.instance, selection.smallSignal, name, unit);
        }
      } catch (error) { diagnostics.push((error as Error).message); }
    }
    if (isSingleInputAmplifier(component.instance.type)) {
      for (const pin of ["in", "out"]) {
        if (component.def.pins.some(candidate => candidate.id === pin) && floating(pin)) {
          diagnostics.push(`${component.instance.ref}.${pin.toUpperCase()}: small-signal terminal is floating.`);
        }
      }
      try { analysisSingleInputAmplifierPlan(component); } catch (error) { diagnostics.push((error as Error).message); }
    }
    if (analysisModelOf(component) === "fixedSwitch") {
      const plan = fixedSwitchPlan(component.instance, {
        visiblePins: component.def.pins.map(pin => pin.id),
        controlConnected: pinId => {
          const net = resolution.nets.get(component.pins[pinId]);
          return !!net && (net.pins.length > 1 || net.wireIds.length > 0);
        },
        invalid: (label, value) => diagnostics.push(`${component.instance.ref}: invalid ${label.toLowerCase()} "${value}"; using the default.`)
      });
      diagnostics.push(...plan.errors);
      const checked = new Set<string>();
      for (const branch of plan.branches) {
        for (const pinId of [branch.from, branch.to]) {
          if (checked.has(pinId)) continue;
          checked.add(pinId);
          if (component.def.pins.some(pin => pin.id === pinId) && floating(pinId)) {
            diagnostics.push(`${component.instance.ref}.${pinId}: switch terminal is floating.`);
          }
        }
      }
    }
    if (analysisModelOf(component) === "sum") {
      const plan = sumPlan(component.instance);
      diagnostics.push(...plan.errors);
      const effective = plan.outputPinId ? [plan.outputPinId, ...plan.terms.map(term => term.pinId)] : [];
      for (const pinId of new Set(effective)) {
        if (floating(pinId)) diagnostics.push(`${component.instance.ref}.${pinId}: SUM terminal is floating.`);
      }
    }
    if (analysisModelOf(component) === "multiply") {
      const plan = analysisMultiplyPlan(component, selection.smallSignal);
      diagnostics.push(...plan.errors);
      const effective = plan.outputPinId ? [plan.outputPinId, ...plan.inputPinIds] : plan.inputPinIds;
      for (const pinId of new Set(effective)) {
        if (floating(pinId)) diagnostics.push(`${component.instance.ref}.${pinId}: multiplier terminal is floating.`);
      }
    }
    if (analysisModelOf(component) === "functionBlock") {
      for (const pin of ["in", "out"]) {
        if (component.def.pins.some(candidate => candidate.id === pin) && floating(pin)) {
          diagnostics.push(`${component.instance.ref}.${pin.toUpperCase()}: function block terminal is floating.`);
        }
      }
      try { analysisFunctionBlockResponse(component); } catch (error) { diagnostics.push((error as Error).message); }
    }
    if (analysisModelOf(component) === "delay") {
      for (const pin of ["in", "out"]) {
        if (component.def.pins.some(candidate => candidate.id === pin) && floating(pin)) {
          diagnostics.push(`${component.instance.ref}.${pin.toUpperCase()}: delay terminal is floating.`);
        }
      }
      try {
        const plan = delayAnalysisPlan(component.instance);
        if (plan.error) throw new Error(plan.error);
        if (plan.padeOrder === null && plan.transfer && plan.transfer !== "1"
          && delayHasFeedback(component, components)) {
          diagnostics.push(`${component.instance.ref}: exact delay in a feedback network is not supported by the symbolic solver; select a Padé approximation order.`);
        }
      } catch (error) { diagnostics.push((error as Error).message); }
    }
    if (isControlledSource(component.instance.type)) {
      const probe = analysisControlProbe(component, netlist);
      if (!probe) {
        diagnostics.push(controlProbeDiagnostic(component.instance));
      } else if (!isCurrentControlled(component.instance.type)) {
        for (const pin of ["p", "n"]) {
          const net = resolution.nets.get(probe.pins[pin]);
          if (!net || (!net.explicit && net.pins.length === 1 && !net.wireIds.length)) {
            diagnostics.push(probe.instance.ref + "." + pin.toUpperCase() + ": voltage probe terminal is floating.");
          }
        }
      }
    }
  });
  return diagnostics;
}

function sourceForSelection(components: NetlistComponent[], selection: AnalysisPortSelection) {
  return components.find(component => {
    const model = analysisModelOf(component);
    return selection.sourceId
      ? (model === "voltageSource" || model === "currentSource") && component.instance.id === selection.sourceId
      : model === "voltageSource" && samePort(component.pins.p, component.pins.n, selection.inputP, selection.inputN);
  });
}

function branchObservation(components: NetlistComponent[], output?: string) {
  if (!output) return undefined;
  const [id, terminal] = JSON.parse(output) as [string, string?];
  const component = components.find(entry => entry.instance.id === id);
  if (!component) throw new Error("Select a valid output current branch.");
  const model = analysisModelOf(component);
  if (model === "inductor" && inductorTap(component.instance) !== "none") {
    if (terminal === "p" || terminal === "n") return { component, terminal };
    throw new Error("Select a half-winding current on the center-tapped inductor.");
  }
  if (terminal && (model === "mosfet" || model === "bjt") && component.def.pins.some(pin => pin.id === terminal)) {
    return { component, terminal };
  }
  if (!terminal && BRANCH_CURRENT_MODELS.includes(model)) {
    return { component, terminal: undefined };
  }
  throw new Error("Select a valid output current branch.");
}

function branchCurrent(system: MnaSystem, observation: NonNullable<ReturnType<typeof branchObservation>>, solution: Map<string, string>, sourceId: string | undefined, settings: AnalysisPortSelection["smallSignal"], netlist: ExtractedNetlist) {
  const { component, terminal } = observation;
  const { pins, instance } = component;
  if (instance.type === "inductor") {
    const branch = system.windingCurrents.get(JSON.stringify([instance.id, terminal ?? null]))!;
    return mul(branch.sign, solution.get("I_" + branch.key) ?? ZERO);
  }
  if (terminal) {
    // Keep terminal currents distinct even when two physical terminals are shorted.
    const pinIdentities = Object.fromEntries(component.def.pins.map(pin => [pin.id, pin.id]));
    const terms = smallSignalTerms({ ...component, pins: pinIdentities }, settings);
    return terms.reduce((current, term) => {
      const sign = term.p === terminal ? ONE : term.n === terminal ? "-1" : ZERO;
      if (sign === ZERO) return current;
      const controllingVoltage = voltageDifference(solution, pins[term.cp], pins[term.cn]);
      return add(current, mul(sign, mul(term.gain, controllingVoltage)));
    }, ZERO);
  }
  const model = analysisModelOf(component);
  const value = valueOf(component);
  const across = () => voltageDifference(solution, pins.p, pins.n);
  if (model === "resistor" || model === "impedance") {
    return solution.get("I_" + instance.ref) ?? div(across(), value);
  }
  if (model === "admittance") return mul(across(), value);
  if (model === "capacitor") return mul(across(), mul("s", value));
  if (model === "currentSource") return instance.id === sourceId ? ONE : ZERO;
  if (model === "vccs" || model === "cccs") {
    const control = analysisControlProbe(component, netlist)!;
    if (model === "vccs") return mul(value, voltageDifference(solution, control.pins.p, control.pins.n));
    const [positive, negative] = probeBranchKeys(control).map(key => solution.get("I_" + key) ?? ZERO);
    return mul(value, sub(positive, negative ?? ZERO));
  }
  return solution.get("I_" + instance.ref) ?? ZERO;
}

function idealVoltageConnectivity(components: NetlistComponent[]) {
  const parents = new Map<string, string>();
  const root = (net: string): string => {
    while (parents.has(net)) net = parents.get(net)!;
    return net;
  };
  const join = (p: string, n: string) => {
    const first = root(p);
    const second = root(n);
    if (first === second) return false;
    parents.set(first, second);
    return true;
  };
  const connected = (p: string, n: string) => root(p) === root(n);
  const branches = components.filter(component =>
    ["voltageSource", "currentProbe", "differentialCurrentProbe"].includes(analysisModelOf(component)));
  for (const branch of branches) {
    if (probeChannels(branch).some(([p, n]) => !join(p, n))) return { join, connected, invalid: branch };
  }
  return { join, connected, invalid: undefined };
}

function probeChannels({ instance, pins }: NetlistComponent): Array<[string, string]> {
  return currentProbePinPairs(instance.type).map(([p, n]) => [pins[p], pins[n]]);
}

function shapedTransfer(expression: string, label: string, unit: AnalysisResult["transferUnit"]): AnalysisResult {
  const summary = summarizeTransfer(expression, toTeX);
  return {
    ok: true, diagnostics: [], transferUnit: unit, transferLabel: label, transferSummary: summary,
    transferExpression: summary?.expression ?? expression, transferTex: summary?.compactTex ?? toTeX(expression)
  };
}

export function analyzeDifferential(document: SchematicDocument, ports: AnalysisPortSelection): AnalysisResult {
  try {
    const { outputP, outputN, differentialInput } = ports;
    const resolution = resolveSchematicNets(document);
    const netlist = extractNetlist(document, resolution);
    let { inputP, inputN } = ports;
    let sourceIds: [string, string] | undefined;
    let sourceReference: string | undefined;
    let reflectionPorts: Array<[string, string]>;
    if (differentialInput) {
      const { positiveId, negativeId, kind } = differentialInput;
      const active = analysisComponents(netlist);
      const find = (id: string) => active.find(component => component.instance.id === id && analysisModelOf(component) === kind);
      const positive = find(positiveId);
      const negative = find(negativeId);
      if (!positive || !negative || positiveId === negativeId) {
        return { ok: false, diagnostics: ["Choose two distinct independent sources of the selected type."] };
      }
      if ([positive, negative].some(({ pins }) => !pins.p || !pins.n || pins.p === pins.n)) {
        return { ok: false, diagnostics: ["Each differential input source must connect two distinct nets."] };
      }
      // Voltage is V(p)-V(n). Positive branch current flows from p to n,
      // so n is the signal terminal for a source injecting into a port.
      const [signal, reference] = kind === "voltageSource" ? ["p", "n"] : ["n", "p"];
      inputP = positive.pins[signal];
      inputN = negative.pins[signal];
      sourceReference = positive.pins[reference];
      if (inputP === inputN || sourceReference !== negative.pins[reference]) {
        return { ok: false, diagnostics: [kind === "voltageSource"
          ? "Connect the voltage sources' n terminals to the same reference and their p terminals to distinct inputs."
          : "Connect the current sources' p terminals to the same reference and their n terminals to distinct inputs."] };
      }
      sourceIds = [positiveId, negativeId];
      reflectionPorts = [[inputP, inputN]];
    } else {
      if (!inputP || !inputN || inputP === inputN || inputP === "0" || inputN === "0") {
        return { ok: false, diagnostics: ["Choose two distinct non-ground nets for each differential port."] };
      }
      reflectionPorts = [[inputP, inputN]];
    }
    if (!outputP || !outputN || outputP === outputN || outputP === "0" || outputN === "0") {
      return { ok: false, diagnostics: ["Choose two distinct non-ground nets for each differential port."] };
    }
    const inputs = new Set([inputP, inputN]);
    const onInputPort = ({ instance, pins }: NetlistComponent) =>
      resolveComponentAnalysisModel(instance) === "voltageSource"
      && (inputs.has(pins.p) || inputs.has(pins.n))
      && [pins.p, pins.n].every(net => inputs.has(net) || net === "0");
    const circuit = sourceIds ? netlist : { ...netlist, components: netlist.components.filter(component => !onInputPort(component)) };
    const grounded = new Set(["0", ...circuit.components.flatMap(({ instance, pins }) =>
      instance.type === "vdd" && pins.vdd ? [pins.vdd] : [])]);
    const pairs = buildWindingPlan(document).coupled.size ? null : matchDifferentialCircuit(
      circuit.components.filter(({ instance }) => !sourceIds?.includes(instance.id)),
      [...reflectionPorts, [outputP, outputN]], grounded
    );
    const diagnostics: string[] = [];
    let smallSignal = ports.smallSignal;
    if (pairs) {
      const matched = matchDefaultSmallSignal(pairs, smallSignal, valueOf);
      smallSignal = matched.smallSignal;
      if (matched.assumed.length) diagnostics.push("Matched unspecified small-signal parameters: " + matched.assumed.join(", "));
      if (matched.mismatched.length) diagnostics.push("Differential parameter mismatch: " + matched.mismatched.join(", "));
    } else diagnostics.push("Differential symmetry was not verified for the selected ports.");
    const config = { inputP, inputN, outputP, outputN, smallSignal };
    const validation = validate(circuit, config, "transfer", resolution);
    if (validation.length) return { ok: false, diagnostics: validation };
    const connectivity = idealVoltageConnectivity(analysisComponents(circuit));
    if (connectivity.invalid) {
      return { ok: false, diagnostics: [connectivity.invalid.instance.ref + ": shorted or redundant ideal voltage branch."] };
    }
    for (const net of grounded) if (net !== "0") connectivity.join(net, "0");
    if (differentialInput?.kind === "currentSource" && sourceReference
      && (connectivity.connected(inputP, sourceReference) || connectivity.connected(inputN, sourceReference)
        || connectivity.connected(inputP, inputN))) {
      return { ok: false, diagnostics: ["An ideal voltage branch shorts a differential current input."] };
    }
    if (!sourceIds && (!connectivity.join(inputP, "0") || !connectivity.join(inputN, "0"))) {
      return { ok: false, diagnostics: ["An ideal voltage branch conflicts with the two reference-grounded inputs."] };
    }

    let commonToDifferential: string | undefined;
    function measure(common: boolean) {
      try {
        const positiveDrive = common ? ONE : "1/2";
        const negativeDrive = common ? ONE : "-1/2";
        const drives = sourceIds ? new Map([[sourceIds[0], positiveDrive], [sourceIds[1], negativeDrive]]) : undefined;
        const system = buildSystem(document, circuit, config, undefined, "impedance", undefined, drives);
        if (!drives) {
          system.stampVoltageSource("@mode:P", inputP, "0", positiveDrive);
          system.stampVoltageSource("@mode:N", inputN, "0", negativeDrive);
        }
        system.referenceFloatingPorts();
        if (common) {
          system.requireVoltageReference(outputP, "0");
          system.requireVoltageReference(outputN, "0");
        } else system.requireVoltageReference(outputP, outputN);
        let expression: string | undefined;
        const plus = system.nodeVar.get(outputP);
        const minus = system.nodeVar.get(outputN);
        if (common && plus !== undefined && minus !== undefined && system.variables.length <= MAX_EXACT_MINOR_ORDER) {
          try {
            expression = solveSymmetricDifferentialVoltage(system, plus, minus, 1);
          } catch {
            // The general solution also supplies both output observations.
          }
          if (expression !== undefined) commonToDifferential = ZERO;
        }
        if (expression === undefined) {
          if (common) {
            const solution = solveLinear(system);
            expression = div(add(netVoltage(solution, outputP), netVoltage(solution, outputN)), "2");
            commonToDifferential = voltageDifference(solution, outputP, outputN);
          } else expression = solveDifferentialVoltage(system, outputP, outputN);
        }
        if (expression === undefined) throw new Error("Symbolic analysis failed.");
        const current = differentialInput?.kind === "currentSource";
        const mode = common ? "cm" : "d";
        return shapedTransfer(expression, "Vout," + mode + " / " + (current ? "Iin," : "Vin,") + mode, current ? "V/A" : "V/V");
      } catch (error) {
        return { ok: false, diagnostics: [error instanceof Error ? error.message : String(error)] };
      }
    }
    const differential = measure(false);
    const common = measure(true);
    const cmrr = differential.transferExpression !== undefined && common.ok && commonToDifferential !== undefined
      ? differentialRejection(differential.transferExpression, commonToDifferential) : undefined;
    const ok = differential.ok || common.ok;
    if (!ok) diagnostics.push(...new Set([...differential.diagnostics, ...common.diagnostics]));
    return { ok, diagnostics, differentialResults: { differential, common }, cmrr };
  } catch (error) {
    return { ok: false, diagnostics: [error instanceof Error ? error.message : String(error)] };
  }
}

function differentialRejection(differential: string, commonToDifferential: string): AnalysisResult["cmrr"] {
  try {
    if (commonToDifferential === ZERO || exactRationalPolynomial(commonToDifferential).numerator === ZERO) {
      return { status: differential === ZERO || exactRationalPolynomial(differential).numerator === ZERO ? "undefined" : "infinite" };
    }
    const ratio = rawDiv(differential, commonToDifferential);
    const summary = summarizeTransfer(ratio, toTeX);
    return { status: "finite", expression: summary?.expression ?? ratio, tex: summary?.compactTex ?? toTeX(ratio) };
  } catch (error) {
    return { status: "unavailable", diagnostic: error instanceof Error ? error.message : String(error) };
  }
}

export function analyzeProbeLoop(document: SchematicDocument, selection: ProbeLoopSelection): AnalysisResult {
  try {
    const resolution = resolveSchematicNets(document);
    const netlist = extractNetlist(document, resolution);
    const probe = netlist.components.find(({ instance }) =>
      instance.id === selection.probeId && (instance.type === "iprobe" || instance.type === "diffIProbe"));
    if (!probe) return { ok: false, diagnostics: ["Select a current probe for loop analysis."] };
    const channels = probeChannels(probe);
    const ports = channels.flat();
    const fail = (message: string) => ({ ok: false, diagnostics: [message], targets: [probe.instance.id] });
    if (ports.some(net => !net || net === "0") || new Set(ports).size !== ports.length) {
      return fail("The probe terminals must be on distinct, non-ground nets. Check for wires bypassing the probe.");
    }
    if (ports.some(name => resolution.nets.get(name)?.pins.length === 1)) {
      return fail("Every probe terminal must connect to the loop circuit.");
    }
    const opened = { ...netlist, components: netlist.components.filter(({ instance }) => instance.id !== selection.probeId) };
    const [p, n] = channels[0];
    const config = { inputP: p, inputN: n, outputP: p, outputN: n, smallSignal: selection.smallSignal };
    const diagnostics = validate(opened, config, "transfer", resolution);
    if (diagnostics.length) return { ok: false, diagnostics };
    const connectivity = idealVoltageConnectivity(analysisComponents(opened));
    if (connectivity.invalid) return fail("The loop circuit contains redundant ideal voltage branches.");
    for (const { instance, pins } of opened.components) {
      if (instance.type === "vdd" && pins.vdd) connectivity.join(pins.vdd, "0");
    }
    if (ports.some(net => !connectivity.join(net, "0"))) {
      return fail("An ideal voltage branch bypasses the loop cut or fixes a probe terminal voltage.");
    }

    const paired = channels.length === 2;
    const common = selection.excitation === "common";
    const measure = (drivenSide: number) => {
      const system = buildSystem(document, opened, config, undefined, "impedance");
      const keys = channels.map((channel, index) => channel.map((net, side) => {
        const key = "@loop:" + index + ":" + side;
        const test = side !== drivenSide ? ZERO : !paired || common ? ONE : index === 0 ? "1/2" : "-1/2";
        system.stampVoltageSource(key, net, "0", test);
        return "I_" + key;
      }));
      system.referenceFloatingPorts();
      const solution = solveLinear(system);
      const outward = (side: number, cm: boolean) => paired
        ? (cm ? add : sub)(solution.get(keys[0][side])!, solution.get(keys[1][side])!)
        : solution.get(keys[0][side])!;
      return { currents: [outward(0, common), outward(1, common)],
        coupled: paired && [0, 1].some(side => exactRationalPolynomial(outward(side, !common)).numerator !== ZERO) };
    };
    // Two independent voltage clamps give the columns of the cut's Y matrix.
    // The clamp currents point out of the circuit; their common sign cancels.
    const left = measure(0);
    const right = measure(1);
    const diagonal = add(left.currents[0], right.currents[1]);
    if (exactRationalPolynomial(diagonal).numerator === ZERO) return fail("The loop return-ratio denominator is zero.");
    const result = shapedTransfer(div(add(left.currents[1], right.currents[0]), diagonal), probe.instance.ref, "A/A");
    result.loopMode = paired ? selection.excitation : "single";
    if (left.coupled || right.coupled) {
      result.diagnostics.push("The loop has differential/common-mode coupling. This result is a modal projection.");
    }
    return result;
  } catch (error) {
    return { ok: false, diagnostics: [error instanceof Error ? error.message : String(error)] };
  }
}

function shortedVoltageBranches(components: NetlistComponent[], source: NetlistComponent | undefined, selection: AnalysisPortSelection) {
  const { join, invalid } = idealVoltageConnectivity(components);
  if (invalid) return { message: invalid.instance.ref + ": shorted or redundant ideal voltage branch.", id: invalid.instance.id };
  if (!source && !join(selection.inputP, selection.inputN)) return { message: "The test voltage input is shorted by a wire or ideal voltage branch." };
}

export function analyzeClosedLoop(document: SchematicDocument, cut: ClosedLoopSelection): AnalysisResult {
  try {
    const resolution = resolveSchematicNets(document);
    const netlist = extractNetlist(document, resolution);
    const components = analysisComponents(netlist);
    const ids = [cut.forwardProbeId, cut.returnProbeId];
    const probes = ids.map(id => components.find(component => component.instance.id === id && analysisModelOf(component) === "currentProbe"));
    if (ids[0] === ids[1] || !probes.every(probe => probe !== undefined)) {
      return { ok: false, diagnostics: ["Select two distinct current probes for the loop cut."] };
    }
    const node = cut.injectionNet;
    const sides = probes.map(({ pins }) => pins.p === node ? pins.n : pins.n === node ? pins.p : undefined);
    if (!node || node === "0" || sides.some(side => !side || side === node) || sides[0] === sides[1]) {
      return { ok: false, diagnostics: ["The loop probes must connect the injection node to two distinct, unshorted sides."], targets: ids };
    }
    const bypass = netlist.components.filter(({ instance, pins }) =>
      !ids.includes(instance.id) && Object.values(pins).includes(node)
      && (resolveComponentAnalysisModel(instance) !== "annotation" || instance.type === "vdd"));
    if (bypass.length) return {
      ok: false, diagnostics: ["The injection node has branches outside the two selected probes."],
      targets: bypass.map(({ instance }) => instance.id)
    };
    const { invalid } = idealVoltageConnectivity(components);
    if (invalid) return {
      ok: false, diagnostics: [invalid.instance.ref + ": shorted or redundant ideal voltage branch at this cut."],
      targets: [invalid.instance.id]
    };
    const selection = { inputP: node, inputN: "0", outputP: node, outputN: "0", smallSignal: cut.smallSignal };
    const diagnostics = validate(netlist, selection, "transfer", resolution);
    if (diagnostics.length) return { ok: false, diagnostics };
    const system = buildSystem(document, netlist, selection, undefined, "impedance", { p: node, n: "0", branchKey: "LoopInjection" });
    system.referenceFloatingPorts();
    const solution = solveLinear(system);
    const [ix, iy] = probes.map(({ instance, pins }) => {
      const current = solution.get("I_" + instance.ref)!;
      return pins.p === node ? current : neg(current);
    });
    const loopCurrents = { ix, iy };
    if (exactRationalPolynomial(sub(add(ix, iy), ONE)).numerator !== ZERO) {
      return { ok: false, diagnostics: ["The measured loop-cut currents do not sum to the injected current."], loopCurrents, targets: ids };
    }
    if (exactRationalPolynomial(ix).numerator === ZERO) {
      return { ok: false, diagnostics: ["Loop gain is undefined because the forward current ix is zero."], loopCurrents, targets: ids };
    }
    const transfer = div(iy, ix);
    const summary = summarizeTransfer(transfer, toTeX);
    return {
      ok: true, diagnostics: [], loopCurrents, equations: system.variables,
      transferLabel: "T(s) = iy / ix", transferUnit: "A/A", transferSummary: summary,
      transferExpression: summary?.expression ?? transfer, transferTex: summary?.compactTex ?? toTeX(transfer)
    };
  } catch (error) {
    return { ok: false, diagnostics: [error instanceof Error ? error.message : String(error)] };
  }
}

export function analyzeSchematic(
  document: SchematicDocument,
  requested: AnalysisPortSelection,
  quantity: AnalysisQuantity = "all",
  frequencyHz?: number
): AnalysisResult {
  try {
    if (frequencyHz !== undefined && (!Number.isFinite(frequencyHz) || frequencyHz <= 0)) {
      return { ok: false, diagnostics: ["Enter a positive frequency in Hz."] };
    }
    const resolution = resolveSchematicNets(document);
    const netlist = extractNetlist(document, resolution);
    const components = analysisComponents(netlist);
    const source = sourceForSelection(components, requested);
    const selection = source && requested.sourceId
      ? { ...requested, inputP: source.pins.p, inputN: source.pins.n }
      : requested;
    const current = branchObservation(components, selection.currentOutput);
    const diagnostics = validate(netlist, selection, quantity, resolution);
    if (requested.sourceId && !source) diagnostics.push("Select a valid independent voltage or current source.");
    if (diagnostics.length > 0) return { ok: false, diagnostics };
    const invalid = shortedVoltageBranches(components, source, selection);
    if (invalid) return { ok: false, diagnostics: [invalid.message], targets: invalid.id ? [invalid.id] : undefined };

    const result: AnalysisResult = { ok: true, diagnostics: [] };
    if (quantity === "transfer" || quantity === "all") {
      const system = buildSystem(document, netlist, selection, source, "transfer");
      system.referenceFloatingPorts();
      if (!current) system.requireVoltageReference(selection.outputP, selection.outputN);
      const transfer: string = simplifyOutput(current
        ? branchCurrent(system, current, solveLinear(system), source?.instance.id, selection.smallSignal, netlist)
        : solveDifferentialVoltage(system, selection.outputP, selection.outputN));
      result.transferExpression = transfer;
      result.equations = system.variables;
      const inputIsCurrent = source && analysisModelOf(source) === "currentSource";
      result.transferUnit = current ? (inputIsCurrent ? "A/A" : "A/V") : (inputIsCurrent ? "V/A" : "V/V");
      const inputLabel = selection.sourceId && source
        ? (inputIsCurrent ? "I(" : "V(") + source.instance.ref + ")"
        : "V(" + selection.inputP + ", " + selection.inputN + ")";
      const outputLabel = current
        ? "I(" + current.component.instance.ref + (current.terminal
          ? current.component.instance.type === "inductor" ? current.terminal === "p" ? ", p→ct" : ", ct→n"
            : "." + current.terminal.toUpperCase()
          : ", p→n") + ")"
        : "V(" + selection.outputP + ", " + selection.outputN + ")";
      result.transferLabel = outputLabel + " / " + inputLabel;
      const structured = summarizeTransfer(transfer, toTeX);
      if (structured) {
        result.transferSummary = structured;
        result.transferExpression = structured.expression;
      }
      result.transferTex = structured?.compactTex ?? toTeX(transfer);
      if (frequencyHz !== undefined) {
        try {
          result.frequencyResponse = transferFrequencyResponse(result.transferExpression, frequencyHz);
        } catch (error) {
          result.diagnostics.push(error instanceof Error ? error.message : String(error));
        }
      }
      result.modelNotes = components.flatMap(({ instance, def }) => {
        const parameters = smallSignalParameters(instance);
        if (!parameters || instance.type === "multiply") return [];
        const fields = Object.keys(parameters).filter(name => smallSignalSetting(instance, selection.smallSignal, name) !== "off");
        const threePin = "gmb" in parameters && !def.pins.some(pin => pin.id === "b");
        const mapped = threePin ? fields.filter(name => name !== "gmb" && name !== "Csb").map(name =>
          name === "Cgb" ? "Cgb→Cgs" : name === "Cdb" ? "Cdb→Cds" : name) : fields;
        return [instance.ref + (threePin ? " (B=S)" : "") + " · " + mapped.join(", ")];
      });
    }
    const switchNotes = components.flatMap(component => analysisModelOf(component) !== "fixedSwitch" ? [] :
      fixedSwitchPlan(component.instance, {
        visiblePins: component.def.pins.map(pin => pin.id),
        controlConnected: pinId => {
          const net = resolution.nets.get(component.pins[pinId]);
          return !!net && (net.pins.length > 1 || net.wireIds.length > 0);
        }
      }).notes);
    if (switchNotes.length > 0) result.modelNotes = [...(result.modelNotes ?? []), ...switchNotes];
    const delayNotes = components.flatMap(component => analysisModelOf(component) !== "delay" ? [] :
      [delayPadeNote(component.instance)].filter((note): note is string => !!note));
    if (delayNotes.length > 0) result.modelNotes = [...(result.modelNotes ?? []), ...delayNotes];

    const computeImpedance = (p: string, n: string, branchKey: string) => {
      if (p === n) return ZERO;
      const system = buildSystem(document, netlist, selection, source, "impedance", { p, n, branchKey });
      system.referenceFloatingPorts();
      system.requireVoltageReference(p, n);
      if ([p, n].some(net => {
        const index = system.nodeVar.get(net);
        return index !== undefined && system.a[index].every(value => value === ZERO);
      })) return "Infinity";
      return simplifyOutput(voltageDifference(solveLinear(system), p, n));
    };
    if (quantity === "zin" || quantity === "all") {
      try {
        const impedance: string = computeImpedance(selection.inputP, selection.inputN, "Zin_test");
        result.inputImpedanceExpression = impedance;
        result.inputImpedanceTex = impedanceTex(impedance);
      } catch (error) {
        result.diagnostics.push("Zin · " + (error instanceof Error ? error.message : String(error)));
      }
    }
    if (!current && (quantity === "zout" || quantity === "all")) {
      try {
        const impedance: string = computeImpedance(selection.outputP, selection.outputN, "Zout_test");
        result.outputImpedanceExpression = impedance;
        result.outputImpedanceTex = impedanceTex(impedance);
      } catch (error) {
        result.diagnostics.push("Zout · " + (error instanceof Error ? error.message : String(error)));
      }
    }
    if (quantity === "zin") result.ok = result.inputImpedanceTex !== undefined;
    if (quantity === "zout") result.ok = result.outputImpedanceTex !== undefined;
    return result;
  } catch (error) {
    return { ok: false, diagnostics: [error instanceof Error ? error.message : "Symbolic analysis failed."] };
  }
}

function impedanceTex(expression: string) {
  return expression === "Infinity" ? "\\infty" : toTeX(expression);
}
