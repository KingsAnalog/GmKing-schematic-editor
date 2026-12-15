import { describe, expect, it } from "vitest";
import { fixtureComponent, fixtureWire } from "../support/fixtures";
import { fixtureDocument } from "../support/fixtureDocument";
import { componentPinPoint } from "../../../src/schematic/connectivity";
import { resolveComponentDef } from "../../../src/schematic/catalog";
import { parseSchematicDocumentFile, serializeSchematicDocumentFile } from "../../../src/schematic/schematicDocumentCodec";
import { NETLIST_MODEL_VALUE_KEY, PROCESS_IDS, processProfile } from "../../../src/schematic/netlist/profiles";
import {
  buildStructuralNetlist,
  defaultDeviceConfig,
  printNetlist
} from "../../../src/schematic/netlist/index";
import type { ComponentInstance, NetLabel, Wire } from "../../../src/schematic/types";

function wireBetween(
  id: string,
  first: ComponentInstance,
  firstPin: string,
  second: ComponentInstance,
  secondPin: string
): Wire {
  return fixtureWire(id, [componentPinPoint(first, firstPin), componentPinPoint(second, secondPin)]);
}

function dividerDocument() {
  const v1 = fixtureComponent("voltageSource", "V1", 100, 100, 90);
  v1.variantId = "dc";
  v1.values.main = "1";
  const r1 = fixtureComponent("resistor", "R1", 300, 100);
  r1.values.main = "1k";
  const r2 = fixtureComponent("resistor", "R2", 300, 200);
  r2.values.main = "2k";
  const gnd = fixtureComponent("gnd", "GND1", 300, 260);
  return fixtureDocument({
    components: [v1, r1, r2, gnd],
    wires: [
      wireBetween("w1", v1, "p", r1, "p"),
      wireBetween("w2", r1, "n", r2, "p"),
      wireBetween("w3", r2, "n", gnd, "g"),
      wireBetween("w4", v1, "n", gnd, "g")
    ]
  });
}

function labeledParts(parts: [ComponentInstance, Record<string, string>][]) {
  const netLabels: NetLabel[] = [];
  const wires = parts.flatMap(([part, names]) => resolveComponentDef(part).pins.flatMap(pin => {
    const name = names[pin.id];
    if (!name) return [];
    const start = componentPinPoint(part, pin.id);
    const point = pin.x === 0
      ? { x: start.x, y: start.y + Math.sign(pin.y || 1) * 20 }
      : { x: start.x + Math.sign(pin.x) * 20, y: start.y };
    const id = part.id + "-" + pin.id;
    netLabels.push({ id: "label-" + id, name, attachment: { wireId: id, point } });
    return [fixtureWire(id, [start, point])];
  }));
  return fixtureDocument({ components: parts.map(([part]) => part), wires, netLabels });
}

function mosDocument() {
  const vdd = fixtureComponent("vdd", "VDD1", 300, 40);
  const nmos = fixtureComponent("nmos", "M1", 300, 120);
  nmos.variantId = "4pin-current";
  nmos.values["mos:w"] = "1u";
  nmos.values["mos:l"] = "0.15u";
  const gate = fixtureComponent("voltageSource", "VG", 100, 120);
  gate.variantId = "dc";
  gate.values.main = "0.7";
  const gnd = fixtureComponent("gnd", "GND1", 300, 220);
  return fixtureDocument({
    components: [vdd, nmos, gate, gnd],
    wires: [
      wireBetween("w1", vdd, "vdd", nmos, "d"),
      wireBetween("w2", gate, "p", nmos, "g"),
      wireBetween("w3", nmos, "s", gnd, "g"),
      wireBetween("w4", nmos, "b", gnd, "g"),
      wireBetween("w5", gate, "n", gnd, "g")
    ]
  });
}

describe("structural netlist", () => {
  it("exports a mutual coefficient and orders each winding by its dotted terminal", () => {
    const l1 = fixtureComponent("inductor", "L1", 100, 100);
    const l2 = fixtureComponent("inductor", "L2", 300, 100);
    l1.values.main = "1u";
    l2.values.main = "4u";
    l2.values.inductorDot = "n";
    const coupling = {
      id: "mutual", inductorAId: l1.id, inductorBId: l2.id, coefficient: "k12",
      coefficientAuto: false, labelMode: "ratio" as const, turnsRatio: [3, 2] as const,
      showLabel: true, showArc: true, showCore: false, arcFlipped: false
    };
    const doc = fixtureDocument({ components: [l1, l2], inductorCouplings: [coupling] });
    const restored = parseSchematicDocumentFile(serializeSchematicDocumentFile(doc));
    expect(restored.inductorCouplings).toMatchObject([{ turnsRatio: [3, 2], coefficient: "k12" }]);
    const design = buildStructuralNetlist(restored);
    const [first, second] = design.instances;
    expect(second.nodes).toEqual(["net3", "net2"]);
    expect(first.nodes).toEqual(["net0", "net1"]);
    expect(printNetlist(design, "spice")).toContain("K_L1_L2 L1 L2 {k12}");
    expect(printNetlist(design, "spectre")).toContain("K_L1_L2 mutual_inductor coupling=k12 ind1=L1 ind2=L2");

    restored.inductorCouplings![0].coefficient = "0";
    expect(buildStructuralNetlist(restored).instances.some(instance => instance.kind === "mutual")).toBe(false);

    restored.components[0].values.inductorTap = "top";
    restored.inductorCouplings![0].coefficient = "0.8";
    const tapped = buildStructuralNetlist(restored);
    expect(tapped.instances.filter(instance => instance.ref === "L1_A" || instance.ref === "L1_B")
      .map(instance => Number(instance.params.value))).toEqual([2.5e-7, 2.5e-7]);
    expect(printNetlist(tapped, "spice").split("\n").filter(line => line.trimStart().startsWith("K")))
      .toEqual(["  K_L1_CT L1_A L1_B 1", "  K_L1_A_L2 L1_A L2 0.8", "  K_L1_B_L2 L1_B L2 0.8"]);
    restored.components[1].values.inductorTap = "top";
    const doubleTapped = buildStructuralNetlist(restored);
    expect(doubleTapped.diagnostics.some(item => item.code === "FLOATING_PIN" && item.pinId === "ct")).toBe(false);
    expect(doubleTapped.instances.filter(instance => instance.kind === "mutual").map(instance => instance.ref))
      .toEqual(["K_L1_CT", "K_L2_CT", "K_L1_A_L2_A", "K_L1_A_L2_B", "K_L1_B_L2_A", "K_L1_B_L2_B"]);
    expect(printNetlist(doubleTapped, "spectre")).toContain("K_L1_B_L2_A mutual_inductor coupling=0.8 ind1=L1_B ind2=L2_A");

  });

  it("exports native switches with fixed and wired control and deduplicates SPICE models", () => {
    const open = fixtureComponent("switch", "S1", 100, 100);
    const closed = fixtureComponent("switch", "S2", 300, 100);
    const controlled = fixtureComponent("switch", "S3", 500, 100);
    const duplicate = fixtureComponent("switch", "S4", 700, 100);
    closed.variantId = "closed";
    duplicate.variantId = "closed";
    controlled.values = {
      "pinVisible:ctrl": "true", "switch:ron": "2", "switch:roff": "900M",
      "switch:vt": "1.25", "switch:vh": "0.25"
    };
    const voltage = fixtureComponent("voltageSource", "V1", 500, 240);
    voltage.values.main = "3";
    const controlWire = wireBetween("ctrl", controlled, "ctrl", voltage, "p");
    const doc = fixtureDocument({ components: [open, closed, controlled, duplicate, voltage], wires: [controlWire] });
    const design = buildStructuralNetlist(doc, { hierarchy: true, globalNets: ["0", "VDD"] });
    const lookup = (ref: string) => design.instances.find(instance => instance.ref === ref)!;
    expect(lookup("S1").nodes.slice(2)).toEqual(["0", "0"]);
    expect(lookup("S2").nodes.slice(2)).toEqual(["VDD", "0"]);
    expect(lookup("S4").nodes.slice(2)).toEqual(["VDD", "0"]);
    expect(design.instances.filter(instance => instance.kind === "source").map(instance => instance.ref)).toEqual(["V1"]);
    expect(design.diagnostics.some(diagnostic => diagnostic.code === "SWITCH_SUPPLY_MISSING")).toBe(false);
    const withoutSupply = buildStructuralNetlist(doc, { hierarchy: true });
    expect(withoutSupply.diagnostics.filter(diagnostic => diagnostic.code === "SWITCH_SUPPLY_MISSING")
      .map(diagnostic => diagnostic.componentId)).toEqual([closed.id, duplicate.id]);
    const flat = buildStructuralNetlist(fixtureDocument({ ...doc,
      components: [...doc.components, fixtureComponent("vdd", "VDD1", 600, 240)]
    }));
    expect(flat.ports).toContain("VDD");
    expect(flat.diagnostics.some(diagnostic => diagnostic.code === "SWITCH_SUPPLY_MISSING")).toBe(false);
    expect(lookup("S3").nodes.slice(2)).toEqual([lookup("V1").nodes[0], "0"]);
    const spice = printNetlist(design, "spice");
    expect(spice).toMatch(/\.ends \w+\s+\.model /);
    expect(spice.match(/^\.model /gm)).toHaveLength(2);
    expect(spice).toMatch(/S2 \S+ \S+ VDD 0 \w+/);
    expect(spice).toContain("SW(ron=1 roff=1000000000000 vt=0.001 vh=0)");
    expect(spice).toContain("SW(ron=2 roff=900000000 vt=1.25 vh=0.25)");
    const spectre = printNetlist(design, "spectre");
    expect(spectre).toMatch(/S2 \(\S+ \S+ VDD 0\) relay rclosed=1 ropen=1000000000000 vt1=0.001 vt2=0.001/);
    expect(spectre).toMatch(/S3 \([^)]+\) relay rclosed=2 ropen=900000000 vt1=1 vt2=1.5/);
  });

  it("exports fixed-state SPNT as a subcircuit and transmission-gate branches with explicit nodes in both formats", () => {
    const spnt = fixtureComponent("spntSwitch", "S1", 100, 100);
    spnt.variantId = "3-throw";
    spnt.values.switchPosition = "2";
    spnt.values["switch:ron"] = "2";
    spnt.values["switch:roff"] = "5";
    const spntDocument = labeledParts([[spnt, { common: "COM", throw1: "T1", throw2: "T2", throw3: "T3" }]]);
    const spntDesign = buildStructuralNetlist(spntDocument);
    expect(spntDesign.diagnostics.filter(item => item.severity === "error")).toEqual([]);
    const instances = spntDesign.instances.filter(instance => instance.componentId === spnt.id);
    expect(instances).toHaveLength(1);
    expect(instances[0]).toMatchObject({
      kind: "fixedSwitch",
      nodes: ["COM", "T1", "T2", "T3"],
      params: { r1: "5", r2: "2", r3: "5" }
    });
    const master = instances[0].master;
    expect(printNetlist(spntDesign, "spice")).toContain(`XS1 COM T1 T2 T3 ${master}`);
    expect(printNetlist(spntDesign, "spice")).toContain(
      `.subckt ${master} common throw1 throw2 throw3\n  R1 common throw1 5\n  R2 common throw2 2\n  R3 common throw3 5`
    );
    expect(printNetlist(spntDesign, "spectre")).toContain(`S1 (COM T1 T2 T3) ${master}`);
    expect(printNetlist(spntDesign, "spectre")).toContain(
      `subckt ${master} (common throw1 throw2 throw3)\n  R1 (common throw1) resistor r=5\n  R2 (common throw2) resistor r=2\n  R3 (common throw3) resistor r=5`
    );
    spnt.values.switchPosition = "0";
    expect(buildStructuralNetlist(spntDocument).instances.filter(instance => instance.componentId === spnt.id)
      .map(instance => instance.params)).toEqual([{ r1: "5", r2: "5", r3: "5" }]);

    const gate = fixtureComponent("transmissionGate", "TG1", 300, 100);
    gate.values["switch:state"] = "on";
    gate.values["switch:ron"] = "2";
    gate.values["switch:roff"] = "5";
    const gateDocument = labeledParts([[gate, { a: "A", b: "B" }]]);
    const gateDesign = buildStructuralNetlist(gateDocument);
    expect(gateDesign.diagnostics.filter(item => item.severity === "error")).toEqual([]);
    expect(gateDesign.instances.find(instance => instance.componentId === gate.id)).toMatchObject({
      kind: "primitive", nodes: ["A", "B"], params: { value: "2" }
    });
    const spice = printNetlist(gateDesign, "spice");
    const spectre = printNetlist(gateDesign, "spectre");
    expect(spice).toMatch(/R\S*TG1 A B 2/);
    expect(spectre).toMatch(/R\S*TG1 \(A B\) resistor r=2/);

    gate.values["switch:state"] = "off";
    expect(buildStructuralNetlist(gateDocument).instances.find(instance => instance.componentId === gate.id))
      .toMatchObject({ params: { value: "5" } });
    delete gate.values["switch:state"];
    const unset = buildStructuralNetlist(gateDocument);
    expect(unset.diagnostics).toContainEqual(expect.objectContaining({
      code: "SWITCH_STATE_REQUIRED", severity: "error", componentId: gate.id
    }));
    expect(unset.instances.some(instance => instance.componentId === gate.id)).toBe(false);
  });

  function complexLoad(type: "impedance" | "admittance", real: string, imaginary: string, frequency = "2.4G") {
    const doc = dividerDocument();
    const load = doc.components.find(part => part.ref === "R2")!;
    load.type = type;
    delete load.variantId;
    load.ref = type === "impedance" ? "Z1" : "Y1";
    load.values = { "complex:real": real, "complex:imaginary": imaginary, "complex:frequency": frequency };
    doc.wires.forEach(wire => { wire.routeMode = "freeAngle"; });
    const restored = parseSchematicDocumentFile(serializeSchematicDocumentFile(doc));
    expect(restored.components.find(part => part.id === load.id)?.values).toEqual(load.values);
    return buildStructuralNetlist(restored);
  }

  it.each([
    ["impedance", "50", "25", "lval"], ["impedance", "50", "-25", "cval"],
    ["admittance", "20m", "5m", "cval"], ["admittance", "20m", "-5m", "lval"]
  ] as const)("exports %s %s+j(%s) using a two-terminal RLC subcircuit", (type, real, imaginary, reactiveKey) => {
    const design = complexLoad(type, real, imaginary, "1 GHz");
    const series = type === "impedance";
    const omega = 2 * Math.PI * 1e9;
    const element = reactiveKey === "lval" ? "L" : "C";
    const value = Number(design.instances[2].params[reactiveKey]);
    const expected = (series ? 25 : 0.005) * (imaginary.startsWith("-") ? -1 : 1);
    const evaluated = series
      ? element === "L" ? omega * value : -1 / (omega * value)
      : element === "C" ? omega * value : -1 / (omega * value);
    expect(evaluated).toBeCloseTo(expected, 12);
    expect(design.instances[2].params.rval).toBe("50");
    expect(design.diagnostics.filter(d => d.severity === "error")).toEqual([]);
    const spice = printNetlist(design, "spice");
    const spectre = printNetlist(design, "spectre");
    const master = design.instances[2].master;
    expect(spice.indexOf(".ends schematic")).toBeLessThan(spice.indexOf(".subckt " + master));
    expect(spectre.indexOf("ends schematic")).toBeLessThan(spectre.indexOf("subckt " + master));
    expect(spice).toContain(`.subckt ${master} p n rval=1 ${reactiveKey}=1`);
    expect(spice).toContain(`R1 p ${series ? "mid1" : "n"} {rval}`);
    expect(spice).toContain(`${element}1 ${series ? "mid1" : "p"} n {${reactiveKey}}`);
    expect(spice).toContain(`X_${series ? "Z1" : "Y1"} net1 GND ${master} rval=50 ${reactiveKey}=`);
    expect(spectre).toContain(`subckt ${master} (p n)\n  parameters rval=1 ${reactiveKey}=1`);
    expect(spectre).toContain(`X_${series ? "Z1" : "Y1"} (net1 GND) ${master} rval=50 ${reactiveKey}=`);
  });

  it("preserves symbolic magnitudes and uses an explicit minus sign to select negative reactance", () => {
    const design = complexLoad("impedance", "ZRE", "-ZIM", "FREF");
    expect(design.parameters).toEqual([
      { name: "ZRE", value: "50" }, { name: "ZIM", value: "1" }, { name: "FREF", value: "2.4e9" }
    ]);
    const { params, master } = design.instances[2];
    expect(params.cval).toBe(`1/((${2 * Math.PI}*FREF)*ZIM)`);
    expect(printNetlist(design, "spice")).toContain(`${master} rval={ZRE} cval={${params.cval}}`);
    expect(printNetlist(design, "spectre")).toContain(`${master} rval=(ZRE) cval=(${params.cval})`);
    const y = complexLoad("admittance", "YRE", "YIM");
    expect(y.instances[2].params).toEqual({ rval: "1/(YRE)", cval: `YIM/(${2 * Math.PI}*2400000000)` });
  });

  it("ignores frequency for a real value and diagnoses invalid active frequency", () => {
    const real = complexLoad("admittance", "20m", "0", "0");
    expect(real.instances[2].params).toEqual({ rval: "50" });
    expect(real.diagnostics.filter(d => d.severity === "error")).toEqual([]);
    const invalid = complexLoad("admittance", "20m", "1m", "-1G");
    expect(invalid.diagnostics).toContainEqual(expect.objectContaining({ code: "INVALID_VALUE", message: expect.stringContaining("frequency") }));
    expect(invalid.instances).toHaveLength(2);
    expect(printNetlist(complexLoad("admittance", "0", "0"), "spice")).toContain("Iopen p n 0");
    expect(printNetlist(complexLoad("impedance", "0", "0"), "spectre")).toContain("Vshort (p n) vsource dc=0");
  });

  it("shares a generated definition across sheets and avoids a user subcircuit name collision", () => {
    const first = complexLoad("impedance", "50", "25");
    const second = complexLoad("impedance", "75", "30");
    const master = first.instances[2].master;
    const hierarchy = { ...first, sheets: [{ ...first, name: master }, { ...second, name: "top" }] };
    for (const format of ["spice", "spectre"] as const) {
      const netlist = printNetlist(hierarchy, format);
      expect(netlist.match(new RegExp(`^\\.?subckt ${master}_2 `, "gm"))).toHaveLength(1);
      expect(netlist.match(new RegExp(` ${master}_2 rval=`, "g"))).toHaveLength(2);
    }
  });

  it("prints a divider as one subckt with a ground port", () => {
    const design = buildStructuralNetlist(dividerDocument());
    expect(design.diagnostics.filter(d => d.severity === "error")).toEqual([]);
    expect(design.instances).toHaveLength(3);
    expect(design.ports).toEqual(["GND"]);
    expect(printNetlist(design, "spice")).toBe([
      "* analog-tools structural netlist",
      ".subckt schematic GND",
      "  V1 net0 GND DC 1",
      "  R1 net0 net1 1k",
      "  R2 net1 GND 2k",
      ".ends schematic",
      ""
    ].join("\n"));
    expect(printNetlist(design, "spectre")).toBe([
      "// analog-tools structural netlist",
      "simulator lang=spectre",
      "subckt schematic (GND)",
      "  V1 (net0 GND) vsource dc=1",
      "  R1 (net0 net1) resistor r=1k",
      "  R2 (net1 GND) resistor r=2k",
      "ends schematic",
      ""
    ].join("\n"));
  });

  it("prints a sky130 MOS with VDD/GND ports and W/L", () => {
    const design = buildStructuralNetlist(mosDocument());
    expect(design.diagnostics.filter(d => d.severity === "error")).toEqual([]);
    expect(design.ports).toEqual(["VDD", "GND"]);
    const spice = printNetlist(design, "spice");
    expect(spice).toContain(".subckt schematic VDD GND");
    expect(spice).toContain("NMOS w=1u l=0.15u");
    expect(spice).toMatch(/^\s+M1 /m);
    expect(spice).toContain(".model NMOS NMOS(");
    expect(printNetlist(design, "spectre")).toContain("M1 (");
  });

  it("turns canvas net labels into subckt ports", () => {
    const document = dividerDocument();
    const wire = document.wires.find(item => item.id === "w1")!;
    const [first, second] = wire.points;
    document.netLabels = [{
      id: "label-vin",
      name: "VIN",
      attachment: {
        wireId: wire.id,
        point: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 }
      }
    }];
    const design = buildStructuralNetlist(document);
    expect(design.ports).toEqual(["VIN", "GND"]);
    expect(printNetlist(design, "spice")).toContain(".subckt schematic VIN GND");
    expect(printNetlist(design, "spice")).toContain("V1 VIN GND DC 1");
  });

  it("emits unresolved values as parameters with defaults", () => {
    const document = dividerDocument();
    document.components.find(component => component.ref === "R1")!.values.main = "R";
    const design = buildStructuralNetlist(document);
    expect(design.parameters).toContainEqual({ name: "R", value: "1k" });
    const spice = printNetlist(design, "spice");
    expect(spice).toContain(".param R=1k");
    expect(spice).toContain("R1 net0 net1 {R}");
    expect(printNetlist(design, "spectre")).toContain("R1 (net0 net1) resistor r=R");
  });

  it("still generates a netlist for floating pins and keeps the error", () => {
    const original = dividerDocument();
    const document = fixtureDocument({
      components: original.components,
      wires: original.wires.filter(wire => wire.id !== "w3" && wire.id !== "w4")
    });
    const design = buildStructuralNetlist(document);
    expect(design.instances).toHaveLength(3);
    expect(design.diagnostics).toContainEqual(expect.objectContaining({ code: "FLOATING_PIN", severity: "error" }));
    const spice = printNetlist(design, "spice");
    expect(spice).toContain(".subckt schematic GND");
    expect(spice).toMatch(/R2 net\d+ net\d+ 2k/);
  });

  it("reports unsupported devices and defaults missing MOS parameters", () => {
    const sheetBlock = fixtureComponent("sheetBlock", "X1", 600, 100);
    const unsupported = buildStructuralNetlist(fixtureDocument({ components: [sheetBlock], wires: [] }));
    expect(unsupported.diagnostics).toContainEqual(expect.objectContaining({
      code: "UNSUPPORTED_DEVICE",
      severity: "error",
      componentId: "X1"
    }));

    const document = mosDocument();
    const mos = document.components.find(component => component.type === "nmos")!;
    delete mos.values["mos:w"];
    const missing = buildStructuralNetlist(document);
    expect(missing.diagnostics).toContainEqual(expect.objectContaining({
      code: "DEFAULT_PARAM",
      componentId: "M1"
    }));
    expect(missing.parameters).toContainEqual({ name: "M1_W", value: "1u" });
    expect(printNetlist(missing, "spice")).toContain("w={M1_W}");
  });

  it("prints sine sources for both formats", () => {
    const document = dividerDocument();
    const source = document.components.find(component => component.type === "voltageSource")!;
    source.variantId = "sine";
    source.values["vsource:sine:dcLevel"] = "0";
    source.values["vsource:sine:amplitude"] = "1";
    source.values["vsource:sine:frequency"] = "1k";
    const design = buildStructuralNetlist(document);
    expect(design.diagnostics.filter(item => item.severity === "error")).toEqual([]);
    expect(printNetlist(design, "spice")).toContain("V1 net0 GND SIN(0 1 1k 0 0)");
    expect(printNetlist(design, "spectre")).toContain("V1 (net0 GND) vsource type=sine dc=0 ampl=1 freq=1k delay=0 sinephase=0");
  });

  function sourceDesign(variant: string, values: Record<string, string>) {
    const document = dividerDocument();
    const source = document.components.find(part => part.type === "voltageSource")!;
    source.variantId = variant;
    source.values = values;
    // Preserve the normalized, editable source settings through JSON.
    document.wires.forEach(wire => { wire.routeMode = "freeAngle"; });
    return buildStructuralNetlist(parseSchematicDocumentFile(serializeSchematicDocumentFile(document)));
  }

  it("exports the sum of two sine tones, with one DC offset and both phases", () => {
    const design = sourceDesign("sine", {
      "vsource:sine:mode": "dual", "vsource:sine:dcLevel": "0.2",
      "vsource:sine:frequencyName": "rf1", "vsource:sine:frequencyName2": "rf2",
      "vsource:sine:frequency": "1k", "vsource:sine:amplitude": "1", "vsource:sine:phase": "10",
      "vsource:sine:frequency2": "101 MHz", "vsource:sine:amplitude2": "0.1", "vsource:sine:phase2": "-30"
    });
    const source = design.instances.find(item => item.ref === "V1")!;
    const spice = printNetlist(design, "spice");
    expect(spice).toContain("V1 net0 " + source.secondToneNode + " SIN(0.2 1 1k 0 0 10)");
    expect(spice).toContain("V1_TONE2 " + source.secondToneNode + " GND SIN(0 0.1 101meg 0 0 -30)");
    expect(printNetlist(design, "spectre")).toContain(
      'V1 (net0 GND) vsource type=sine dc=0.2 ampl=1 freq=1k delay=0 sinephase=10 fundname="rf1" freq2=101M ampl2=0.1 sinephase2=-30 fundname2="rf2"');
  });

  it("exports the same bit transitions and ramp timing in both netlists", () => {
    const bit = sourceDesign("bit", {
      "vsource:bit:sequence": "0010", "vsource:bit:period": "1u", "vsource:bit:riseTime": "0.25u",
      "vsource:bit:fallTime": "0.25u", "vsource:bit:fallDelay": "0.25u"
    });
    const waveform = bit.instances.find(item => item.ref === "V1")!.waveform!;
    expect(waveform.map(point => Number(point.time))).toEqual([0, 2e-6, 2.25e-6, 3.25e-6, 3.5e-6, 4e-6]);
    expect(waveform.map(point => point.value)).toEqual(["0", "0", "1", "1", "0", "0"]);
    const inline = waveform.flatMap(point => [point.time, point.value]).join(" ");
    expect(printNetlist(bit, "spice")).toContain("PWL(" + inline + ")");
    expect(printNetlist(bit, "spectre")).toContain("type=pwl wave=[" + inline + "]");

    const ramp = sourceDesign("ramp", { "vsource:ramp:direction": "down", "vsource:ramp:delay": "TD", "vsource:ramp:duration": "TR" });
    expect(printNetlist(ramp, "spice")).toContain("PWL(0 1 {TD} 1 {TD+TR} 0)");
    expect(printNetlist(ramp, "spectre")).toContain("type=pwl wave=[0 1 TD 1 (TD+TR) 0]");
  });

  it("generates deterministic noise points and diagnoses overlapping bit transitions", () => {
    const settings = { main: "5m", "vsource:noise:seed": "17", "vsource:noise:interval": "1n", "vsource:noise:duration": "6n" };
    const unconfigured = sourceDesign("noise", { main: "V1" });
    expect(unconfigured.diagnostics.filter(item => item.severity === "error")).toEqual([]);
    expect(unconfigured.instances.find(item => item.ref === "V1")!.waveform).toHaveLength(101);

    const noise = sourceDesign("noise", settings);
    const points = noise.instances.find(item => item.ref === "V1")!.waveform!;
    expect(points).toHaveLength(7);
    expect(points.at(-1)?.time).toBe("6e-9");
    expect(sourceDesign("noise", settings).instances.find(item => item.ref === "V1")!.waveform).toEqual(points);
    expect(sourceDesign("noise", { ...settings, "vsource:noise:seed": "18" }).instances.find(item => item.ref === "V1")!.waveform)
      .not.toEqual(points);
    const inline = points.flatMap(point => [point.time, point.value]).join(" ");
    expect(printNetlist(noise, "spice")).toContain("PWL(" + inline + ")");
    expect(printNetlist(noise, "spectre")).toContain("type=pwl wave=[" + inline + "]");
    const invalid = sourceDesign("bit", {
      "vsource:bit:sequence": "010", "vsource:bit:period": "1u", "vsource:bit:riseTime": "2u"
    });
    expect(invalid.diagnostics).toContainEqual(expect.objectContaining({ code: "INVALID_SOURCE_WAVEFORM", componentId: "V1" }));
  });

  it("uses the selected process device for modeled passives", () => {
    const config = defaultDeviceConfig("sky130");
    config.devices.resistor = "sky130_fd_pr__res_generic_po";
    const design = buildStructuralNetlist(dividerDocument(), { config });
    expect(printNetlist(design, "spice")).toContain("XR1 net0 net1 sky130_fd_pr__res_generic_po r=1k");
    expect(printNetlist(design, "spectre")).toContain("R1 (net0 net1) sky130_fd_pr__res_generic_po r=1k");
  });

  it("restores the document process and preserves independent device models in both formats", () => {
    const r1 = fixtureComponent("resistor", "R1", 300, 200);
    const m1 = fixtureComponent("nmos", "M1", 700, 400);
    r1.values = { main: "1k", [NETLIST_MODEL_VALUE_KEY]: "custom_r1" };
    m1.values[NETLIST_MODEL_VALUE_KEY] = "custom_m1";
    const original = fixtureDocument({
      components: [r1, fixtureComponent("resistor", "R2", 500, 200), m1, fixtureComponent("nmos", "M2", 900, 400)],
      wires: []
    });
    original.netlistProcess = "custom";
    const restored = parseSchematicDocumentFile(serializeSchematicDocumentFile(original));
    expect(restored.netlistProcess).toBe("custom");
    const design = buildStructuralNetlist(restored);
    expect(design.instances.map(({ ref, master }) => [ref, master])).toEqual(expect.arrayContaining([
      ["R1", "custom_r1"], ["R2", "R"], ["M1", "custom_m1"], ["M2", "NMOS"]
    ]));
    expect(printNetlist(design, "spice")).toMatch(/XR1 .* custom_r1 r=1k/);
    expect(printNetlist(design, "spectre")).toMatch(/M1 \(.*\) custom_m1 w=/);

    restored.netlistProcess = "sky130";
    const masters = buildStructuralNetlist(restored).instances;
    expect(masters.find(instance => instance.ref === "M1")?.master).toBe("custom_m1");
    expect(masters.find(instance => instance.ref === "M2")?.master).toBe("NMOS");

    restored.components.find(component => component.ref === "M1")!.values[NETLIST_MODEL_VALUE_KEY] = "bad name";
    expect(buildStructuralNetlist(restored).diagnostics).toContainEqual(expect.objectContaining({
      componentId: "M1", code: "INVALID_MODEL"
    }));
  });

  it.each(PROCESS_IDS)("keeps generic transistor defaults with %s model choices", process => {
    const types = ["nmos", "pmos", "npn", "pnp"] as const;
    const components = types.map((type, index) => fixtureComponent(type,
      (index < 2 ? "M" : "Q") + (index + 1), 200 * index, 100));
    const document = fixtureDocument({ components, netlistProcess: process });
    expect(buildStructuralNetlist(document).instances.map(instance => instance.master))
      .toEqual(["NMOS", "PMOS", "NPN", "PNP"]);
    for (const transistor of components) {
      const type = transistor.type as typeof types[number];
      transistor.values[NETLIST_MODEL_VALUE_KEY] = processProfile(process).options[type][0];
    }
    expect(buildStructuralNetlist(document).instances.map(instance => instance.master))
      .toEqual(types.map(type => processProfile(process).options[type][0]));
  });

  it("emits generic built-in MOS and BJT models once and leaves external models to the testbench", () => {
    const components = [
      fixtureComponent("nmos", "M1", 100, 100),
      fixtureComponent("nmos", "M2", 200, 100),
      fixtureComponent("pmos", "M3", 300, 100),
      fixtureComponent("npn", "Q1", 400, 100),
      fixtureComponent("pnp", "Q2", 500, 100)
    ];
    for (const component of components) {
      if (component.type === "nmos" || component.type === "pmos") component.variantId = "4pin-current";
    }
    const external = fixtureComponent("nmos", "M4", 600, 100);
    external.variantId = "4pin-current";
    external.values[NETLIST_MODEL_VALUE_KEY] = "sky130_fd_pr__nfet_01v8";
    const design = buildStructuralNetlist(fixtureDocument({ components: [...components, external], wires: [] }));
    const spice = printNetlist(design, "spice");
    const spectre = printNetlist(design, "spectre");
    expect(spice.match(/^\.model /gm)).toHaveLength(4);
    expect(spectre.match(/^model /gm)).toHaveLength(4);
    expect(spice).toContain(".model NMOS NMOS(level=1 vto=0.7 kp=120u gamma=0.5 phi=0.7 lambda=0.02)");
    expect(spice).toContain(".model PMOS PMOS(level=1 vto=-0.7 kp=40u gamma=0.5 phi=0.7 lambda=0.02)");
    expect(spice).toContain(".model NPN NPN(is=1e-14 bf=100 br=1 vaf=100 rb=10 rc=1 re=0.5)");
    expect(spice).toContain(".model PNP PNP(is=1e-14 bf=100 br=1 vaf=100 rb=10 rc=1 re=0.5)");
    expect(spectre).toContain("model NMOS mos1 type=n level=1 vto=0.7 kp=120u gamma=0.5 phi=0.7 lambda=0.02");
    expect(spectre).toContain("model PMOS mos1 type=p level=1 vto=-0.7 kp=40u gamma=0.5 phi=0.7 lambda=0.02");
    expect(spectre).toContain("model NPN npn is=1e-14 bf=100 br=1 vaf=100 rb=10 rc=1 re=0.5");
    expect(spectre).toContain("model PNP pnp is=1e-14 bf=100 br=1 vaf=100 rb=10 rc=1 re=0.5");
    expect(spice).not.toContain(".model sky130_fd_pr__nfet_01v8");
    expect(spectre).not.toContain("model sky130_fd_pr__nfet_01v8");
    expect(spice).toMatch(/XM4 .* sky130_fd_pr__nfet_01v8 w=/);
    expect(spectre).toMatch(/M4 \(.*\) sky130_fd_pr__nfet_01v8 w=/);
    expect(spice.indexOf(".subckt schematic")).toBeLessThan(spice.indexOf(".model NMOS"));
    expect(spectre.indexOf("subckt schematic")).toBeLessThan(spectre.indexOf("model NMOS"));
  });

  it("folds NF into the built-in Level-1 SPICE multiplier and retains NF in IR, Spectre, and external models", () => {
    const builtin = (type: "nmos" | "pmos", values: Record<string, string>) => {
      const mos = fixtureComponent(type, "M1", 300, 200);
      mos.variantId = "4pin-current";
      Object.assign(mos.values, { "mos:w": "1u", "mos:l": "0.15u", ...values });
      return labeledParts([[mos, type === "nmos"
        ? { d: "D", g: "G", s: "0", b: "0" }
        : { d: "D", g: "G", s: "VDD", b: "VDD" }]]);
    };
    const params = (design: ReturnType<typeof buildStructuralNetlist>) =>
      design.instances.find(instance => instance.componentId === "M1")!.params;

    for (const values of [{}, { "mos:m": "1", "mos:nf": "1" }] as Record<string, string>[]) {
      const design = buildStructuralNetlist(builtin("nmos", values));
      expect(params(design)).toEqual({ w: "1u", l: "0.15u" });
      const spice = printNetlist(design, "spice");
      expect(spice).toContain("M1 D G 0 0 NMOS w=1u l=0.15u");
      expect(spice).not.toContain("m=");
      expect(spice).not.toContain("nf=");
    }

    const nfOnly = buildStructuralNetlist(builtin("nmos", { "mos:nf": "2" }));
    expect(params(nfOnly)).toEqual({ w: "1u", l: "0.15u", nf: "2" });
    expect(printNetlist(nfOnly, "spice")).toContain("M1 D G 0 0 NMOS w=1u l=0.15u m=2\n");
    expect(printNetlist(nfOnly, "spice")).not.toContain("nf=");
    expect(printNetlist(nfOnly, "spectre")).toContain("M1 (D G 0 0) NMOS w=1u l=0.15u nf=2");

    const mOnly = buildStructuralNetlist(builtin("nmos", { "mos:m": "3" }));
    expect(params(mOnly)).toEqual({ w: "1u", l: "0.15u", m: "3" });
    expect(printNetlist(mOnly, "spice")).toContain("M1 D G 0 0 NMOS w=1u l=0.15u m=3\n");
    expect(printNetlist(mOnly, "spectre")).toContain("M1 (D G 0 0) NMOS w=1u l=0.15u m=3");

    for (const [type, nodeText, spectreNodes] of [
      ["nmos", "D G 0 0", "(D G 0 0)"],
      ["pmos", "D G VDD VDD", "(D G VDD VDD)"]
    ] as const) {
      const design = buildStructuralNetlist(builtin(type, { "mos:m": "3", "mos:nf": "2" }));
      expect(params(design)).toEqual({ w: "1u", l: "0.15u", m: "3", nf: "2" });
      const spice = printNetlist(design, "spice");
      expect(spice).toContain(`M1 ${nodeText} ${type === "nmos" ? "NMOS" : "PMOS"} w=1u l=0.15u m=6`);
      expect(spice).not.toContain("nf=");
      expect(printNetlist(design, "spectre")).toContain(
        `M1 ${spectreNodes} ${type === "nmos" ? "NMOS" : "PMOS"} w=1u l=0.15u m=3 nf=2`
      );
    }

    for (const model of ["sky130_fd_pr__nfet_01v8", "custom_nfet"]) {
      const mos = fixtureComponent("nmos", "M1", 300, 200);
      mos.variantId = "4pin-current";
      Object.assign(mos.values, {
        [NETLIST_MODEL_VALUE_KEY]: model,
        "mos:w": "1u", "mos:l": "0.15u", "mos:m": "3", "mos:nf": "2"
      });
      const design = buildStructuralNetlist(labeledParts([[mos, { d: "D", g: "G", s: "0", b: "0" }]]));
      expect(params(design)).toEqual({ w: "1u", l: "0.15u", m: "3", nf: "2" });
      expect(printNetlist(design, "spice")).toContain(
        `XM1 D G 0 0 ${model} w=1u l=0.15u m=3 nf=2`
      );
      expect(printNetlist(design, "spectre")).toContain(
        `M1 (D G 0 0) ${model} w=1u l=0.15u m=3 nf=2`
      );
    }
  });

  it("defaults a 3-terminal NMOS bulk to ground and exposes supply ports", () => {
    const vdd = fixtureComponent("vdd", "VDD1", 300, 40);
    const nmos = fixtureComponent("nmos", "M1", 300, 120);
    nmos.values["mos:w"] = "1u";
    nmos.values["mos:l"] = "0.15u";
    const gnd = fixtureComponent("gnd", "GND1", 300, 220);
    const document = fixtureDocument({
      components: [vdd, nmos, gnd],
      wires: [
        wireBetween("w1", vdd, "vdd", nmos, "d"),
        wireBetween("w2", nmos, "g", gnd, "g"),
        wireBetween("w3", nmos, "s", gnd, "g")
      ]
    });
    const design = buildStructuralNetlist(document);
    expect(design.ports).toEqual(["VDD", "GND"]);
    expect(design.diagnostics).toContainEqual(expect.objectContaining({ code: "BULK_DEFAULTED", severity: "warning" }));
    expect(design.diagnostics.filter(item => item.severity === "error")).toEqual([]);
    expect(printNetlist(design, "spice")).toContain("M1 VDD GND GND GND");
  });

  it("defaults three-terminal PMOS bulk to VDD and exports a native built-in instance", () => {
    const vdd = fixtureComponent("vdd", "VDD1", 300, 40);
    const pmos = fixtureComponent("pmos", "M2", 300, 140);
    const gnd = fixtureComponent("gnd", "GND1", 300, 240);
    const document = fixtureDocument({
      components: [vdd, pmos, gnd],
      wires: [
        wireBetween("w1", vdd, "vdd", pmos, "s"),
        wireBetween("w2", pmos, "g", gnd, "g"),
        wireBetween("w3", pmos, "d", gnd, "g")
      ]
    });
    const design = buildStructuralNetlist(document, { globalNets: ["VDD"] });
    expect(design.diagnostics).toContainEqual(expect.objectContaining({ code: "BULK_DEFAULTED", severity: "warning" }));
    expect(design.diagnostics.filter(item => item.severity === "error")).toEqual([]);
    expect(design.instances.find(instance => instance.componentId === pmos.id)).toMatchObject({
      master: "PMOS",
      nodes: ["GND", "GND", "VDD", "VDD"]
    });
    const spice = printNetlist(design, "spice");
    expect(spice).toContain("M2 GND GND VDD VDD PMOS");
    expect(spice).toContain(".model PMOS PMOS(");
    expect(printNetlist(design, "spectre")).toContain("model PMOS mos1 type=p");
  });

  it("prints BJTs with the selected process model", () => {
    const npn = fixtureComponent("npn", "Q1", 300, 100);
    const document = fixtureDocument({ components: [npn], wires: [] });
    const design = buildStructuralNetlist(document, {
      config: {
        process: "sky130",
        devices: {
          nmos: "sky130_fd_pr__nfet_01v8",
          pmos: "sky130_fd_pr__pfet_01v8",
          npn: "sky130_fd_pr__npn_05v5_W0p68L0p68",
          pnp: "sky130_fd_pr__pnp_05v5_W0p68L0p68",
          resistor: "R",
          capacitor: "C",
          inductor: "L",
          diode: "PDIODE"
        }
      }
    });
    expect(printNetlist(design, "spice")).toContain("Q1 net0 net1 net2 sky130_fd_pr__npn_05v5_W0p68L0p68");
    expect(printNetlist(design, "spice")).not.toContain(".model");
    expect(printNetlist(design, "spectre")).not.toContain("model ");
  });

  it("is deterministic", () => {
    const document = dividerDocument();
    expect(buildStructuralNetlist(document)).toEqual(buildStructuralNetlist(document));
  });

  it("reports empty and malformed custom model names while retaining the instance", () => {
    for (const [name, code] of [["", "MISSING_MODEL"], ["name with spaces", "INVALID_MODEL"]]) {
      const config = defaultDeviceConfig("custom");
      config.devices.nmos = name;
      const design = buildStructuralNetlist(mosDocument(), { config });
      expect(design.diagnostics).toContainEqual(expect.objectContaining({ componentId: "M1", code, severity: "error" }));
      expect(design.instances).toContainEqual(expect.objectContaining({ componentId: "M1", master: "NMOS" }));
      expect(printNetlist(design, "spice")).toMatch(/^\s*M1 .* NMOS w=/m);
    }
  });

  it("preserves case-sensitive labels and exports distinct SPICE names for them", () => {
    const document = dividerDocument();
    const wireA = document.wires.find(wire => wire.id === "w1")!;
    const wireB = document.wires.find(wire => wire.id === "w2")!;
    document.netLabels = [
      { id: "label-input", name: "INPUT", attachment: { wireId: wireA.id, point: wireA.points[0] } },
      { id: "label-input-lower", name: "input", attachment: { wireId: wireB.id, point: wireB.points[0] } }
    ];
    document.components.push({ ...fixtureComponent("resistor", "R3", 600, 260), ref: "r1" });
    const design = buildStructuralNetlist(document);
    expect(design.diagnostics).not.toContainEqual(expect.objectContaining({ code: "NAME_COLLISION" }));
    expect(design.diagnostics).toContainEqual(expect.objectContaining({ code: "DUPLICATE_REF", componentId: "R3" }));
    const resistor = design.instances.find(instance => instance.ref === "R1")!;
    expect(resistor.nodes).toEqual(["INPUT", "input"]);
    expect(printNetlist(design, "spectre")).toContain("R1 (INPUT input)");
    expect(printNetlist(design, "spice")).toContain("R1 INPUT input_2");
  });

  it("keeps exportable instances when the bulk is floating or source waveform is unknown", () => {
    const original = mosDocument();
    const document = fixtureDocument({
      components: original.components,
      wires: original.wires.filter(wire => wire.id !== "w4")
    });
    document.components.find(component => component.ref === "VG")!.variantId = "unknown-waveform";
    const design = buildStructuralNetlist(document);
    expect(design.diagnostics).toContainEqual(expect.objectContaining({ code: "BULK_UNCONNECTED", componentId: "M1", pinId: "b" }));
    expect(design.diagnostics).toContainEqual(expect.objectContaining({ code: "UNSUPPORTED_SOURCE", componentId: "VG" }));
    expect(design.instances.map(instance => instance.ref)).toEqual(["M1"]);
    expect(printNetlist(design, "spectre")).toMatch(/M1 \([^)]*net\d+\)/);
  });

  it("rejects invalid MOS parameter bounds and prints native unit suffixes", () => {
    const document = mosDocument();
    const mos = document.components.find(component => component.ref === "M1")!;
    Object.assign(mos.values, { "mos:w": "-1u", "mos:l": "0", "mos:m": "1.5", "mos:nf": "9007199254740993" });
    const invalid = buildStructuralNetlist(document);
    expect(invalid.diagnostics.filter(item => item.code === "INVALID_VALUE" && item.componentId === "M1")).toHaveLength(4);
    expect(printNetlist(invalid, "spice")).toContain("w={M1_W} l={M1_L}");
    const divider = dividerDocument();
    divider.components.find(component => component.ref === "R1")!.values.main = "2 M";
    divider.components.find(component => component.ref === "R2")!.values.main = "4 µ";
    const design = buildStructuralNetlist(divider);
    expect(printNetlist(design, "spice")).toMatch(/R1 \S+ \S+ 2meg/);
    expect(printNetlist(design, "spice")).toMatch(/R2 \S+ \S+ 4u/);
    expect(printNetlist(design, "spectre")).toContain("resistor r=2M");
  });
});
