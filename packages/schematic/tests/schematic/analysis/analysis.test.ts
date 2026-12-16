import { exactRationalPolynomial } from "../../../src/schematic/analysis/rationalPolynomial";
import { resolveComponentDef } from "../../../src/schematic/catalog";
import { fixtureDocument } from "../support/fixtureDocument";
import { describe, expect, it } from "vitest";
import { analyzeSchematic } from "../../../src/schematic/analysis/analysis";
import { sweepFrequencyResponse } from "../../../src/schematic/analysis/frequencyResponse";
import { componentPinPoint } from "../../../src/schematic/netlist";
import { buildStructuralNetlist, printNetlist } from "../../../src/schematic/netlist/index";
import type { AnalysisTransferSummary, ComponentInstance, NetLabel, SchematicDocument } from "../../../src/schematic/types";
import { fixtureWire } from "../support/fixtures";
import { slowIt } from "../../support/slowTest";
import {
  component,
  expectEquivalentBySamples,
  netAt,
  pinNet
} from "../support/testHelpers";

describe("symbolic MNA", () => {
  it("computes R driving-point impedance", () => {
    const doc: SchematicDocument = fixtureDocument({

      junctionAppearances: [],
      netLabels: [],
      notes: [],
      junctions: [],
      wires: [],
      components: [
        component("voltageSource", "V1", 40, 0),
        component("resistor", "R1", 40, 0),
        component("gnd", "GND1", 80, 20)
      ]
    });
    const input = netAt(doc, 0, 0);
    const result = analyzeSchematic(doc, { inputP: input, inputN: "0", outputP: input, outputN: "0" });
    expect(result.ok).toBe(true);
    expect(result.transferExpression).toBe("1");
    expect(result.inputImpedanceExpression).toContain("R1");
    expect(result.outputImpedanceExpression).toBe("0");
  });

  it("requires an explicit ground or a net label named 0 for symbolic analysis", () => {
    const doc: SchematicDocument = fixtureDocument({

      junctionAppearances: [],
      netLabels: [],
      notes: [],
      junctions: [],
      wires: [],
      components: [component("voltageSource", "V1", 40, 0), component("resistor", "R1", 40, 0)]
    });
    const port = netAt(doc, 80, 0);
    const result = analyzeSchematic(doc, { inputP: port, inputN: "0", outputP: port, outputN: "0" });
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join(" ")).toContain("No reference ground");
  });

  it("computes direct admittance and branch current with a symbolic siemens value", () => {
    const y = component("admittance", "Y1", 40, 0);
    y.values.main = "Gload";
    const doc = fixtureDocument({ components: [y, component("gnd", "GND1", 80, 20)] });
    const input = netAt(doc, 0, 0);
    const result = analyzeSchematic(doc, { inputP: input, inputN: "0", outputP: input,
      outputN: "0", currentOutput: JSON.stringify([y.id]) });
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    expect(result.transferExpression).toBe("Gload");
    expect(result.inputImpedanceExpression).toBe("Gload^(-1)");
  });

  it.each(["impedance", "admittance"] as const)("uses the frequency-derived elements in %s analysis", type => {
    const z = type === "impedance";
    const part = component(type, z ? "Z1" : "Y1", 40, 0);
    part.values = { "complex:real": z ? "10" : "0.1", "complex:imaginary": z ? "10" : "0.1",
      "complex:frequency": "1" };
    const doc = fixtureDocument({ components: [part, component("gnd", "GND1", 80, 20)] });
    const input = netAt(doc, 0, 0);
    const result = analyzeSchematic(doc, { inputP: input, inputN: "0", outputP: input, outputN: "0",
      currentOutput: JSON.stringify([part.id]) });
    expect(result.ok, result.diagnostics.join(" ")).toBe(true);
    const gain = z ? "1/(10+10*s/(2*pi))" : "0.1+0.1*s/(2*pi)";
    expectEquivalentBySamples(result.transferExpression ?? "", gain);
  });

  it("supports C and L admittances in s-domain", () => {
    const capacitorDoc: SchematicDocument = fixtureDocument({

      junctionAppearances: [],
      netLabels: [],
      notes: [],
      junctions: [],
      wires: [],
      components: [
        component("voltageSource", "V1", 40, 0),
        component("capacitor", "C1", 40, 0),
        component("gnd", "GND1", 80, 20)
      ]
    });
    const capInput = netAt(capacitorDoc, 0, 0);
    const cap = analyzeSchematic(capacitorDoc, { inputP: capInput, inputN: "0", outputP: capInput, outputN: "0" });
    expect(cap.ok).toBe(true);
    expect(cap.inputImpedanceExpression).toContain("C1");
    expect(cap.inputImpedanceExpression).toContain("s");
    expect(cap.inputImpedanceTex).toContain("C_{1}");

    const inductorDoc: SchematicDocument = fixtureDocument({

      junctionAppearances: [],
      netLabels: [],
      notes: [],
      junctions: [],
      wires: [],
      components: [
        component("voltageSource", "V1", 40, 0),
        component("inductor", "L1", 40, 0),
        component("gnd", "GND1", 80, 20)
      ]
    });
    const indInput = netAt(inductorDoc, 0, 0);
    const ind = analyzeSchematic(inductorDoc, { inputP: indInput, inputN: "0", outputP: indInput, outputN: "0" });
    expect(ind.ok).toBe(true);
    expect(ind.inputImpedanceExpression).toContain("L1");
    expect(ind.inputImpedanceExpression).toContain("s");
  });

  function windingFixture(tap: boolean, flip = false, floating = false) {
    const primary = component("inductor", "L1", 200, 100);
    const secondary = component("inductor", "L2", 400, 100);
    const load = component("resistor", "RL", 600, 100);
    const source = component("voltageSource", "V1", 800, 100);
    if (tap) primary.values.inductorTap = "top";
    secondary.values.inductorDot = flip ? "n" : "p";
    const reference = floating ? "SEC" : "0";
    const devices = [
      [primary, { p: "IN", n: "0", ct: "TAP" }], [secondary, { p: "OUT", n: reference }],
      [load, { p: "OUT", n: reference }], [source, { p: "IN", n: "0" }]
    ] as const;
    const netLabels: NetLabel[] = [];
    const wires = devices.flatMap(([part, names]) => resolveComponentDef(part).pins.map(pin => {
      const start = componentPinPoint(part, pin.id);
      const end = { x: start.x + Math.sign(pin.x) * 20, y: start.y + Math.sign(pin.y) * 20 };
      const id = part.id + "-" + pin.id;
      netLabels.push({ id: "label-" + id, name: (names as Record<string, string>)[pin.id], attachment: { wireId: id, point: end } });
      return fixtureWire(id, [start, end]);
    }));
    return fixtureDocument({
      components: [primary, secondary, load, source], wires, netLabels,
      inductorCouplings: [{
        id: "coupling-12", inductorAId: primary.id, inductorBId: secondary.id, coefficient: "k12",
        coefficientAuto: false, labelMode: "coefficient", showLabel: true, showArc: true, showCore: false, arcFlipped: false
      }]
    });
  }

  function exactMatch(expression: string | undefined, expected: string) {
    expect(expression).toBeDefined();
    expect(exactRationalPolynomial("(" + expression + ")-(" + expected + ")").numerator).toBe("0");
  }

  it("uses L end to end, L/4 per half, and exposes both oriented section currents", () => {
    const doc = windingFixture(true);
    doc.inductorCouplings = [];
    const ports = { inputP: "IN", inputN: "0", outputP: "TAP", outputN: "0" };
    const full = analyzeSchematic(doc, ports);
    expect(full.ok, full.diagnostics.join(" ")).toBe(true);
    exactMatch(full.transferExpression, "1/2");
    exactMatch(full.inputImpedanceExpression, "s*L1");
    // The unselected V1 shorts the full winding during a Zin test. Remove it for this half measurement.
    const detached = { ...doc, components: doc.components.filter(part => part.id !== "V1") };
    const freeHalf = analyzeSchematic(detached, { ...ports, inputP: "TAP" }, "zin");
    expect(freeHalf.ok, freeHalf.diagnostics.join(" ")).toBe(true);
    exactMatch(freeHalf.inputImpedanceExpression, "s*L1/4");
    for (const terminal of ["p", "n"]) {
      const current = analyzeSchematic(doc, { ...ports, currentOutput: JSON.stringify(["L1", terminal]) }, "transfer");
      expect(current.ok, current.diagnostics.join(" ")).toBe(true);
      exactMatch(current.transferExpression, "1/(s*L1)");
    }
  });

  it.each([[false, false, false], [true, true, false], [true, false, true]] as const)(
    "matches the exact loaded transformer transfer and input impedance (tap %s, reversed dot %s, floating %s)",
    (tap, flip, floating) => {
      const doc = windingFixture(tap, flip, floating);
      const ports = { inputP: "IN", inputN: "0", outputP: "OUT", outputN: floating ? "SEC" : "0" };
      const result = analyzeSchematic(doc, ports);
      expect(result.ok, result.diagnostics.join(" ")).toBe(true);
      const m = "k12*sqrt(L1*L2)";
      const denom = "RL+s*L2*(1-k12^2)";
      exactMatch(result.transferExpression, (flip ? "-" : "") + m + "*RL/(L1*(" + denom + "))");
      exactMatch(result.inputImpedanceExpression, "s*L1-s^2*k12^2*L1*L2/(RL+s*L2)");
      if (floating) {
        const singleEnded = analyzeSchematic(doc, { ...ports, outputN: "0" }, "transfer");
        expect(singleEnded.diagnostics.join(" ")).toContain("electrically isolated");
      }
    });

  it("renders a first-order RC low-pass transfer in simplified form", () => {
    const doc: SchematicDocument = fixtureDocument({

      junctionAppearances: [],
      netLabels: [],
      notes: [],
      junctions: [],
      wires: [],
      components: [
        component("resistor", "R1", 40, 0),
        component("capacitor", "C1", 80, 40, 90),
        component("gnd", "GND1", 80, 100)
      ]
    });
    const input = netAt(doc, 0, 0);
    const output = netAt(doc, 80, 0);
    const common = netAt(doc, 80, 80);
    const result = analyzeSchematic(doc, { inputP: input, inputN: common, outputP: output, outputN: common });
    expect(result.ok, result.diagnostics.join("; ")).toBe(true);
    expect(result.transferExpression).toBe("(1+C1*R1*s)^(-1)");
    expect(result.transferTex).not.toContain("\\frac{1}{R_{1}}");
  });

  it("keeps op amp symbols as ideal voltage outputs", () => {
    const singleEndedDoc: SchematicDocument = fixtureDocument({

      junctionAppearances: [],
      netLabels: [],
      notes: [],
      junctions: [],
      wires: [
        { id: "opamp-minus-ground", routeMode: "orthogonal", points: [{ x: 60, y: 40 }, { x: 140, y: 40 }, { x: 140, y: 0 }] }
      ],
      components: [
        component("voltageSource", "V1", 100, 0),
        component("gnd", "GND1", 140, 20),
        component("opAmp", "Aop1", 120, 20),
        component("resistor", "RL", 220, 20),
        component("gnd", "GND2", 260, 40)
      ]
    });
    const singleInput = netAt(singleEndedDoc, 60, 0);
    const singleOutput = pinNet(singleEndedDoc, "Aop1", "out");
    const single = analyzeSchematic(singleEndedDoc, { inputP: singleInput, inputN: "0", outputP: singleOutput, outputN: "0" });
    expect(single.ok, single.diagnostics.join("; ")).toBe(true);
    expectEquivalentBySamples(single.transferExpression ?? "", "Aop1");
    expectEquivalentBySamples(single.outputImpedanceExpression ?? "", "0");

    const differentialDoc: SchematicDocument = fixtureDocument({

      junctionAppearances: [],
      netLabels: [],
      notes: [],
      junctions: [],
      wires: [
        { id: "diffamp-minus-ground", routeMode: "orthogonal", points: [{ x: 80, y: 80 }, { x: 160, y: 80 }, { x: 160, y: 40 }] },
        { id: "out-upper", routeMode: "orthogonal", points: [{ x: 180, y: 40 }, { x: 240, y: 40 }, { x: 240, y: 20 }] },
        { id: "out-lower", routeMode: "orthogonal", points: [{ x: 180, y: 80 }, { x: 240, y: 80 }, { x: 240, y: 100 }] }
      ],
      components: [
        component("voltageSource", "V1", 120, 40),
        component("gnd", "GND1", 160, 60),
        component("diffAmp", "Ad1", 160, 60),
        component("resistor", "RL", 240, 60, 90),
        component("gnd", "GND2", 240, 120)
      ]
    });
    const differentialInput = netAt(differentialDoc, 80, 40);
    const differentialOutputP = pinNet(differentialDoc, "Ad1", "outp");
    const differentialOutputN = pinNet(differentialDoc, "Ad1", "outn");
    const differential = analyzeSchematic(differentialDoc, {
      inputP: differentialInput,
      inputN: "0",
      outputP: differentialOutputP,
      outputN: differentialOutputN
    });
    expect(differential.ok, differential.diagnostics.join("; ")).toBe(true);
    expectEquivalentBySamples(differential.transferExpression ?? "", "Ad1");
    expectEquivalentBySamples(differential.outputImpedanceExpression ?? "", "0");
  });

  it("stamps OTA symbols as transconductance outputs instead of ideal voltage outputs", () => {
    const singleEndedDoc: SchematicDocument = fixtureDocument({

      junctionAppearances: [],
      netLabels: [],
      notes: [],
      junctions: [],
      wires: [
        { id: "ota-minus-ground", routeMode: "orthogonal", points: [{ x: 60, y: 40 }, { x: 140, y: 40 }, { x: 140, y: 0 }] }
      ],
      components: [
        component("voltageSource", "V1", 100, 0),
        component("gnd", "GND1", 140, 20),
        component("ota", "Gm1", 120, 20),
        component("resistor", "RL", 190, 20),
        component("gnd", "GND2", 230, 40)
      ]
    });
    const singleInput = netAt(singleEndedDoc, 60, 0);
    const singleOutput = pinNet(singleEndedDoc, "Gm1", "out");
    const single = analyzeSchematic(singleEndedDoc, { inputP: singleInput, inputN: "0", outputP: singleOutput, outputN: "0" });
    expect(single.ok, single.diagnostics.join("; ")).toBe(true);
    expectEquivalentBySamples(single.transferExpression ?? "", "-(Gm1*RL)");
    expectEquivalentBySamples(single.outputImpedanceExpression ?? "", "RL");

    const differentialDoc: SchematicDocument = fixtureDocument({

      junctionAppearances: [],
      netLabels: [],
      notes: [],
      junctions: [],
      wires: [
        { id: "diffota-minus-ground", routeMode: "orthogonal", points: [{ x: 80, y: 80 }, { x: 160, y: 80 }, { x: 160, y: 40 }] },
        { id: "out-upper", routeMode: "orthogonal", points: [{ x: 170, y: 40 }, { x: 240, y: 40 }, { x: 240, y: 20 }] },
        { id: "out-lower", routeMode: "orthogonal", points: [{ x: 170, y: 80 }, { x: 240, y: 80 }, { x: 240, y: 100 }] }
      ],
      components: [
        component("voltageSource", "V1", 120, 40),
        component("gnd", "GND1", 160, 60),
        component("diffOta", "Gm1", 160, 60),
        component("resistor", "RL", 240, 60, 90),
        component("gnd", "GND2", 240, 120)
      ]
    });
    const differentialInput = netAt(differentialDoc, 80, 40);
    const differentialOutputP = pinNet(differentialDoc, "Gm1", "outp");
    const differentialOutputN = pinNet(differentialDoc, "Gm1", "outn");
    const differential = analyzeSchematic(differentialDoc, {
      inputP: differentialInput,
      inputN: "0",
      outputP: differentialOutputP,
      outputN: differentialOutputN
    });
    expect(differential.ok, differential.diagnostics.join("; ")).toBe(true);
    expectEquivalentBySamples(differential.transferExpression ?? "", "-(Gm1*RL)");
    expectEquivalentBySamples(differential.outputImpedanceExpression ?? "", "RL");
  });

  it("reports floating MOS terminals", () => {
    const doc: SchematicDocument = fixtureDocument({

      junctionAppearances: [],
      netLabels: [],
      notes: [],
      junctions: [],
      wires: [],
      components: [component("nmos", "M1", 0, 0), component("gnd", "GND1", 34, 54)]
    });
    const result = analyzeSchematic(doc, { inputP: "n1", inputN: "0", outputP: "n1", outputN: "0" });
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join(" ")).toMatch(/M1\..*small-signal terminal is floating/);
  });

  it("reports floating BJT terminals", () => {
    const doc: SchematicDocument = fixtureDocument({
       junctionAppearances: [], netLabels: [], notes: [],
      junctions: [], wires: [],
      components: [component("npn", "Q1", 0, 0), component("gnd", "GND1", 0, 80)]
    });
    const result = analyzeSchematic(doc, { inputP: "n1", inputN: "0", outputP: "n1", outputN: "0" });
    expect(result.ok).toBe(false);
    expect(result.diagnostics.join(" ")).toMatch(/Q1\..*small-signal terminal is floating/);
  });

  it("solves a source-free third-order passive RC low-pass network and matches manual formulas", () => {
    const doc: SchematicDocument = fixtureDocument({

      junctionAppearances: [],
      netLabels: [],
      notes: [],
      junctions: [],
      wires: [
        { id: "vin-r1", routeMode: "orthogonal", points: [{ x: 80, y: 200 }, { x: 120, y: 200 }] },
        { id: "n1-r2", routeMode: "orthogonal", points: [{ x: 200, y: 200 }, { x: 220, y: 200 }] },
        { id: "n2-r3", routeMode: "orthogonal", points: [{ x: 300, y: 200 }, { x: 320, y: 200 }] },
        { id: "ground-bus", routeMode: "orthogonal", points: [{ x: 80, y: 280 }, { x: 400, y: 280 }] },
        { id: "out-stub", routeMode: "orthogonal", points: [{ x: 400, y: 200 }, { x: 440, y: 200 }] }
      ],
      components: [
        component("resistor", "R1", 160, 200),
        component("resistor", "R2", 260, 200),
        component("resistor", "R3", 360, 200),
        component("capacitor", "C1", 200, 240, 90),
        component("capacitor", "C2", 300, 240, 90),
        component("capacitor", "C3", 400, 240, 90),
        component("gnd", "GND1", 80, 300)
      ]
    });
    const input = netAt(doc, 80, 200);
    const common = netAt(doc, 80, 280);
    const output = netAt(doc, 440, 200);
    const result = analyzeSchematic(doc, { inputP: input, inputN: common, outputP: output, outputN: common });
    expect(result.ok, result.diagnostics.join("; ")).toBe(true);
    expect(result.transferExpression).not.toMatch(/\b[ V_]*x\d+\b|V_n/);
    expect(result.inputImpedanceExpression).not.toMatch(/\b[ V_]*x\d+\b|V_n/);
    expect(result.outputImpedanceExpression).not.toMatch(/\b[ V_]*x\d+\b|V_n/);

    const z3 = "1/(s*C3)";
    const z2 = `1/(s*C2+1/(R3+(${z3})))`;
    const z1 = `1/(s*C1+1/(R2+(${z2})))`;
    const expectedTransfer = `((${z1})/(R1+(${z1})))*((${z2})/(R2+(${z2})))*((${z3})/(R3+(${z3})))`;
    const expectedInputImpedance = `R1+(${z1})`;
    const zLeft1 = "1/(1/R1+s*C1)";
    const zLeft2 = `1/(s*C2+1/(R2+(${zLeft1})))`;
    const expectedOutputImpedance = `1/(s*C3+1/(R3+(${zLeft2})))`;

    expectEquivalentBySamples(result.transferExpression ?? "", expectedTransfer);
    expectEquivalentBySamples(result.inputImpedanceExpression ?? "", expectedInputImpedance);
    expectEquivalentBySamples(result.outputImpedanceExpression ?? "", expectedOutputImpedance);
  });

  slowIt("solves a third-order passive C-L-C low-pass fixture symbolically", () => {
    const doc: SchematicDocument = fixtureDocument({

      junctionAppearances: [],
      netLabels: [],
      notes: [],
      junctions: [],
      wires: [
        { id: "ground-bus", routeMode: "orthogonal", points: [{ x: 0, y: 80 }, { x: 160, y: 80 }] }
      ],
      components: [
        component("voltageSource", "V1", 0, 40, 90),
        component("resistor", "Rs", 40, 0),
        component("capacitor", "C1", 80, 40, 90),
        component("inductor", "L2", 120, 0),
        component("capacitor", "C3", 160, 40, 90),
        component("resistor", "RL", 160, 40, 90),
        component("gnd", "GND1", 0, 100)
      ]
    });
    const input = netAt(doc, 0, 0);
    const output = netAt(doc, 160, 0);
    const result = analyzeSchematic(doc, { inputP: input, inputN: "0", outputP: output, outputN: "0" });
    expect(result.ok, result.diagnostics.join("; ")).toBe(true);
    expect(result.transferExpression).toContain("s^3");
    expect(result.inputImpedanceExpression).toContain("s");
    expect(result.outputImpedanceExpression).toContain("s");
  }, 60000);
});


function connectedDocument(entries: Array<[ComponentInstance, Record<string, string>]>) {
  const terminals = entries.flatMap(([device, pins]) => Object.entries(pins).map(([pin, net]) => {
    const start = componentPinPoint(device, pin);
    const point = { ...start, x: start.x + 20 };
    const wireId = device.id + "-" + pin;
    return { wire: fixtureWire(wireId, [start, point]), label: { id: wireId + "-label", name: net, attachment: { wireId, point } } };
  }));
  return fixtureDocument({
    components: entries.map(([device]) => device),
    wires: terminals.map(({ wire }) => wire),
    netLabels: terminals.map(({ label }) => label)
  });
}

const defaultPorts = { inputP: "IN", inputN: "0", outputP: "OUT", outputN: "0" };

describe("small-signal transfer and measurements", () => {
  it("excites the chosen source and zeroes all other independent sources", () => {
    const v = component("voltageSource", "V1", 200, 200);
    const i = component("currentSource", "I1", 400, 200);
    const r = component("resistor", "R1", 600, 200);
    r.values.main = "1k";
    const doc = connectedDocument([[v, { p: "IN", n: "0" }], [i, { p: "OUT", n: "0" }], [r, { p: "IN", n: "OUT" }]]);
    const vGain = analyzeSchematic(doc, { ...defaultPorts, sourceId: v.id }, "transfer");
    expect(vGain).toMatchObject({ ok: true, transferExpression: "1", transferUnit: "V/V" });
    const z = analyzeSchematic(doc, { ...defaultPorts, sourceId: i.id }, "transfer");
    expect(z).toMatchObject({ ok: true, transferExpression: "-1000", transferUnit: "V/A" });
    const iGain = analyzeSchematic(doc, { ...defaultPorts, sourceId: i.id, currentOutput: JSON.stringify([r.id]) }, "transfer");
    expect(iGain).toMatchObject({ ok: true, transferExpression: "1", transferUnit: "A/A" });
    const g = analyzeSchematic(doc, { ...defaultPorts, sourceId: v.id, currentOutput: JSON.stringify([v.id]) }, "transfer");
    expect(g).toMatchObject({ ok: true, transferExpression: "0", transferUnit: "A/V" });
  });

  it("reports an ideal voltage source short and allows zero differential measurements", () => {
    const source = component("voltageSource", "V1", 200, 200);
    const short = connectedDocument([[source, { p: "0", n: "0" }]]);
    expect(analyzeSchematic(short, { ...defaultPorts, sourceId: source.id, outputP: "0" }, "transfer"))
      .toMatchObject({ ok: false, diagnostics: [expect.stringContaining("shorted")], targets: [source.id] });
    const doc = connectedDocument([[source, { p: "IN", n: "0" }]]);
    expect(analyzeSchematic(doc, { ...defaultPorts, sourceId: source.id, outputP: "0" }, "transfer"))
      .toMatchObject({ ok: true, transferExpression: "0", transferSummary: { dcTex: "0" } });
  });

  it.each(["nmos", "pmos", "npn", "pnp"] as const)("computes low-frequency gain for %s using the stable pin roles", type => {
    const active = component(type, "Q1", 200, 200);
    const load = component("resistor", "R1", 400, 200);
    load.values.main = "1k";
    const mos = type === "nmos" || type === "pmos";
    const pins: Record<string, string> = mos ? { d: "OUT", g: "IN", s: "0" } : { c: "OUT", b: "IN", e: "0" };
    const doc = connectedDocument([[active, pins], [load, { p: "OUT", n: "0" }]]);
    const result = analyzeSchematic(doc, { ...defaultPorts, smallSignal: { Q1: { gm: "2m", ro: "1k" } } }, "transfer");
    expect(result, result.diagnostics.join("\n")).toMatchObject({ ok: true, transferExpression: "-1", transferSummary: { dcTex: "-1" } });
  });

  it("finds the common-source RHP zero from Cgd and preserves the DC gain", () => {
    const mos = component("nmos", "M1", 200, 200);
    const r = component("resistor", "R1", 400, 200);
    const c = component("capacitor", "C1", 600, 200);
    r.values.main = "1k";
    c.values.main = "2p";
    const doc = connectedDocument([[mos, { d: "OUT", g: "IN", s: "0" }], [r, { p: "OUT", n: "0" }], [c, { p: "OUT", n: "0" }]]);
    const symbolicDoc = connectedDocument([[mos, { d: "OUT", g: "IN", s: "0" }],
      [{ ...r, values: { ...r.values, main: "RL" } }, { p: "OUT", n: "0" }],
      [{ ...c, values: { ...c.values, main: "CL" } }, { p: "OUT", n: "0" }]]);
    const symbolic = analyzeSchematic(symbolicDoc, { ...defaultPorts, smallSignal: { M1: { Cgd: "" } } }, "transfer");
    expect(symbolic.transferSummary?.numerator.rootsTex?.[0]).toContain("C_{gd,M1}");
    expect(symbolic.transferSummary?.dcTex).toContain("r_{o,M1}");
    const base = { gm: "2m", ro: "1k" };
    const options = { ...defaultPorts, smallSignal: { M1: { ...base, Cgd: "1p" } } };
    const result = analyzeSchematic(doc, options, "transfer");
    expect(result.ok, result.diagnostics.join("\n")).toBe(true);
    expect(result.transferSummary?.dcTex, JSON.stringify(result)).toBe("-1");
    expect(result.transferSummary?.numerator.numericRoots?.[0].real).toBeCloseTo(2e9, -2);
    expect(result.transferSummary?.denominator.numericRoots?.[0].real).toBeCloseTo(-2e-3 / 3e-12, -2);
    const withoutCgd = analyzeSchematic(doc, { ...options, smallSignal: { M1: base } }, "transfer");
    expect(withoutCgd.transferSummary?.numerator.numericRoots).toEqual([]);
  });

  it("derives the CTLE poles directly and factors them exactly when output resistance is omitted", () => {
    const m = component("nmos", "M1", 200, 200);
    const r1 = component("resistor", "R1", 400, 200);
    const r2 = component("resistor", "R2", 600, 200);
    const c1 = component("capacitor", "C1", 800, 200);
    const cl = component("capacitor", "C2", 1000, 200);
    const source = component("voltageSource", "V1", 1200, 200);
    const vdd = component("vdd", "VDD1", 1400, 200);
    const doc = connectedDocument([
      [r1, { p: "VDD", n: "OUT" }], [m, { g: "IN", d: "OUT", s: "SRC" }],
      [vdd, { vdd: "VDD" }], [r2, { p: "SRC", n: "0" }], [c1, { p: "SRC", n: "0" }],
      [source, { p: "IN", n: "0" }], [cl, { p: "OUT", n: "0" }]
    ]);
    const selection = { ...defaultPorts, sourceId: source.id };
    const ideal = analyzeSchematic(doc, { ...selection, smallSignal: { M1: { ro: "off" } } }, "transfer");
    expect(ideal.transferSummary?.numerator.coefficients).toHaveLength(2);
    expect(ideal.transferSummary?.denominator.coefficients).toHaveLength(3);
    expect(ideal.transferSummary?.denominator.rootsTex).toEqual(expect.arrayContaining([
      "-\\frac{1}{R_{1}\\,C_{2}}", expect.stringContaining("g_{m,M1}")
    ]));
    expectEquivalentBySamples(ideal.transferExpression!.replaceAll("gm_M1", "Gm1"),
      "-R1*Gm1*(1+C1*R2*s)/((1+R1*C2*s)*(1+R2*Gm1+C1*R2*s))");
    const finite = analyzeSchematic(doc, selection, "transfer");
    expect(finite.transferSummary?.numerator.coefficients).toHaveLength(2);
    expect(finite.transferSummary?.denominator.coefficients).toHaveLength(3);
    expect(finite.transferSummary?.dcTex).toContain("r_{o,M1}");
    expect(finite.transferSummary?.denominator.rootCoefficientsTex).toContain("r_{o,M1}");
  });

  it("finds one zero and two poles in a source-driven RC network with a shared series resistor", () => {
    const r1 = component("resistor", "R1", 200, 200);
    const r2 = component("resistor", "R2", 400, 200);
    const c1 = component("capacitor", "C1", 600, 200);
    const c2 = component("capacitor", "C2", 800, 200);
    const r3 = component("resistor", "R3", 1000, 200);
    const source = component("voltageSource", "V1", 1200, 200);
    const entries: Array<[ComponentInstance, Record<string, string>]> = [
      [r1, { p: "MID", n: "AUX" }], [r2, { p: "MID", n: "OUT" }], [c1, { p: "AUX", n: "0" }],
      [c2, { p: "OUT", n: "0" }], [r3, { p: "MID", n: "IN" }], [source, { p: "IN", n: "0" }]
    ];
    const selection = { ...defaultPorts, sourceId: source.id };
    const result = analyzeSchematic(connectedDocument(entries), selection, "transfer");
    expect(result, result.diagnostics.join("\n")).toMatchObject({
      ok: true,
      transferSummary: { dcTex: "1", numerator: { coefficients: ["1", "C1*R1"] } }
    });
    expect(result.transferSummary?.denominator.coefficients).toHaveLength(3);
    expectEquivalentBySamples(result.transferExpression!, "(1+s*R1*C1)/(1+s*(R1*C1+R2*C2+R3*(C1+C2))+s^2*C1*C2*(R1*R2+R1*R3+R2*R3))");

    for (const [device, value] of [[r1, "1k"], [r2, "2k"], [r3, "1k"], [c1, "1u"], [c2, "1u"]] as const) {
      device.values.main = value;
    }
    const numeric = analyzeSchematic(connectedDocument(entries), selection, "transfer");
    const [zero] = numeric.transferSummary?.numerator.numericRoots ?? [];
    const poles = numeric.transferSummary?.denominator.numericRoots?.map(root => root.real).sort((a, b) => a - b);
    expect(zero?.real).toBeCloseTo(-1000);
    expect(poles).toHaveLength(2);
    expect(poles?.[0]).toBeCloseTo(-723.6068);
    expect(poles?.[1]).toBeCloseTo(-276.3932);

    r2.values.main = "1k";
    const matched = analyzeSchematic(connectedDocument(entries), selection, "transfer");
    expect(matched.transferSummary?.numerator.numericRoots).toEqual([]);
    expect(matched.transferSummary?.denominator.numericRoots).toHaveLength(1);
    expect(matched.transferSummary?.denominator.numericRoots?.[0].real).toBeCloseTo(-1000 / 3);
  });

  it("finds the DC limit and origin zero of a high-pass circuit, and the roots of a numeric RLC circuit", () => {
    const c = component("capacitor", "C1", 200, 200);
    const r = component("resistor", "R1", 400, 200);
    c.values.main = "1u";
    r.values.main = "1k";
    const high = connectedDocument([[c, { p: "IN", n: "OUT" }], [r, { p: "OUT", n: "0" }]]);
    expect(analyzeSchematic(high, defaultPorts, "transfer")).toMatchObject({
      ok: true, transferSummary: { dcTex: "0", numerator: { numericRoots: [{ real: 0, imaginary: 0 }] } }
    });
    const l = component("inductor", "L1", 600, 200);
    l.values.main = "1m";
    r.values.main = "20";
    const rlc = connectedDocument([[r, { p: "IN", n: "MID" }], [l, { p: "MID", n: "OUT" }], [c, { p: "OUT", n: "0" }]]);
    const result = analyzeSchematic(rlc, defaultPorts, "transfer");
    expect(result.transferSummary?.dcTex).toBe("1");
    const poles = result.transferSummary?.denominator.numericRoots;
    expect(poles, JSON.stringify(result)).toHaveLength(2);
    for (const pole of poles!) {
      expect(pole.real).toBeCloseTo(-10000, 3);
      expect(Math.abs(pole.imaginary)).toBeCloseTo(30000, 3);
    }
  });

  it("uses a real Bulk on four-pin MOS, while three-pin analysis ties Bulk to Source", () => {
    const mos = component("nmos", "M1", 200, 200);
    const r = component("resistor", "R1", 400, 200);
    r.values.main = "1k";
    const entriesFor = (pins: Record<string, string>): Array<[ComponentInstance, Record<string, string>]> =>
      [[mos, pins], [r, { p: "OUT", n: "0" }]];
    const params = { ...defaultPorts, smallSignal: { M1: { gm: "1m", ro: "off", gmb: "1m" } } };
    const three = connectedDocument(entriesFor({ d: "0", g: "IN", s: "OUT" }));
    expect(analyzeSchematic(three, params, "transfer")).toMatchObject({ ok: true, transferExpression: "1/2" });
    mos.variantId = "4pin-bulk";
    const four = connectedDocument(entriesFor({ d: "0", g: "IN", s: "OUT", b: "0" }));
    expect(analyzeSchematic(four, params, "transfer")).toMatchObject({ ok: true, transferExpression: "1/3" });
  });

  it("uses ground / VDD for structural MOS netlists when sources are elsewhere", () => {
    const n = component("nmos", "M1", 200, 200);
    const p = component("pmos", "M2", 400, 200);
    const doc = connectedDocument([[n, { d: "OUT", g: "IN", s: "NSRC" }], [p, { d: "OUT", g: "IN", s: "PSRC" }]]);
    const design = buildStructuralNetlist(doc, { hierarchy: true, globalNets: ["0", "VDD"] });
    expect(design.instances.map(item => item.nodes)).toEqual([["OUT", "IN", "NSRC", "0"], ["OUT", "IN", "PSRC", "VDD"]]);
    expect(printNetlist(design, "spice")).toContain("M2 OUT IN PSRC VDD");
    expect(printNetlist(design, "spectre")).toContain("M2 (OUT IN PSRC VDD)");
    expect(buildStructuralNetlist(doc).diagnostics).toContainEqual(expect.objectContaining({ componentId: "M2", code: "BULK_SUPPLY_MISSING" }));
  });
});

describe("frequency sweep evaluation", () => {
  it("matches the first-order RC low-pass across passband, cutoff, and stopband", () => {
    const doc: SchematicDocument = fixtureDocument({
      junctionAppearances: [], netLabels: [], notes: [], junctions: [], wires: [],
      components: [
        component("resistor", "R1", 40, 0),
        component("capacitor", "C1", 80, 40, 90),
        component("gnd", "GND1", 80, 100)
      ]
    });
    const input = netAt(doc, 0, 0);
    const output = netAt(doc, 80, 0);
    const common = netAt(doc, 80, 80);
    const analysis = analyzeSchematic(doc, { inputP: input, inputN: common, outputP: output, outputN: common });
    expect(analysis.ok, analysis.diagnostics.join(" ")).toBe(true);
    const cutoff = 1 / (2 * Math.PI * 1e3 * 1e-9);
    const sweep = sweepFrequencyResponse(analysis.transferSummary, analysis.transferExpression, {
      startHz: cutoff / 10, stopHz: cutoff * 10, points: 21, parameters: { R1: 1e3, C1: 1e-9 }
    });
    expect(sweep.diagnostics).toEqual([]);
    expect(sweep.samples).toHaveLength(21);
    expect(sweep.samples.every(Boolean)).toBe(true);
    const passband = sweep.samples[0]!;
    const atCutoff = sweep.samples[10]!;
    const stopband = sweep.samples[20]!;
    expect(passband.magnitudeDb).toBeCloseTo(-0.043214, 5);
    expect(passband.phaseDeg).toBeCloseTo(-5.710593, 4);
    expect(atCutoff.frequencyHz).toBeCloseTo(cutoff, 6);
    expect(atCutoff.magnitudeDb).toBeCloseTo(-3.010300, 5);
    expect(atCutoff.phaseDeg).toBeCloseTo(-45, 5);
    expect(stopband.magnitudeDb).toBeCloseTo(-20.043214, 5);
    expect(stopband.phaseDeg).toBeCloseTo(-84.289407, 4);
    expect(() => sweepFrequencyResponse(analysis.transferSummary, analysis.transferExpression, {
      startHz: cutoff / 10, stopHz: cutoff * 10, points: 21, parameters: { R1: 1e3 }
    })).toThrow("Supply numeric values for C1.");
  });

  it("records undefined sweep points and diagnostics without clearing valid samples", () => {
    const summary: AnalysisTransferSummary = {
      numerator: { coefficients: ["1"] },
      denominator: { coefficients: ["1", "0", "1"] },
      dcTex: "", compactTex: "", expandedTex: ""
    };
    const undefinedFrequency = 1 / (2 * Math.PI);
    const sweep = sweepFrequencyResponse(summary, undefined, {
      startHz: undefinedFrequency, stopHz: undefinedFrequency * 2, points: 2, parameters: {}
    });
    expect(sweep.samples[0]).toBeNull();
    expect(sweep.samples[1]).not.toBeNull();
    expect(sweep.diagnostics).toContain("Some frequencies have zero or undefined gain.");
  });
});
