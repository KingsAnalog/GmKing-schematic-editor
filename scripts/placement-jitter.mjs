import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serveDist, launchBrowser, openPage, navigate, waitFor, evaluate, clickSelector } from "./browser-smoke.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const dist = path.resolve(here, "../apps/web/dist");
const server = await serveDist(dist);
const browser = await launchBrowser();
let page;

async function jitterClick(x, y, jitter) {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  if (jitter) await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + jitter, y: y + jitter / 2, button: "left", buttons: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x + jitter, y: y + jitter / 2, button: "left", clickCount: 1 });
}

async function armResistor() {
  await clickSelector(page, "[data-sidebar-tab='library']");
  await clickSelector(page, "[data-library-item='resistor']");
}

async function cancelPlacement() {
  for (const type of ["keyDown", "keyUp"]) {
    await page.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  }
}

async function armMobileResistor() {
  await evaluate(page, () => document.querySelector("[data-schematic-paper]").focus());
  for (const [key, code, windowsVirtualKeyCode] of [["i", "KeyI", 73], ["Enter", "Enter", 13]]) {
    for (const type of ["keyDown", "keyUp"]) {
      await page.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode });
    }
  }
  await waitFor(page, () => document.querySelector("[data-schematic-instance-browser]").hidden, "Add Instance did not close");
}

const componentCount = () => evaluate(page, () => document.querySelectorAll(".joint-element[model-id]").length);

try {
  page = await openPage(browser.baseUrl, server.url);
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 980, deviceScaleFactor: 1, mobile: false });
  await navigate(page, server.url);
  await waitFor(page, () => Boolean(document.querySelector("[data-schematic-paper] svg")), "editor did not mount");

  for (const [index, jitter] of [0, 2, 5].entries()) {
    await armResistor();
    await jitterClick(600 + index * 150, 400 + index * 60, jitter);
    await cancelPlacement();
    assert.equal(await componentCount(), index + 1, `A ${jitter} px click must place exactly one component`);
  }
  await armResistor();
  await jitterClick(700, 670, 35);
  await cancelPlacement();
  assert.equal(await componentCount(), 3, "A drag must not place a component");

  await page.send("Emulation.setDeviceMetricsOverride", { width: 375, height: 820, deviceScaleFactor: 1, mobile: true });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await navigate(page, server.url);
  await waitFor(page, () => document.documentElement.dataset.effectiveTheme === "dark", "Dark theme was not applied");
  assert.equal(await componentCount(), 3);
  await armMobileResistor();
  const touch = (type, touchPoints) => page.send("Input.dispatchTouchEvent", { type, touchPoints });
  await touch("touchStart", [{ x: 150, y: 355 }]);
  await touch("touchCancel", []);
  const zoom = await evaluate(page, () => document.querySelector(".joint-element[model-id]").getScreenCTM().a);
  await touch("touchStart", [{ x: 125, y: 490, id: 1 }, { x: 225, y: 490, id: 2 }]);
  await touch("touchMove", [{ x: 110, y: 490, id: 1 }, { x: 240, y: 490, id: 2 }]);
  await touch("touchEnd", []);
  assert(await evaluate(page, () => document.querySelector(".joint-element[model-id]").getScreenCTM().a) > zoom);
  await cancelPlacement();
  assert.equal(await componentCount(), 3, "Canceled touch and pinch must not place a component");
  const offset = await evaluate(page, () => document.querySelector(".joint-element[model-id]").getScreenCTM().e);
  await touch("touchStart", [{ x: 295, y: 710 }]);
  await touch("touchMove", [{ x: 250, y: 710 }]);
  await touch("touchEnd", []);
  assert(await evaluate(page, () => document.querySelector(".joint-element[model-id]").getScreenCTM().e) < offset);
  await armMobileResistor();
  // Let Chromium finish the touch scroll sequence before dispatching a new physical tap.
  await new Promise(resolve => setTimeout(resolve, 400));
  await touch("touchStart", [{ x: 180, y: 650 }]);
  await touch("touchEnd", []);
  await waitFor(page, () => document.querySelectorAll(".joint-element[model-id]").length === 5,
    "A touch tap should create a component and leave a placement preview");
  await cancelPlacement();
  assert.equal(await componentCount(), 4, "A touch tap after a canceled gesture must place exactly one component");
  console.log("Placement passed with 0–5 px jitter, mouse drag, canceled touch, pinch and 375 px dark touch tap.");
} finally {
  page?.close();
  await browser?.close();
  await server.close();
}
