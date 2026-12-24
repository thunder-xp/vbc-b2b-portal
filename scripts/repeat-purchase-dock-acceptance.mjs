import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

// Run on a fresh, authenticated local QA partner page with touch enabled.
// The QA harness owns login and database snapshots. Never confirm a purchase here.
async function inspectDock(dock) {
  return dock.evaluate((button) => {
    const style = getComputedStyle(button);
    const box = button.getBoundingClientRect();
    const action = button.querySelector("b").getBoundingClientRect();
    const ancestors = [];
    for (let el = button.parentElement; el; el = el.parentElement) {
      ancestors.push({ tag: el.tagName, opacity: Number(getComputedStyle(el).opacity) });
    }
    const canvas = document.createElement("canvas").getContext("2d");
    canvas.fillStyle = style.backgroundColor;
    canvas.fillRect(0, 0, 1, 1);
    return {
      opacity: Number(style.opacity),
      alpha: canvas.getImageData(0, 0, 1, 1).data[3],
      background: style.backgroundColor,
      colorScheme: style.colorScheme,
      ancestors,
      focus: document.activeElement === button,
      focusVisible: button.matches(":focus-visible"),
      outline: style.outlineStyle,
      hover: button.matches(":hover"),
      transition: style.transitionDuration,
      scrollY: window.scrollY,
      height: box.height,
      actionInside: action.right <= innerWidth && action.bottom <= innerHeight && action.left >= 0,
      behind: [...document.querySelectorAll("[data-smart-row]")].filter((row) => {
        const rect = row.getBoundingClientRect();
        return rect.bottom > box.top && rect.top < box.bottom;
      }).map((row) => row.dataset.smartRow),
    };
  });
}

export async function verifyRepeatDock(page, capture = () => {}) {
  assert.equal(new URL(page.url()).hostname, "127.0.0.1");
  const row = (sku) => page.locator(`[data-smart-row="${sku}"]`);
  const dock = page.locator("[data-smart-dock]");
  const dialog = page.locator("dialog[open]");
  await page.locator("[data-smart-toggle]:visible").first().click();
  await row("QA001").locator("input[inputmode]").fill("4");
  for (const sku of ["QA006", "QA011"]) await row(sku).getByRole("checkbox").check();
  await page.locator("h1").first().click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await dock.waitFor();
  const failures = [];
  async function sample(name) {
    const state = await inspectDock(dock);
    await capture(name, state);
    if (state.alpha !== 255 || state.opacity !== 1 || state.ancestors.some((a) => a.opacity !== 1)) {
      failures.push(name);
    }
    assert(state.actionInside);
    return state;
  }

  const initial = await sample("before");
  assert(initial.behind.length > 0, "Exercise a row underneath the fixed surface");
  for (const input of ["touch", "keyboard"]) {
    if (input === "touch") {
      await dock.tap();
      await dialog.locator("[data-smart-check]:not([data-smart-submit])").tap();
      await dialog.locator("[data-smart-submit]").waitFor();
      // On a hybrid device the pointer can stay over the dock as the sheet closes.
      const { width, height } = page.viewportSize();
      await page.mouse.move(width / 2, height - initial.height / 2);
      await page.keyboard.press("Escape");
    } else {
      await dock.press("Enter");
      await dialog.getByRole("button", { name: "Închide", exact: true }).tap();
    }
    await dialog.waitFor({ state: "hidden" });
    const immediate = await sample(input + "-return");
    assert(immediate.focus);
    if (input === "touch") assert(immediate.focusVisible && immediate.outline !== "none");
    await dock.evaluate((el) => Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished)));
    await sample(input + "-settled");
    await wait(500);
    const stable = await sample(input + "-500");
    assert(stable.focus && stable.height === initial.height);
    if (input === "touch") assert(stable.hover);
    assert.deepEqual(await page.locator('[data-smart-row][data-selected="true"] input[inputmode]')
      .evaluateAll((fields) => fields.map((field) => Number(field.value)).sort()), [1, 1, 4]);
  }
  await dock.hover();
  await dock.evaluate((el) => Promise.allSettled(el.getAnimations().map((a) => a.finished)));
  assert((await sample("hover")).hover);
  const last = page.locator("[data-smart-row]").last();
  await last.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  const end = await sample("end");
  const bounds = await last.boundingBox();
  assert(bounds && bounds.y >= 0 && bounds.y + bounds.height <= page.viewportSize().height - end.height);
  assert.deepEqual(failures, [], "Repeat purchase dock must remain opaque on return and hover");
}

// A dedicated local partner fixture must have QA001, QA006 and QA011 in its history.
// Use an external QA state file for the CLI, or pass in-memory state from the local harness.
export async function runDockMatrix(browser, baseURL, storageState) {
  assert.match(baseURL, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert(storageState, "Set REPEAT_QA_STORAGE_STATE to a local partner session");
  for (const width of [320, 390]) {
    for (const reducedMotion of ["no-preference", "reduce"]) {
      const context = await browser.newContext({
        storageState, baseURL, hasTouch: true, colorScheme: "dark", reducedMotion,
        serviceWorkers: "block", viewport: { width, height: width === 320 ? 740 : 844 },
      });
      try {
        await context.route("**/*", (route) => {
          const url = new URL(route.request().url());
          return url.hostname === "127.0.0.1" ? route.continue() : route.abort();
        });
        await context.addCookies([{ name: "novotech-partner-locale", value: "ro", url: baseURL }]);
        const page = await context.newPage();
        await page.goto("/cabinet/repeat-purchase?period=90");
        await page.getByRole("heading", { name: "Produsele mele", exact: true }).first().waitFor();
        await verifyRepeatDock(page, (name, state) => {
          if (name === "before") assert.equal(state.colorScheme, "dark");
        });
      } finally {
        await context.close();
      }
    }
  }
}

if (import.meta.main) {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    await runDockMatrix(browser, process.env.REPEAT_QA_URL, process.env.REPEAT_QA_STORAGE_STATE);
  } finally {
    await browser.close();
  }
}
