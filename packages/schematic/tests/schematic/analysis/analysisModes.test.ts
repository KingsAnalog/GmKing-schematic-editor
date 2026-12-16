import { CONTROL_PROBE_KEY } from "../../../src/schematic/controlledSourceModel";
import { readFileSync } from "node:fs";
import nerdamer from "nerdamer/all";
import { describe, expect, it } from "vitest";
import { analyzeDifferential, analyzeProbeLoop, analyzeSchematic } from "../../../src/schematic/analysis/analysis";
import { sweepFrequencyResponse } from "../../../src/schematic/analysis/frequencyResponse";
import { exactRationalPolynomial } from "../../../src/schematic/analysis/rationalPolynomial";
import { resolveComponentDef } from "../../../src/schematic/catalog";
import { componentPinPoint } from "../../../src/schematic/connectivity";
import { createSchematicDocument } from "../../../src/schematic/document/documentModel";
import { buildStructuralNetlist } from "../../../src/schematic/netlist/index";
import { parseSchematicDocumentFile, serializeSchematicDocumentFile } from "../../../src/schematic/schematicDocumentFile";
import type { ComponentInstance, ComponentType, NetLabel, Wire } from "../../../src/schematic/types";
import { component } from "../support/testHelpers";

const ports = { inputP: "INP", inputN: "INN", outputP: "OUTP", outputN: "OUTN" };

function importExample(name: string) {
  return parseSchematicDocumentFile(readFileSync(new URL(
    "../../../../../examples/symbolic-analysis/differential/" + name + ".sch.json", import.meta.url
  ), "utf8"));
}

function expectExact(actual: string, expected: string) {
  const a = exactRationalPolynomial(actual);
  const e = exactRationalPolynomial(expected);
  expect(nerdamer("expand((" + a.numerator + ")*(" + e.denominator + ")-(" + e.numerator + ")*(" + a.denominator + "))").toString()).toBe("0");
}

type PlaceBranch = (type: ComponentType, ref: string, nets: Record<string, string>, value?: string, probe?: string) => void;

function labeledCircuit(build: (place: PlaceBranch) => void) {
  const components: ComponentInstance[] = [];
  const wires: Wire[] = [];
  const netLabels: NetLabel[] = [];
  const place: PlaceBranch = (type, ref, nets, value, probe) => {
    const i = components.length;
    const part = component(type, ref, 220 * (i % 4 + 1), 200 * Math.floor(i / 4 + 1));
    const { valueKey } = resolveComponentDef(part);
    if (valueKey && value !== undefined) part.values[valueKey] = value;
    if (probe) part.values[CONTROL_PROBE_KEY] = probe;
    components.push(part);
    for (const { id } of resolveComponentDef(part).pins) {
      const start = componentPinPoint(part, id);
      const point = { x: start.x + 20 * Math.sign(start.x - part.x), y: start.y + (start.x === part.x ? 20 * Math.sign(start.y - part.y) : 0) };
      const wireId = ref + "-" + id;
      wires.push({ id: wireId, points: [start, point], routeMode: "orthogonal" });
      netLabels.push({ id: "label-" + wireId, name: nets[id], attachment: { wireId, point } });
    }
  };
  build(place);
  return createSchematicDocument({ components, wires, netLabels });
}

function feedbackFixture(paired: boolean, bypass = false) {
  return labeledCircuit(place => {
    if (paired) {
      place("diffIProbe", "IP1", { pPlus: "XP", nPlus: "YP", pMinus: "XN", nMinus: "YN" });
      place("diffOta", "G1", { inp: "XP", inn: "XN", outp: "YP", outn: "YN" }, "GF");
      place("resistor", "R3", { p: "XN", n: "0" }, "RX");
      place("resistor", "R4", { p: "YN", n: "0" }, "RY");
      place("voltageProbe", "VP3", { p: "YN", n: "0" });
      place("vccs", "G3", { p: "XN", n: "0" }, "GR", "VP3");
    } else {
      place("iprobe", "IP1", { p: "XP", n: bypass ? "XP" : "YP" });
      place("voltageProbe", "VP1", { p: "XP", n: "0" });
      place("vccs", "G1", { p: "YP", n: "0" }, "GF", "VP1");
    }
    place("resistor", "R1", { p: "XP", n: "0" }, "RX");
    place("resistor", "R2", { p: "YP", n: "0" }, "RY");
    place("capacitor", "C1", { p: "YP", n: paired ? "YN" : "0" }, "CL");
    place("voltageProbe", "VP2", { p: "YP", n: "0" });
    place("vccs", "G2", { p: "XP", n: "0" }, "GR", "VP2");
  });
}

function sourcePairFixture(
  kind: "voltageSource" | "currentSource",
  connections = [{ input: "OUTP", reference: "0" }, { input: "OUTN", reference: "0" }],
  loads = ["RL", "RL"]
) {
  return labeledCircuit(place => {
    for (const [index, output] of ["OUTP", "OUTN"].entries()) {
      const id = String(index + 1);
      const { input, reference } = connections[index];
      const pins = kind === "voltageSource" ? { p: input, n: reference } : { p: reference, n: input };
      place(kind, (kind === "voltageSource" ? "V" : "I") + id, pins, "7");
      place("resistor", "R" + id, { p: output, n: "0" }, loads[index]);
      place("capacitor", "C" + id, { p: output, n: "0" }, "CL");
    }
    place("currentSource", "I3", { p: "OUTP", n: "0" }, "9");
  });
}

describe("differential and probe loop modes", () => {
  it.each([
    ["voltageSource", "V1", "V2", "V/V", "1"],
    ["currentSource", "I1", "I2", "V/A", "RL/(1+s*CL*RL)"]
  ] as const)("drives a pair of %s components at the selected modal amplitudes", (kind, positiveId, negativeId, unit, gain) => {
    const doc = sourcePairFixture(kind);
    const selection = { ...ports, differentialInput: { kind, positiveId, negativeId } };
    const result = analyzeDifferential(doc, selection);
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    for (const response of Object.values(result.differentialResults!)) {
      expect(response.ok, response.diagnostics.join(" ")).toBe(true);
      expect(response.transferUnit).toBe(unit);
      expectExact(response.transferExpression!, gain);
    }
    const reversed = analyzeDifferential(doc, { ...selection, differentialInput: { kind, positiveId: negativeId, negativeId: positiveId } });
    expectExact(reversed.differentialResults!.differential.transferExpression!, "-(" + gain + ")");
    expectExact(reversed.differentialResults!.common.transferExpression!, gain);
  });

  it("rejects repeated, missing, and mixed source selections", () => {
    const doc = sourcePairFixture("voltageSource");
    for (const negativeId of ["V1", "", "I3"]) {
      const result = analyzeDifferential(doc, { ...ports, differentialInput: { kind: "voltageSource", positiveId: "V1", negativeId } });
      expect(result.ok).toBe(false);
      expect(result.diagnostics).toContain("Choose two distinct independent sources of the selected type.");
    }
  });

  it.each(["voltageSource", "currentSource"] as const)("rejects ambiguous or reversed %s source pairs", kind => {
    const ids = kind === "voltageSource" ? ["V1", "V2"] : ["I1", "I2"];
    const normal = { input: "OUTP", reference: "0" };
    const reverse = { input: "0", reference: "OUTN" };
    for (const [first, second] of [
      [normal, reverse],
      [{ input: "0", reference: "OUTP" }, reverse],
      [normal, { input: "OUTN", reference: "OUTP" }],
      [normal, { input: "OUTN", reference: "OTHER" }],
      [normal, normal]
    ]) {
      const result = analyzeDifferential(sourcePairFixture(kind, [first, second]), {
        ...ports, differentialInput: { kind, positiveId: ids[0], negativeId: ids[1] }
      });
      expect(result.ok).toBe(false);
      expect(result.differentialResults).toBeUndefined();
      expect(result.diagnostics[0]).toContain("the same reference");
    }
    const shorted = analyzeDifferential(sourcePairFixture(kind, [normal, { input: "0", reference: "0" }]), {
      ...ports, differentialInput: { kind, positiveId: ids[0], negativeId: ids[1] }
    });
    expect(shorted.ok).toBe(false);
    expect(shorted.diagnostics[0]).toContain("two distinct nets");
  });

  it("computes finite signed rejection from the same differential output for both drives", () => {
    const result = analyzeDifferential(sourcePairFixture("currentSource", undefined, ["1", "2"]), {
      ...ports, differentialInput: { kind: "currentSource", positiveId: "I1", negativeId: "I2" }
    });
    expect(result.cmrr?.status).toBe("finite");
    if (result.cmrr?.status !== "finite") throw new Error("Expected a symbolic CMRR");
    expectExact(result.cmrr.expression, "-(3+4*s*CL)/2");
    expectExact(result.differentialResults!.common.transferExpression!, "(3+4*s*CL)/(2*(1+s*CL)*(1+2*s*CL))");
  });

  it("rejects a current-source input shorted through a zero-volt probe", () => {
    const doc = labeledCircuit(place => {
      place("currentSource", "I1", { p: "0", n: "OUTP" });
      place("currentSource", "I2", { p: "0", n: "OUTN" });
      place("iprobe", "IP1", { p: "OUTP", n: "0" });
      place("resistor", "R1", { p: "OUTN", n: "0" }, "RL");
    });
    const result = analyzeDifferential(doc, {
      ...ports, differentialInput: { kind: "currentSource", positiveId: "I1", negativeId: "I2" }
    });
    expect(result).toMatchObject({ ok: false, diagnostics: ["An ideal voltage branch shorts a differential current input."] });
  });

  it("reports undefined rejection when neither drive reaches the output", () => {
    const doc = sourcePairFixture("voltageSource", [{ input: "INP", reference: "0" }, { input: "INN", reference: "0" }]);
    const result = analyzeDifferential(doc, {
      ...ports, differentialInput: { kind: "voltageSource", positiveId: "V1", negativeId: "V2" }
    });
    expect(result.cmrr).toEqual({ status: "undefined" });
  });
  it("matches unspecified transistors and computes both gains on the real long-tail circuit", () => {
    const result = analyzeDifferential(importExample("nmos-long-tail"), ports);
    const { differential, common } = result.differentialResults!;
    expect(result.diagnostics.join(" ")).toContain("M1 / M2");
    expect(result.diagnostics.join(" ")).not.toContain("mismatch");
    expect(differential.ok, differential.diagnostics.join(" ")).toBe(true);
    expect(common.ok, common.diagnostics.join(" ")).toBe(true);
    expectExact(differential.transferExpression!, "-gm_M1*RL*ro_M1/(RL+ro_M1+s*CL*RL*ro_M1)");
    expectExact(common.transferExpression!, "-gm_M1*RL*ro_M1/(RL+(ro_M1+2*RT*(1+gm_M1*ro_M1))*(1+s*CL*RL))");
    expect(differential.transferSummary?.denominator.coefficients).toHaveLength(2);
    expect(common.transferSummary?.denominator.coefficients).toHaveLength(2);
    expect(result.cmrr).toEqual({ status: "infinite" });
  });

  it("warns about unequal explicit parameters and retains them in the solved response", () => {
    const result = analyzeDifferential(importExample("nmos-long-tail"), {
      ...ports, smallSignal: { M1: { gm: "G1", ro: "off" }, M2: { gm: "G2", ro: "off" } }
    });
    expect(result.diagnostics.join(" ")).toContain("Differential parameter mismatch: M1 / M2");
    const { differential, common } = result.differentialResults!;
    expect(common.ok).toBe(true);
    const denominator = "2*(1+RT*(G1+G2))*(1+s*RL*CL)";
    expectExact(differential.transferExpression!, "-RL*(G1+G2+4*RT*G1*G2)/(" + denominator + ")");
    expectExact(common.transferExpression!, "-RL*(G1+G2)/(" + denominator + ")");
    expect(differential.transferSummary?.denominator.coefficients).toHaveLength(2);
    expect(common.transferSummary?.denominator.coefficients).toHaveLength(2);
    expect(result.cmrr?.status).toBe("finite");
    if (result.cmrr?.status !== "finite") throw new Error("Expected finite rejection with gm mismatch");
    expectExact(result.cmrr.expression, "(G1+G2+4*RT*G1*G2)/(2*(G1-G2))");
  });

  it("recognizes a fully differential OTA and reports zero output common-mode gain", () => {
    const result = analyzeDifferential(importExample("fully-differential-ota-c"), ports);
    expect(result.diagnostics).toEqual([]);
    expectExact(result.differentialResults!.differential.transferExpression!, "-2*GT*RL/(1+2*s*RL*CL)");
    expect(result.differentialResults!.common.transferExpression).toBe("0");
    expect(result.cmrr).toEqual({ status: "infinite" });
  });

  it.each(["E", "e", "pi", "i", "Infinity", "NaN", "2*E"])("rejects reserved component symbols (%s)", value => {
    const doc = labeledCircuit(place => {
      place("voltageSource", "V1", { p: "IN", n: "0" }, "1");
      place("resistor", "R1", { p: "IN", n: "OUT" }, value);
      place("resistor", "R2", { p: "OUT", n: "0" }, "E1");
    });
    const result = analyzeSchematic(doc, { sourceId: "V1", inputP: "", inputN: "", outputP: "OUT", outputN: "0" }, "transfer");
    expect(result.ok).toBe(false);
    expect(result.transferExpression).toBeUndefined();
    expect(result.diagnostics[0]).toContain('R1: "' + value.replace("2*", "") + '" is reserved in symbolic analysis');
  });

  it("keeps E1 and ordinary parameter names symbolic", () => {
    const doc = labeledCircuit(place => {
      place("voltageSource", "V1", { p: "IN", n: "0" }, "1");
      place("resistor", "R1", { p: "IN", n: "OUT" }, "A+B+C+D");
      place("resistor", "R2", { p: "OUT", n: "0" }, "E1");
    });
    const result = analyzeSchematic(doc, { sourceId: "V1", inputP: "", inputN: "", outputP: "OUT", outputN: "0" }, "transfer");
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    expectExact(result.transferExpression!, "E1/(A+B+C+D+E1)");
  });

  it("uses both forward and reverse transmission at a single current probe", () => {
    const result = analyzeProbeLoop(feedbackFixture(false), { probeId: "IP1", excitation: "differential" });
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    expect(result.loopMode).toBe("single");
    expectExact(result.transferExpression!, "(GF+GR)*RX*RY/(RX+RY+s*CL*RX*RY)");
    expect(analyzeProbeLoop(feedbackFixture(false, true), { probeId: "IP1", excitation: "differential" }).diagnostics[0])
      .toContain("bypassing");
  });

  it("serializes one four-pin probe, keeps both DC shorts in the netlist, and separates loop modes", () => {
    const doc = parseSchematicDocumentFile(serializeSchematicDocumentFile(feedbackFixture(true)));
    const probe = doc.components.find(item => item.id === "IP1")!;
    expect(probe.type).toBe("diffIProbe");
    expect(resolveComponentDef(probe).pins.map(pin => pin.id)).toEqual(["pPlus", "nPlus", "pMinus", "nMinus"]);
    const netlist = buildStructuralNetlist(doc);
    expect(netlist.instances.filter(item => item.componentId === probe.id).map(item => item.nodes)).toEqual([
      ["XP", "YP"], ["XN", "YN"]
    ]);
    const differential = analyzeProbeLoop(doc, { probeId: "IP1", excitation: "differential" });
    const common = analyzeProbeLoop(doc, { probeId: "IP1", excitation: "common" });
    expect(differential.ok, differential.diagnostics.join(" ")).toBe(true);
    expect(common.ok, common.diagnostics.join(" ")).toBe(true);
    expectExact(differential.transferExpression!, "(2*GF+GR)*RX*RY/(RX+RY+2*s*CL*RX*RY)");
    expectExact(common.transferExpression!, "GR*RX*RY/(RX+RY)");
    expect(analyzeSchematic(doc, { inputP: "XP", inputN: "XN", outputP: "YP", outputN: "YN" }, "transfer")
      .transferExpression).toBe("1");
  });
});

describe("differential frequency sweeps", () => {
  it("keeps the differential curve while representing a zero common-mode response", () => {
    const result = analyzeDifferential(importExample("fully-differential-ota-c"), ports);
    const options = {
      startHz: 1e3, stopHz: 1e8, points: 33,
      parameters: { GT: 0.01, RL: 1e4, CL: 1e-9 }
    };
    const differential = result.differentialResults!.differential;
    const common = result.differentialResults!.common;
    const differentialSweep = sweepFrequencyResponse(
      differential.transferSummary, differential.transferExpression, options
    );
    const commonSweep = sweepFrequencyResponse(
      common.transferSummary, common.transferExpression, options
    );
    expect(differentialSweep.diagnostics).toEqual([]);
    expect(differentialSweep.samples.every(Boolean)).toBe(true);
    const low = differentialSweep.samples[0]!;
    const omegaTau = 2 * Math.PI * low.frequencyHz * 2 * 1e4 * 1e-9;
    expect(low.magnitude).toBeCloseTo(200 / Math.sqrt(1 + omegaTau ** 2), 8);
    expect(low.magnitudeDb).toBeCloseTo(20 * Math.log10(200 / Math.sqrt(1 + omegaTau ** 2)), 8);
    expect(low.phaseDeg).toBeCloseTo(Math.atan2(200 * omegaTau, -200) * 180 / Math.PI, 7);
    expect(commonSweep.samples).toHaveLength(33);
    expect(commonSweep.samples.every(sample => sample === null)).toBe(true);
    expect(commonSweep.diagnostics).toEqual(["Zero transfer function in the sweep range."]);
    expect(differentialSweep.diagnostics).toEqual([]);
  });
});
