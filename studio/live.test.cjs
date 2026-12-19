const test = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const { createRouter } = require("./router.cjs");
const fs = require("node:fs"),
  path = require("node:path");
const url = require("node:url").pathToFileURL(
  path.join(__dirname, "Studio-Trial.html"),
).href;
test("session key, fixed destinations, forget and provider errors", async (t) => {
  const dir = fs.mkdtempSync(
    path.join(require("node:os").tmpdir(), "studio-test-"),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const requests = [];
  const router = createRouter(dir, {}, async (url, options) => {
    requests.push([url, options]);
    return new Response(JSON.stringify({ data: { label: "test" } }), {
      status: url.endsWith("/key") ? 200 : 401,
    });
  });
  await router.call("connect", { key: "test-secret" });
  assert.equal(fs.readdirSync(dir).length, 0);
  await assert.rejects(router.call("chat", {}), /401/);
  assert.equal(requests[1][0], "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(requests[1][1].headers.Authorization, "Bearer test-secret");
  await router.call("forget");
  await assert.rejects(router.call("chat"), /Enter/);
  await assert.rejects(router.call("invalid"), /Unsupported/);
});
test("article workflow with simulated provider boundary", async (t) => {
  const b = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    channel: process.env.CHROME_PATH ? undefined : "chrome",
    args: ["--no-sandbox"],
  });
  t.after(() => b.close());
  const p = await b.newPage({ viewport: { width: 1366, height: 900 } }),
    errors = [];
  p.setDefaultTimeout(4000);
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("dialog", (d) => d.accept());
  await p.addInitScript(() => {
    window.calls = [];
    window.replies = [];
    window.studioAI = {
      call: async (op, data) => {
        if (op === "models")
          return [{ id: "test/editor", out: ["text"], input: ["text"] }];
        if (op === "status") return { connected: true };
        if (op === "connect") return true;
        calls.push(data);
        if (window.pause) await new Promise((r) => (window.finish = r));
        const r = replies.shift();
        return {
          model: "test/editor",
          choices: [
            {
              finish_reason: r.stop || "stop",
              message: {
                content: r.text,
                annotations: r.refs,
                images: r.images,
              },
            },
          ],
        };
      },
      cancel: () => {},
    };
  });
  await p.goto(url);
  await p.getByText("Saved locally", { exact: true }).waitFor();
  const notes = "The station opened in 1900.\nThe station opened in 1910.";
  await p.fill("#ed", notes);
  await p.click("#connection");
  await p.fill("#apiKey", "fake-demo");
  await p.fill("#textModel", "test/editor");
  await p.fill("#imageModel", "test/painter");
  await p.getByText("Save and connect", { exact: true }).click();
  await p.click("#context");
  await p.fill("#authorNote", "For rail enthusiasts");
  await p.getByText("Save note", { exact: true }).click();
  const respond = async (name, r) => {
    await p.evaluate((r) => window.replies.push(r), r);
    await p.locator("#starter").getByText(name).click();
    await p.locator("#cancelAI").waitFor({ state: "hidden" });
  };
  await t.test(
    "note expansion, source labels and missing-citation warning",
    async () => {
      await respond("Expand notes", { text: "Verify the opening year." });
      assert.match(await p.textContent("#log"), /opening year/);
      await respond("Check claims", { text: "Conflicting years." });
      assert.match(await p.textContent("#log"), /unverified/);
      await respond("Check claims", {
        text: "Check the archive.",
        refs: [{ url_citation: { url: "https://example.org/archive" } }],
      });
      assert.match(await p.textContent("#log"), /example.org/);
      assert.equal(
        await p.evaluate(() => calls.at(-1).tools[0].type),
        "openrouter:web_search",
      );
      assert.equal(await p.inputValue("#ed"), notes);
    },
  );
  await t.test(
    "skeleton uses only opted-in feedback and requires author decision",
    async () => {
      await p.check("#includeFeedback");
      await respond("Skeleton draft", {
        text: "# The station\n\n## Opening [verify]",
      });
      assert.equal(await p.inputValue("#ed"), notes);
      assert.match(
        await p.evaluate(() => calls.at(-1).messages[1].content),
        /Check the archive/,
      );
      assert.match(
        await p.evaluate(() => calls.at(-1).messages[0].content),
        /rail enthusiasts/,
      );
      assert.doesNotMatch(
        await p.evaluate(() => JSON.stringify(snapshot())),
        /fake-demo/,
      );
      await p.click("#allNew");
      assert.match(await p.inputValue("#ed"), /^# The station/);
      await p.click("#undo");
      assert.equal(await p.inputValue("#ed"), notes);
    },
  );
  await t.test(
    "late and truncated replies cannot overwrite typing",
    async () => {
      await respond("Skeleton draft", { text: "Partial", stop: "length" });
      assert.match(await p.textContent("#status"), /Incomplete/);
      await p.evaluate(() => {
        window.pause = true;
        replies.push({ text: "Late" });
      });
      await p.locator("#starter").getByText("Skeleton draft").click();
      await p.fill("#ed", "My new notes");
      await p.evaluate(() => {
        window.pause = false;
        window.finish();
      });
      await p.locator("#cancelAI").waitFor({ state: "hidden" });
      assert.match(await p.textContent("#status"), /changed while waiting/);
      assert.equal(await p.inputValue("#ed"), "My new notes");
    },
  );
  await t.test(
    "live word diffs reproduce provider text with insertions and deletions",
    async () => {
      await p.uncheck("#includeFeedback");
      await p.fill("#instruction", "Rewrite");
      await p.evaluate(() => replies.push({ text: "Here are my notes." }));
      await p.click("#run");
      await p.click("#allNew");
      assert.equal(await p.inputValue("#ed"), "Here are my notes.");
      await p.click("#allOld");
      assert.equal(await p.inputValue("#ed"), "My new notes");
    },
  );
  await t.test("image insertion, preview and zipped output", async () => {
    await p.locator("#tabs").getByText("Images").click();
    await p.fill("#artPrompt", "A clock");
    await p.evaluate(() =>
      replies.push({
        images: [
          {
            image_url: {
              url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            },
          },
        ],
      }),
    );
    await p.click("#generate");
    await p.click("#insertArt");
    await p.locator("#paper img").waitFor({ state: "attached" });
    const file = p.waitForEvent("download");
    await p.click("#bundle");
    const zip = await require("jszip").loadAsync(
      fs.readFileSync(await (await file).path()),
    );
    assert.match(await zip.file("content.md").async("string"), /images\//);
    assert.equal(zip.file(/\.png$/).length, 1);
  });
  await t.test("Article actions across layouts and quick prompts", async () => {
    await p.setViewportSize({ width: 980, height: 700 });
    for (const name of ["Write", "Research", "Proofread", "Edit", "Studio"]) {
      await p.getByRole("button", { name, exact: true }).click();
      assert.equal(
        await p.locator("#starter button:visible:enabled").count(),
        3,
      );
      assert.ok(
        await p.evaluate(() => document.body.scrollWidth <= innerWidth),
      );
    }
    await p.click("#choosePrompt");
    await p.locator("#promptChoices").getByText("UK English").click();
    assert.equal(await p.textContent("#executePrompt"), "UK English");
  });
  await t.test(
    "New draft archives text and stays blank after reload",
    async () => {
      let last = await p.inputValue("#ed");
      await p.click("#newDraft");
      await p.fill("form input", "A new article");
      await p.click("form button");
      assert.equal(await p.inputValue("#ed"), "");
      assert.ok(
        await p.evaluate((last) => versions.some((v) => v.text === last), last),
      );
      await p.locator("#state").filter({ hasText: "Saved locally" }).waitFor();
      await p.reload();
      await p.locator("#connection").filter({ hasText: "AI ·" }).waitFor();
      assert.equal(await p.inputValue("#ed"), "");
      assert.equal(await p.textContent("#draftTitle"), "A new article");
      assert.equal(await p.inputValue("#instruction"), "");
      assert.equal(await p.textContent("#which"), "0 / 0");
    },
  );
  await t.test("Clearing text removes a pending insertion", async () => {
    await p.fill("#ed", "Notes");
    await p.fill("#instruction", "add an ending");
    await p.evaluate(() => replies.push({ text: "Notes plus an ending" }));
    await p.click("#run");
    await p.locator("#cancelAI").waitFor({ state: "hidden" });
    assert.equal(await p.inputValue("#ed"), "Notes");
    assert.equal(await p.textContent("#which"), "1 / 1");
    await p.focus("#ed");
    await p.keyboard.press("Control+a");
    await p.keyboard.press("Backspace");
    assert.equal(await p.inputValue("#ed"), "");
    assert.equal(await p.textContent("#which"), "0 / 0");
    assert.ok(await p.isDisabled("#allNew"));
    await p.fill("#ed", "New notes");
    await p.selectOption("#mode", "1");
    assert.equal(await p.inputValue("#ed"), "New notes");
  });
  assert.deepEqual(errors, []);
});
