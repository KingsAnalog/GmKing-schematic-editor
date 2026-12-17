import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { clickSelector, evaluate, launchBrowser, navigate, openPage, serveDist, waitFor } from "./browser-smoke.mjs";

const server = await serveDist(fileURLToPath(new URL("../apps/web/dist/", import.meta.url)));
let browser;
let page;
const dialog = "[data-schematic-instance-browser]";
const field = name => `[data-browser-properties] [${name}]`;
const shapeStroke = field("data-property-library-shape-stroke-width");
const templateComponent = field("data-browser-template-component");
const mosWidth = field("data-property-mos-param='w'");

try {
  browser = await launchBrowser();
  page = await openPage(browser.baseUrl, "about:blank");
  await viewport(1440);
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await navigate(page, server.url);
  await waitFor(page, () => !!document.querySelector("[data-schematic-paper] svg"), "Editor did not mount");

  await openBrowser();
  await assertPreview("resistor");
  await assertVisible(field("data-property-value"));
  assert.equal(await visible(templateComponent), false);
  await selectCell("resistor");
  await key("Escape", "Escape");
  assert.equal(await visible(dialog), false, "Escape must close Add Instance after a mouse selection");
  await openBrowser();
  await selectLibrary("shapes");
  for (const shape of ["rectangle", "triangle", "circle", "polygon", "polyline", "arc"]) {
    await selectCell(shape);
    await assertPreview(shape);
    const open = shape === "polyline" || shape === "arc";
    await assertVisible(shapeStroke);
    assert.equal(await visible(field("data-property-library-shape-arrow='endArrow'")), open);
    assert.equal(await visible(field("data-property-library-shape-fill-enabled")), !open);
  }
  await selectCell("triangle");
  await change(shapeStroke, "8");
  await clickSelector(page, field("data-property-library-shape-fill-enabled"));
  await change(field("data-property-library-shape-fill-opacity"), "0.5");
  // The property control currently has focus. Click the selected cell again before pressing Enter.
  await selectCell("triangle");
  await key("Enter", "Enter");
  assert.equal(await visible(dialog), false, "Enter must accept the cell selected by mouse");
  await clickCanvas(650, 320);
  await clickCanvas(580, 440);
  await clickCanvas(720, 440);
  await waitFor(page, () => document.querySelector('[model-id] [stroke-width="8"]'), "Triangle placement did not apply the stroke width");
  const triangle = (await savedDocument()).components.find(item => item.type === "triangle");
  assert.equal(triangle.values.libraryShapeFillEnabled, "true");
  assert.equal(triangle.values.libraryShapeFillOpacity, "0.5");

  await openBrowser();
  await selectLibrary("templates");
  for (const template of ["common_source_nmos", "inverter_mos", "flipped_amp_diff"]) {
    await selectCell(template);
    await assertPreview(template);
    await assertVisible(templateComponent);
  }
  await selectCell("inverter_mos");
  assert.equal(await evaluate(page, selector => document.querySelector(selector).options.length, templateComponent), 3);
  await change(mosWidth, "2u");
  await selectTemplateComponent(1);
  await change(mosWidth, "3u");
  await selectTemplateComponent(0);
  assert.equal(await evaluate(page, selector => document.querySelector(selector).value, mosWidth), "2u");
  await clickSelector(page, ".browser-place");
  await clickCanvas(900, 400);
  await key("Escape", "Escape");
  await waitFor(page, () => document.querySelectorAll(".joint-element[model-id]").length >= 4, "Template was not placed");
  const template = await savedDocument();
  assert.equal(template.components.find(item => item.type === "pmos").values["mos:w"], "2u");
  assert.equal(template.components.find(item => item.type === "nmos").values["mos:w"], "3u");
  assert(template.wires.length >= 3, "Template wires were not retained");

  await openBrowser();
  await selectLibrary("templates");
  await selectCell("flipped_amp_diff");
  await clickSelector(page, ".browser-place");
  await clickCanvas(830, 600);
  await key("Escape", "Escape");
  await waitFor(page, () => {
    const { activeDocumentId } = JSON.parse(localStorage.getItem("schematic-workspace"));
    const doc = JSON.parse(localStorage.getItem("adc-helper-schematic:" + activeDocumentId))?.state.document;
    const amp = doc?.components.find(item => item.type === "diffAmp");
    if (!amp) return false;
    return [[-80, -20], [-80, 20], [40, -20], [40, 20]].every(([dx, dy]) =>
      doc.wires.some(wire => [wire.points[0], wire.points.at(-1)].some(point =>
        point.x === amp.x + dx && point.y === amp.y + dy)));
  }, "flipped_amp_diff wires do not meet the four shortened amplifier pins");

  await openBrowser();
  await selectLibrary("amplifiers");
  await selectCell("gm");
  await assertPreview("gm");
  await assertGmThumbnail();
  assert.equal(await evaluate(page, () => document.querySelector('[data-cell-item="opAmp"] .browser-cell-badge').textContent), "OPA");
  assert.equal(await visible('[data-cell-item="idealGm"]'), false);
  await selectLibrary("sources");
  assert.equal(await evaluate(page, () => document.querySelector('[data-cell-item="diffIProbe"] .browser-option-name').textContent), "different_iprobe");
  await selectLibrary("passives");
  await selectCell("inductor");
  await assertPreview("four-turn 3D inductor");
  const coil = field('data-property-inductor-symbol-value="3d"');
  const plan = field('data-property-inductor-symbol-value="plan"');
  assert.equal(await evaluate(page, selector => document.querySelector(selector).ariaPressed, coil), "true");
  assert(await evaluate(page, () => {
    const panel = document.querySelector("[data-browser-properties]");
    const symbol = panel.querySelector("[data-property-inductor-symbol-row]");
    const dot = panel.querySelector("[data-property-inductor-dot-row]");
    return symbol.nextElementSibling === dot;
  }));
  await clickExposed(plan);
  assert.equal(await evaluate(page, selector => document.querySelector(selector).ariaPressed, plan), "true");
  await clickSelector(page, ".browser-place");
  await clickCanvas(700, 650);
  await key("Escape", "Escape");
  await waitFor(page, () => {
    const { activeDocumentId } = JSON.parse(localStorage.getItem("schematic-workspace"));
    return JSON.parse(localStorage.getItem("adc-helper-schematic:" + activeDocumentId))?.state.document.components
      .some(item => item.type === "inductor" && item.values.inductorSymbol === "plan");
  }, "The placed inductor did not retain its plan-style symbol");

  await clickSelector(page, "[data-schematic-open-options]");
  await change("[data-schematic-language-select]", "zh");
  await change("[data-schematic-theme-select]", "dark");
  await clickSelector(page, "[data-schematic-options-close]");
  await viewport(375);
  await openBrowser();
  await selectLibrary("shapes");
  await selectCell("triangle");
  await assertPreview("triangle at 375px in dark mode");
  await assertVisible(shapeStroke);
  await selectLibrary("templates");
  await selectCell("inverter_mos");
  await assertPreview("inverter at 375px in dark mode");
  await assertVisible(templateComponent);
  await selectCell("flipped_amp_diff");
  await assertPreview("flipped_amp_diff at 375px in dark mode");
  await selectLibrary("passives");
  await selectCell("inductor");
  await assertPreview("3D inductor at 375px in dark mode");
  await selectLibrary("transistors");
  const transistorNames = await evaluate(page, () => ["nmos", "pmos", "npn", "pnp"].map(type =>
    document.querySelector(`[data-cell-item="${type}"] .browser-option-name`).textContent));
  assert.deepEqual(transistorNames, ["NMOS", "PMOS", "NPN", "PNP"]);
  await selectLibrary("amplifiers");
  assert.equal(await evaluate(page, () => document.querySelector('[data-cell-item="ota"] .browser-option-name').textContent), "OTA");
  await selectCell("gm");
  await assertPreview("gm at 375px in dark mode");
  await assertGmThumbnail();
  assert.equal(await evaluate(page, () => document.documentElement.dataset.effectiveTheme), "dark");
  console.log("Add Instance passed at desktop and 375px, including the gm thumbnail, catalog names, inductor styles, shapes and templates.");
} finally {
  page?.close();
  await browser?.close();
  await server.close();
}

async function openBrowser() {
  await evaluate(page, () => document.querySelector("[data-schematic-paper]").focus());
  await key("i", "KeyI", "i");
  await waitFor(page, selector => !document.querySelector(selector).hidden, "I did not open Add Instance", { args: [dialog] });
}

async function selectLibrary(id) { await clickExposed(`[data-library-id="${id}"]`); }
async function selectCell(id) { await clickExposed(`[data-cell-item="${id}"]`); }

async function clickExposed(selector) {
  await evaluate(page, selector => document.querySelector(selector).scrollIntoView({ block: "nearest" }), selector);
  await clickSelector(page, selector);
}

async function assertPreview(label) {
  assert(await evaluate(page, () => {
    const preview = document.querySelector("[data-browser-symbol]");
    preview.scrollIntoView({ block: "nearest" });
    const column = preview.parentElement.getBoundingClientRect();
    const svg = preview.querySelector("svg");
    const bounds = svg?.getBoundingClientRect();
    const ink = svg?.querySelector("g")?.getBoundingClientRect();
    const box = preview.getBoundingClientRect();
    return bounds?.height > 0 && ink?.width > 0 && ink.height > 0 &&
      box.left >= column.left - 1 && box.right <= column.right + 1 &&
      ink.left >= box.left - 1 && ink.right <= box.right + 1 &&
      ink.top >= box.top - 1 && ink.bottom <= box.bottom + 1 &&
      box.top >= preview.previousElementSibling.getBoundingClientRect().bottom - 1 &&
      box.bottom <= preview.nextElementSibling.getBoundingClientRect().top + 1;
  }), `${label} preview overflows or overlaps its properties`);
}

async function assertGmThumbnail() {
  assert(await evaluate(page, () => {
    const svg = document.querySelector('[data-cell-item="gm"] .browser-cell-preview svg');
    const view = svg.viewBox.baseVal;
    return [...svg.querySelectorAll("path")].every(path => {
      const box = path.getBBox();
      const pad = Number(path.getAttribute("stroke-width")) / 2;
      return box.x - pad >= view.x && box.y - pad >= view.y &&
        box.x + box.width + pad <= view.x + view.width &&
        box.y + box.height + pad <= view.y + view.height;
    });
  }), "gm thumbnail clips the symbol outline");
}

async function visible(selector) {
  return evaluate(page, selector => !!document.querySelector(selector)?.getClientRects().length, selector);
}
async function assertVisible(selector) { assert(await visible(selector), `${selector} is hidden`); }

async function change(selector, value) {
  await evaluate(page, (selector, value) => {
    const input = document.querySelector(selector);
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, selector, value);
}

async function selectTemplateComponent(index) {
  await evaluate(page, (selector, index) => {
    const select = document.querySelector(selector);
    select.selectedIndex = index;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }, templateComponent, index);
}

async function savedDocument() {
  return evaluate(page, () => {
    const { activeDocumentId } = JSON.parse(localStorage.getItem("schematic-workspace"));
    return JSON.parse(localStorage.getItem("adc-helper-schematic:" + activeDocumentId)).state.document;
  });
}

async function viewport(width) {
  await page.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
}

async function key(key, code, text) {
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, ...(text ? { text } : {}) });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code });
}

async function clickCanvas(x, y) {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
