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
    p.locator("#state").filter({ hasText: "Saved locally" }).waitFor();
  let p = await open();
  assert.equal(await p.inputValue("#ed"), "");
  assert.equal(await p.locator("#starter").count(), 0);
  await p.evaluate(() => loadExample());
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
      await p.click("#connection");
      await p.selectOption("#mode", "1");
      await p.click("#closeDlg");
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
    const files = p.locator("#body input[type=file]");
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
    await other.locator("#state").filter({ hasText: "Conflict" }).waitFor();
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
  await t.test(
    "Ctrl-drag keeps separated passages visible across focus, themes, wrapping and scrolling",
    async () => {
      const page = await b.newPage({ viewport: { width: 1366, height: 850 } });
      try {
        await page.exposeFunction("localProof", require("./proof.cjs").run);
        await page.addInitScript(()=>{ window.studioAI = { proof:data=>window.localProof(data), call:async()=>({connected:false}) }; });
        await page.goto(url);
        await saved(page);
        const sample =
          "teh first\nteh middle\nteh last " + "example ".repeat(120) + "\n";
        await page.fill("#ed", sample);
        await page.locator("#ed").evaluate((e) => {
          e.setSelectionRange(0, 0);
          e.scrollTop = 0;
        });
        const { x, y, h, w } = await page.evaluate(() => {
          const e = document.querySelector("#ed"),
            box = e.getBoundingClientRect(),
            c = getComputedStyle(e);
          const ctx = document.createElement("canvas").getContext("2d");
          ctx.font = c.font;
          return {
            x: box.x + parseFloat(c.paddingLeft) + 1,
            y: box.y + parseFloat(c.paddingTop),
            h: parseFloat(c.lineHeight),
            w: ctx.measureText("teh").width,
          };
        });
        for (let row of [0, 2]) {
          if (row) await page.keyboard.down("Control");
          await page.mouse.move(x, y + h * (row + 0.5));
          await page.mouse.down();
          await page.mouse.move(x + w, y + h * (row + 0.5), { steps: 8 });
          await page.mouse.up();
          if (row) await page.keyboard.up("Control");
        }
        await page.click("#instruction");
        const marks = page.locator("#selectionLayer mark");
        assert.deepEqual(await marks.allTextContents(), ["teh", "teh"]);
        assert.equal(await page.textContent("#scope"), "2 selections");
        const color = () =>
          marks.first().evaluate((m) => getComputedStyle(m).backgroundColor);
        assert.equal(await color(), "rgb(185, 218, 255)");
        await page.click("#theme");
        assert.equal(await color(), "rgb(49, 92, 137)");
        await page.setViewportSize({ width: 1060, height: 760 });
        await page.evaluate(
          () => (document.querySelector("#ed").scrollTop = 160),
        );
        await page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              ),
            ),
        );
        assert.ok(
          await page.evaluate(() => {
            const e = document.querySelector("#ed"),
              l = document.querySelector("#selectionLayer");
            return (
              e.scrollTop > 0 &&
              e.scrollTop === l.scrollTop &&
              e.scrollHeight === l.scrollHeight &&
              e.clientWidth === l.clientWidth
            );
          }),
        );
        await page.click("#choosePrompt");
        await page.click('#promptChoices button:text("Spelling")');
        assert.equal(await marks.count(), 2);
        await page.click("#executePrompt");
        await page.locator(".correction").first().waitFor();
        await page.click("#allNew");
        assert.equal(
          await page.inputValue("#ed"),
          sample
            .replace("teh first", "the first")
            .replace("teh last", "the last"),
        );
        assert.equal(await marks.count(), 0);
      } finally {
        await page.close();
      }
    },
  );
  assert.deepEqual(errors, []);
});
