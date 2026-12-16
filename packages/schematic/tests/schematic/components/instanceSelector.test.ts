// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { svgPathBounds } from "../../../src/schematic/view-geometry";
import { findInstancePaletteMatches, InstanceSelector, paletteSymbolPreview } from "../../../src/schematic/instanceSelector";

describe("schematic instance palette search", () => {
  it("finds component and template names containing the query", () => {
    expect(findInstancePaletteMatches("amp")).toEqual(["amp", "opAmp", "diffAmp", "flipped_amp_diff"]);
  });

  it("ranks prefix matches before other substring matches", () => {
    expect(findInstancePaletteMatches("diff")).toEqual([
      "diffIProbe",
      "differentiator",
      "diffAmp",
      "diffOta",
      "diffComparator",
      "flipped_amp_diff"
    ]);
    expect(findInstancePaletteMatches("sli")).toEqual(["slicer"]);
  });

  it("namespaces combobox and listbox IDs for independently mounted editors", () => {
    const first = selectorFixture();
    const second = selectorFixture();

    first.selector.render();
    second.selector.render();

    const firstIds = idsIn(first.target.innerHTML);
    const secondIds = idsIn(second.target.innerHTML);
    expect(firstIds.size).toBeGreaterThan(2);
    expect([...firstIds].every((id) => !secondIds.has(id))).toBe(true);
    expect(first.target.innerHTML).not.toContain('id="schematic-instance-query"');
  });

  it.each([
    ["rectangle", "-4 -4 68 48"],
    ["triangle", "-4 -4 88 88"]
  ] as const)("pads the %s preview without distorting its outline", (type, viewBox) => {
    const preview = paletteSymbolPreview(type);
    expect(preview).toContain(`viewBox="${viewBox}"`);
    expect(preview).toContain('preserveAspectRatio="xMidYMid meet"');
  });

  it("lays out the voltage probe thumbnail horizontally", () => {
    const node = document.createElement("div");
    node.innerHTML = paletteSymbolPreview("voltageProbe");
    const path = node.querySelector("path")!.getAttribute("d")!;
    const bounds = svgPathBounds(path)!;
    expect(bounds.width).toBe(80);
    expect(bounds.height).toBeLessThan(bounds.width / 2);
  });

  it.each([
    ["opAmp", "diffAmp"], ["ota", "diffOta"], ["comparator", "diffComparator"]
  ] as const)("fits %s and %s thumbnails to comparable heights", (single, differential) => {
    function visibleHeight(type: typeof single | typeof differential) {
      const node = document.createElement("div");
      node.innerHTML = paletteSymbolPreview(type);
      const frame = node.querySelector("svg")!.getAttribute("viewBox")!.split(" ").map(Number);
      const path = node.querySelector("path")!.getAttribute("d")!;
      const bounds = svgPathBounds(path)!;
      return bounds.height * Math.min(66 / frame[2], 36 / frame[3]);
    }
    const ratio = visibleHeight(differential) / visibleHeight(single);
    expect(ratio).toBeGreaterThan(0.8);
    expect(ratio).toBeLessThan(1.3);
  });

  it.each([
    ["transmission_gate", "transmissionGate"],
    ["pass_gate", "transmissionGate"],
    ["pass_g", "transmissionGate"],
    ["gate", "transmissionGate"],
    [" PASS_GATE ", "transmissionGate"],
    ["nch", "nmos"],
    ["NCH", "nmos"],
    ["pch", "pmos"]
  ])("resolves %s to one canonical component", (query, type) => {
    expect(findInstancePaletteMatches(query)).toEqual([type]);
  });
});

function selectorFixture() {
  const root = document.createElement("div");
  const target = root.appendChild(document.createElement("div"));
  target.dataset.paletteItems = "";
  const selector = new InstanceSelector(root, {
    currentItem: () => "resistor",
    activeItem: () => null,
    isPlacementMode: () => false,
    activateItem: () => {},
    previewItem: () => {},
    onStatusChange: () => {}
  });
  return { selector, target };
}

function idsIn(source: string) {
  return new Set([...source.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
}
