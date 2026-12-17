import { parseEngineeringValue } from "../shared/engineeringUnits";
import { activeInductorCouplings } from "./inductorCouplingModel";
import { inductorDotTerminal, inductorTap } from "./inductorModel";
import type { ComponentInstance, SchematicDocument } from "./types";

export interface WindingSegment {
  componentId: string;
  suffix: "" | "_A" | "_B";
  from: "p" | "n" | "ct";
  to: "p" | "n" | "ct";
  divisor: 1 | 4;
}

export interface WindingMutual {
  id: string;
  a: WindingSegment;
  b: WindingSegment;
  coefficient: string;
  internal: boolean;
}

export function windingSegments(instance: ComponentInstance, reverse = false): WindingSegment[] {
  const from = reverse ? "n" : "p";
  const to = reverse ? "p" : "n";
  if (inductorTap(instance) === "none") return [{ componentId: instance.id, suffix: "", from, to, divisor: 1 }];
  // With perfect internal coupling, two equal halves of L/4 give L end to end.
  return [
    { componentId: instance.id, suffix: "_A", from, to: "ct", divisor: 4 },
    { componentId: instance.id, suffix: "_B", from: "ct", to, divisor: 4 }
  ];
}

export function buildWindingPlan(document: SchematicDocument) {
  const active = document.components.filter(part => part.type === "inductor" && !part.temporarilyDeleted);
  const byId = new Map(active.map(part => [part.id, part]));
  const issues: { id: string; message: string }[] = [];
  const pairs = activeInductorCouplings(document).flatMap(coupling => {
    const a = byId.get(coupling.inductorAId)!;
    const b = byId.get(coupling.inductorBId)!;
    const raw = coupling.coefficient.trim();
    const number = parseEngineeringValue(raw);
    if (number === 0) return [];
    if (number !== null ? number > 0 && number <= 1 : /^[A-Za-z_][A-Za-z0-9_]*$/.test(raw)) {
      return [{ id: coupling.id, a, b, number, coefficient: number === null ? raw : String(number) }];
    }
    issues.push({ id: a.id, message:
      a.ref + " / " + b.ref + ': coupling coefficient "' + raw + '" must be a parameter name or a number between 0 and 1.' });
    return [];
  });
  const coupled = new Set(pairs.flatMap(({ a, b }) => [a.id, b.id]));
  const segments = new Map(active.map(part =>
    [part.id, windingSegments(part, coupled.has(part.id) && inductorDotTerminal(part) === "n")]));
  const mutual: WindingMutual[] = [];
  for (const [id, [a, b]] of segments) {
    if (b) mutual.push({ id, a, b, coefficient: "1", internal: true });
  }
  for (const pair of pairs) {
    for (const a of segments.get(pair.a.id)!) for (const b of segments.get(pair.b.id)!) {
      mutual.push({ id: pair.id, a, b, coefficient: pair.coefficient, internal: false });
    }
  }

  // Check each fully numeric coupling group. The normalized winding matrix has unit diagonal.
  const pending = new Set(coupled);
  for (const id of pending) {
    const group = new Set([id]);
    for (const member of group) for (const pair of pairs) {
      if (pair.a.id === member) group.add(pair.b.id);
      if (pair.b.id === member) group.add(pair.a.id);
    }
    group.forEach(member => pending.delete(member));
    if (group.size < 3) continue;
    const edges = pairs.filter(pair => group.has(pair.a.id));
    if (edges.some(edge => edge.number === null)) continue;
    const index = new Map([...group].map((member, i) => [member, i]));
    const matrix = Array.from({ length: group.size }, (_, row) =>
      Array.from({ length: group.size }, (_, column): number => row === column ? 1 : 0));
    for (const edge of edges) {
      const a = index.get(edge.a.id)!;
      const b = index.get(edge.b.id)!;
      matrix[a][b] = matrix[b][a] = edge.number!;
    }
    if (!positiveSemidefinite(matrix)) issues.push({ id, message:
      "The coupling coefficients for " + [...group].map(member => byId.get(member)!.ref).join(", ")
      + " do not form a physically valid inductance matrix." });
  }
  return { segments, mutual, coupled, issues };
}

function positiveSemidefinite(matrix: number[][]) {
  const tolerance = 1e-10;
  for (let i = 0; i < matrix.length; i++) {
    const pivot = matrix[i][i];
    if (pivot < -tolerance) return false;
    if (pivot <= tolerance) {
      if (matrix[i].slice(i + 1).some(value => Math.abs(value) > tolerance)) return false;
      continue;
    }
    for (let row = i + 1; row < matrix.length; row++) {
      for (let column = row; column < matrix.length; column++) {
        matrix[row][column] -= matrix[i][row] * matrix[i][column] / pivot;
      }
    }
  }
  return true;
}
