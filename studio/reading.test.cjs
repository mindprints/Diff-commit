const test = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const url = require("node:url").pathToFileURL(
  require("node:path").join(__dirname, "Studio-Trial.html"),
).href;

test("Hear the writing", async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    channel: process.env.CHROME_PATH ? undefined : "chrome",
    args: ["--no-sandbox", "--mute-audio"],
  });
  t.after(() => browser.close());
  const p = await browser.newPage({ viewport: { width: 980, height: 700 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(5000);
  await p.addInitScript(() => {
    window.requests = [];
    window.clips = [];
    window.aborts = 0;
    window.studioAI = {
      async call(op, data) {
        if (op === "status") return { connected: true };
        if (op !== "speech") throw Error("Unexpected request " + op);
        requests.push(data);
        if (window.delay) await new Promise((resolve) => (window.release = resolve));
        if (window.rejectPart) throw Error("Speech model unavailable");
        return "AA==";
      },
      cancel() { window.aborts++; },
    };
    window.nativeAudio = window.Audio;
    window.Audio = class {
      constructor() { clips.push(this); this.plays = 0; }
      async play() { this.plays++; this.paused = false; }
      pause() { this.paused = true; }
    };
  });
  await p.goto(url);
  await p.getByText("Saved locally", { exact: true }).waitFor();
  await p.click("#connection");
  await p.fill("#textModel", "test/writer");
  await p.getByText("Save and connect", { exact: true }).click();
  const read = p.locator("#readAloud");
  const stop = p.locator("#stopReading");
  const status = () => p.textContent("#status");
  const sent = () => p.evaluate(() => requests.map((r) => r.input));
  const finish = () => p.evaluate(() => clips.at(-1).onended());
  const snapshot = () => p.evaluate(() => ({
    value: ed.value, selection: ranges(), stack, threads, versions, edits,
    start: ed.selectionStart, end: ed.selectionEnd,
  }));
  await t.test("no browser voice fallback when the speech connection is unavailable", async () => {
    await p.fill("#ed", "Voice preferences must be respected.");
    await p.evaluate(() => { active = false; });
    await read.click();
    assert.match(await status(), /Connect AI/);
    assert.deepEqual(await sent(), []);
    assert.ok(await stop.isHidden());
    await p.evaluate(() => { active = true; });
  });
  await t.test("Write reads only the selected passages in manuscript order", async () => {
    await p.getByRole("button", { name: "Write", exact: true }).click();
    assert.ok(await read.isVisible());
    assert.ok(await p.isHidden("#chat"));
    const first = "# **First** [line](https://example.org/a).";
    const last = "> - _Last_ line.";
    await p.fill("#ed", first + "\nDo not send this.\n" + last);
    await p.locator("#ed").evaluate((el, [a, b]) => {
      el.setSelectionRange(el.value.length - b, el.value.length);
      el.dispatchEvent(new MouseEvent("mousedown", { ctrlKey: true }));
      el.setSelectionRange(0, a);
    }, [first.length, last.length]);
    await p.getByText("2 selections", { exact: true }).first().waitFor();
    assert.deepEqual(await sent(), []);
    const before = await snapshot();
    await read.click();
    assert.deepEqual(await sent(), ["First line.\n\nLast line."]);
    assert.match(await status(), /2 selections/);
    await read.click();
    assert.equal(await read.textContent(), "Resume");
    assert.ok(await p.evaluate(() => clips.at(-1).paused));
    await read.click();
    assert.equal(await p.evaluate(() => clips.at(-1).plays), 2);
    await stop.click();
    assert.deepEqual(await snapshot(), before);
    assert.equal(await read.textContent(), "Read aloud");
  });

  await t.test("blank or markup-only selection never widens to the manuscript", async () => {
    await p.fill("#ed", "***\nPrivate text");
    await p.locator("#ed").evaluate((el) => el.setSelectionRange(0, 3));
    await read.click();
    assert.match(await status(), /No readable text/);
    assert.equal((await sent()).length, 1);
  });

  await t.test("whole draft beyond 4,000 reaches the final sentence without overlap", async () => {
    const prose = "A sentence with a natural ending. ".repeat(310) + "This is the final sentence.";
    await p.fill("#ed", prose);
    await p.click("#theme");
    await p.locator("#scope").filter({ hasText: "Entire draft" }).waitFor();
    const before = await snapshot();
    await p.evaluate(() => { requests.length = 0; });
    await read.click();
    assert.equal((await sent()).length, 1);
    await p.evaluate(() => { config.voice = "another"; });
    for (let i = 0; i < 10 && await stop.isVisible(); i++) await finish();
    const parts = await sent();
    assert.ok(parts.length > 2);
    assert.ok(parts.every((part) => part.endsWith(".") && Buffer.byteLength(part) <= 4000));
    assert.equal(parts.join(" "), prose);
    assert.match(await status(), /Reading complete/);
    assert.ok(await p.evaluate(() => requests.every((r) =>
      r.voice === "george" && r.model === "elevenlabs/eleven-flash-v2.5" && r.response_format === "mp3")));
    assert.deepEqual(await snapshot(), before);
    await p.evaluate(() => { config.voice = "george"; });
  });

  await t.test("paragraphs, inline Markdown, and unbroken Unicode text", async () => {
    const [plain, paragraphs, long] = await p.evaluate(() => [
      spokenText("## Notes\n1. **Bold** and _soft_\n- [x] ![Diagram](images/a.png)\n\n---\n\n`item_id`"),
      speechChunks("a".repeat(900) + "\n\n" + "b".repeat(700), "test/short"),
      speechChunks("🍏å字".repeat(1300), "test/short"),
    ]);
    assert.equal(plain, "Notes\nBold and soft\nDiagram\n\nitem_id");
    assert.deepEqual(paragraphs, ["a".repeat(900), "b".repeat(700)]);
    assert.equal(long.join(""), "🍏å字".repeat(1300));
    assert.ok(long.every((part) => part.isWellFormed() && Buffer.byteLength(part) <= 1500));
  });

  await t.test("pause during synthesis, stop during playback and ignore late events", async () => {
    await p.evaluate(() => { window.delay = true; });
    await read.click();
    await read.click();
    await p.evaluate(() => release());
    assert.equal(await p.evaluate(() => clips.at(-1).plays), 0);
    await read.click();
    const count = (await sent()).length;
    await stop.click();
    await finish();
    assert.equal((await sent()).length, count);
    await read.click();
    const clipsBefore = await p.evaluate(() => clips.length);
    await p.fill("#ed", "Changed during synthesis.");
    await p.evaluate(() => { window.delay = false; release(); });
    assert.equal(await p.evaluate(() => clips.length), clipsBefore);
    assert.equal(await p.evaluate(() => aborts), 1);
    assert.ok(await stop.isHidden());
  });

  await t.test("reply, manuscript, editing and draft changes stay separate", async () => {
    await p.getByRole("button", { name: "Studio", exact: true }).click();
    await p.evaluate(() => appendTo(threads[current], "Question", "A distinct reply.", "test/writer"));
    const reply = p.getByRole("button", { name: "Listen to reply" });
    await reply.click();
    assert.equal((await sent()).at(-1), "A distinct reply.");
    assert.equal(await read.textContent(), "Read aloud");
    await read.click();
    assert.ok(await reply.isVisible());
    assert.ok(await p.evaluate(() => clips.at(-2).paused));
    assert.equal((await sent()).at(-1), "Changed during synthesis.");
    await p.fill("#ed", "A fresh edit.");
    assert.ok(await p.evaluate(() => clips.at(-1).paused));
    await read.click();
    await p.click("#undo");
    assert.ok(await stop.isHidden());
    await read.click();
    await p.click("#newDraft");
    await p.fill("dialog form input", "Another draft");
    await p.click("dialog form button");
    assert.ok(await p.evaluate(() => clips.at(-1).paused));
    assert.equal(await p.inputValue("#ed"), "");
  });

  await t.test("a stopped request cannot interrupt a later reading", async () => {
    await p.fill("#ed", "First request.");
    await p.evaluate(() => { window.delay = true; });
    await read.click();
    await stop.click();
    await p.evaluate(() => { window.delay = false; });
    await p.fill("#ed", "Second request.");
    await read.click();
    const count = await p.evaluate(() => clips.length);
    await p.evaluate(() => release());
    assert.equal(await p.evaluate(() => clips.length), count);
    assert.equal(await read.textContent(), "Pause");
    await p.keyboard.press("Escape");
    assert.ok(await stop.isHidden());
  });

  await t.test("a failed part stops the queue with no fallback voice", async () => {
    await p.fill("#ed", "Long enough for several parts. ".repeat(340));
    await read.click();
    const before = (await sent()).length;
    await p.evaluate(() => { window.rejectPart = true; });
    await finish();
    await p.locator("#status").filter({ hasText: "Speech model unavailable" }).waitFor();
    assert.match(await status(), /part 2.*george/);
    assert.equal(await p.getAttribute("footer", "data-stage"), "error");
    assert.equal((await sent()).length, before + 1);
    assert.ok(await stop.isHidden());
    await p.evaluate(() => { window.rejectPart = false; });
    await read.click();
    await p.evaluate(() => clips.at(-1).onerror());
    assert.match(await status(), /Could not decode/);
    assert.ok(await stop.isHidden());
  });
  await t.test("native MP3 playback in Write and offline output test", async () => {
    await p.evaluate(() => {
      window.Audio = window.nativeAudio;
      window.studioAI.call = async (op) => {
        if (op !== "speech") throw Error("Unexpected request");
        requests.push({input: "sound check"});
        return speakerTone;
      };
    });
    await p.getByRole("button", { name: "Write", exact: true }).click();
    await p.fill("#ed", "Check audio.");
    await read.click();
    await p.locator("#status").filter({hasText: "Reading complete."}).waitFor();
    assert.ok(await stop.isHidden());
    const count = (await sent()).length;
    await p.click("#connection");
    await p.getByRole("button", {name: "Test speakers"}).click();
    await p.getByText(/No tone/).waitFor();
    assert.equal((await sent()).length, count);
  });
  assert.deepEqual(errors, []);
});

