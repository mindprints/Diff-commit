const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { _electron } = require("playwright-core");

test("Studio Dev waits for dialogs and restores saved work after a UI change", async (t) => {
  // Change a temporary checkout so tests never reload a writer's open window.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-reload-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  for (const name of [
    "main.cjs", "preload.cjs", "router.cjs", "Studio-Trial.html", "ai.js", "reading.js", "editor.js",
    "node_modules/diff/dist/diff.min.js", "node_modules/jszip/dist/jszip.min.js",
  ]) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(path.join(__dirname, name), file);
  }
  const entry = path.join(dir, "test.cjs");
  fs.writeFileSync(entry, 'require("electron").app.setPath("appData", __dirname); require("./main.cjs");');
  const app = await _electron.launch({ args: [entry, "--studio-dev"], timeout: 30000 });
  try {
    const page = await app.firstWindow({ timeout: 10000 });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(6000);
    const saved = page.locator("#state").filter({ hasText: "Saved locally" });
    await saved.waitFor();
    assert.match(await page.title(), /Studio Dev/);
    assert.equal(await page.locator("#workspace section:visible").count(), 4);
    await page.fill("#ed", "Draft for the reload test");
    await page.fill("#instruction", "Keep this prompt");
    await page.click("#context");
    await page.locator("dialog[open]").waitFor();
    const ui = path.join(dir, "Studio-Trial.html");
    fs.writeFileSync(ui + ".tmp", fs.readFileSync(ui, "utf8").replace(">Help<", ">New help<"));
    fs.renameSync(ui + ".tmp", ui);
    await page.waitForTimeout(1400);
    assert.ok(await page.isVisible("dialog[open]"));
    const loaded = page.waitForEvent("load");
    await page.keyboard.press("Escape");
    await loaded;
    await saved.waitFor();
    assert.equal(await page.textContent("#help"), "New help");
    assert.equal(await page.inputValue("#ed"), "Draft for the reload test");
    assert.equal(await page.inputValue("#instruction"), "Keep this prompt");
    await page.locator("#ed").selectText();
    await page.focus("#instruction");
    const reload = page.waitForEvent("load");
    fs.appendFileSync(path.join(dir, "ai.js"), "\n// reload test\n");
    await reload;
    await saved.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), "instruction");
    assert.equal(await page.textContent("#scope"), "25 characters selected");
    assert.deepEqual(errors, []);
  } finally {
    await app.close();
  }
});
