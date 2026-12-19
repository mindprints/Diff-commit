const test = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const url = require("node:url").pathToFileURL(
  require("node:path").join(__dirname, "Studio-Trial.html"),
).href;
test("Studio isolated trial", async (t) => {
  const b = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    channel: process.env.CHROME_PATH ? undefined : "chrome",
    args: ["--no-sandbox"],
  });
  t.after(() => b.close());
  const ctx = await b.newContext({ viewport: { width: 1366, height: 850 } });
  let errors = [];
  const open = async () => {
    let p = await ctx.newPage();
    p.on("pageerror", (e) => errors.push(e.message));
    p.setDefaultTimeout(4000);
    await p.goto(url);
    await saved(p);
    return p;
  };
  const saved = (p) =>
    p.waitForFunction(
      () => document.querySelector("#state").textContent === "Saved locally",
    );
  let p = await open();
  await t.test(
    "Editor split button persists and runs with Prompt hidden",
    async () => {
      await p.fill("#instruction", "leave my free-form text alone");
      await p.click("#presets button:first-child");
      await p.click("#choosePrompt");
      await p.keyboard.press("Escape");
      assert.equal(await p.isVisible("#promptChoices"), false);
      await p.click("#choosePrompt");
      await p.click('#promptChoices button:text("Shorten")');
      assert.equal(await p.textContent("#which"), "1 / 10");
      await saved(p);
      await p.reload();
      await saved(p);
      assert.equal(await p.textContent("#executePrompt"), "Shorten");
      await p.click("#executePrompt");
      assert.equal(await p.isVisible("#promptPanel"), false);
      assert.equal(await p.isVisible("#review"), true);
      assert.equal(await p.textContent("#which"), "1 / 2");
      assert.equal(
        await p.inputValue("#instruction"),
        "leave my free-form text alone",
      );
      await p.click("#undo");
      await p.click("#presets button:last-child");
    },
  );
  await t.test("multiple passages constrain suggestions", async () => {
    await p.evaluate(() => {
      ed.setSelectionRange(
        text.indexOf("bookseler"),
        text.indexOf("bookseler") + 9,
      );
      ed.dispatchEvent(new MouseEvent("mousedown", { ctrlKey: true }));
      ed.setSelectionRange(text.indexOf("one book a week"), text.length);
      counts();
    });
    await p.click("#choosePrompt");
    await p.getByText("Polish", { exact: true }).click();
    await p.click("#executePrompt");
    assert.equal(await p.textContent("#which"), "1 / 2");
    await p.click("#allNew");
    assert.match(await p.inputValue("#ed"), /the station/);
    await p.click("#undo");
    await p.click("#undo");
  });
  await t.test(
    "custom wording survives mode, group and forced page close",
    async () => {
      await p.click("#next");
      await p.click(".alt");
      await p.evaluate(() => {
        ed.value = ed.value.replace("the station", "my neighbour");
        ed.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await p.selectOption("#mode", "1");
      await p.selectOption("#level", { label: "Paragraph" });
      await p.click("#theme");
      await saved(p);
      const draft = await p.inputValue("#ed");
      assert.match(draft, /bookseller at my neighbour/);
      await p.close({ runBeforeUnload: false });
      p = await open();
      assert.equal(await p.inputValue("#ed"), draft);
      assert.equal(await p.getAttribute("body", "class"), "night");
      if (process.env.STUDIO_SHOT)
        await p.screenshot({ path: process.env.STUDIO_SHOT });
    },
  );
  await t.test(
    "named version, restore, recover draft and preserve history",
    async () => {
      await p.click("#save");
      await p.fill("form input", "Milestone");
      await p.click("form button");
      await p.fill("#ed", "unsaved paragraph");
      await p.click("#hist");
      await p.locator("summary").first().click();
      await p.locator("details[open] button").click();
      await saved(p);
      await p.reload();
      await saved(p);
      await p.click("#hist");
      assert.match(await p.textContent("#body"), /Restored Milestone/);
      await p
        .locator("summary")
        .filter({ hasText: "Before restore" })
        .first()
        .click();
      await p.locator("details[open] button").click();
      assert.equal(await p.inputValue("#ed"), "unsaved paragraph");
    },
  );
  await t.test("import D&C copy and old commits", async () => {
    await p.click("#import");
    const files = p.locator("#body input");
    await files.first().setInputFiles({
      name: "content.md",
      mimeType: "text/plain",
      buffer: Buffer.from("New copy"),
    });
    await files.last().setInputFiles({
      name: "commits.json",
      mimeType: "application/json",
      buffer: Buffer.from('[{"commitNumber":1,"content":"Early version"}]'),
    });
    await p.click("#body button");
    await p.waitForSelector("#modal", { state: "hidden" });
    await saved(p);
    assert.equal(await p.inputValue("#ed"), "New copy");
    await p.click("#hist");
    assert.match(await p.textContent("#body"), /Early version/);
    await p.click("#closeDlg");
  });
  await t.test("stale tab cannot overwrite newer saved draft", async () => {
    await saved(p);
    let other = await open();
    await p.fill("#ed", "first tab");
    await saved(p);
    await other.fill("#ed", "second tab");
    await other.waitForFunction(() =>
      document.querySelector("#state").textContent.includes("Conflict"),
    );
    await other.close();
    await p.reload();
    await saved(p);
    assert.equal(await p.inputValue("#ed"), "first tab");
    await p.click("#hist");
    await p.getByText("Conflicting draft").waitFor();
    assert.match(await p.textContent("#body"), /second tab/);
  });
  await t.test(
    "compare arbitrary versions without changing draft",
    async () => {
      await p.selectOption('[aria-label="Earlier version"]', { index: 0 });
      await p.selectOption('[aria-label="Later version"]', { index: 1 });
      await p.click("#body .row button");
      assert.match(await p.textContent(".comparison"), /bookseller/);
      assert.equal(await p.inputValue("#ed"), "first tab");
      await p.click("#closeDlg");
    },
  );
  await t.test("small laptop layouts and saved workspace", async () => {
    await p.setViewportSize({ width: 980, height: 700 });
    for (const name of ["Studio", "Research", "Proofread", "Write", "Edit"]) {
      await p.getByRole("button", { name, exact: true }).click();
      assert.ok(
        await p.evaluate(() => document.body.scrollWidth <= innerWidth),
      );
    }
    await saved(p);
    await p.reload();
    await saved(p);
    assert.equal(await p.locator("#chat").isVisible(), false);
  });
  assert.deepEqual(errors, []);
});
