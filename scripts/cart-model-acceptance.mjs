import assert from "node:assert/strict";

// The local QA harness supplies an authenticated partner cart and its expected
// SKU → model pairs. Read the rendered glyphs, not just the accessible name.
export async function checkCartModels(page, expected) {
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(page.url()).hostname));
  assert.ok(Object.keys(expected).length > 0);
  await page.evaluate(() => document.fonts.ready);
  const results = [];
  for (const [sku, model] of Object.entries(expected)) {
    const identity = page.locator("[data-cart-product-identity]").filter({
      has: page.getByText(`SKU ${sku}`, { exact: true }),
    });
    const label = identity.locator("a, p");
    await label.waitFor();
    assert.equal(await label.innerText(), model);
    const measurement = await label.evaluate(async (element) => {
      element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      await new Promise(requestAnimationFrame);
      const text = element.firstChild;
      if (text.nodeType !== Node.TEXT_NODE || text.data !== element.innerText) {
        throw new Error("Expected one text node for the full model");
      }
      const skuBox = element.parentElement.querySelector("span").getBoundingClientRect();
      const identity = element.parentElement.getBoundingClientRect();
      const range = document.createRange();
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const bounds = {
        left: Math.max(0, box.left), right: Math.min(innerWidth, box.right),
        top: Math.max(0, box.top), bottom: Math.min(innerHeight, box.bottom),
      };
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const rect = parent.getBoundingClientRect();
        const css = getComputedStyle(parent);
        if (css.overflowX !== "visible") {
          bounds.left = Math.max(bounds.left, rect.left);
          bounds.right = Math.min(bounds.right, rect.right);
        }
        if (css.overflowY !== "visible") {
          bounds.top = Math.max(bounds.top, rect.top);
          bounds.bottom = Math.min(bounds.bottom, rect.bottom);
        }
      }
      const hidden = [];
      for (let i = 0; i < text.length; i++) {
        range.setStart(text, i);
        range.setEnd(text, i + 1);
        const r = range.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        if (!r.width || !r.height || r.left < bounds.left - 1 || r.right > bounds.right + 1 ||
            r.top < bounds.top - 1 || r.bottom > bounds.bottom + 1 || !element.contains(hit)) {
          hidden.push(i);
        }
      }
      return {
        hidden, width: box.width, height: box.height, contentHeight: element.scrollHeight,
        font: style.fontSize, clamp: style.webkitLineClamp, overflow: style.overflow,
        fits: skuBox.right <= identity.right + 1 &&
          element.scrollWidth <= element.clientWidth + 1 &&
          element.scrollHeight <= element.clientHeight + 1 &&
          document.documentElement.scrollWidth <= innerWidth && scrollX === 0,
      };
    });
    results.push({ sku, model, ...measurement });
  }
  const failed = results.filter((item) => item.hidden.length || !item.fits);
  assert.deepEqual(failed, [], `Clipped cart models: ${failed.map((item) => item.model).join(", ")}`);
  return results;
}
