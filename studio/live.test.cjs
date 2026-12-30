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
test("voice catalogues use dedicated routes and reject incompatible formats", async (t) => {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "studio-audio-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const model = (id, type, format, voices = []) => ({
    id,
    output_modalities: [{
      type,
      supported_parameters: {
        response_format: { values: [format] },
        voice: { values: voices },
      },
    }],
  });
  const router = createRouter(dir, {}, async (url, opts) => {
    if (url.endsWith("/key")) return Response.json({ data: {} });
    assert.equal(opts.headers.Authorization, "Bearer fake-test");
    if (url.endsWith("/audio/speech/models")) return Response.json({ data: [
      model("read", "speech", "mp3", ["one", "two"]),
      model("pcm", "speech", "pcm", ["other"]),
      model("clone", "speech", "mp3"),
    ] });
    if (url.endsWith("/audio/transcriptions/models")) return Response.json({ data: [
      model("hear", "transcription", "json"),
    ] });
    assert.ok(url.endsWith("/audio/speech"));
    return Response.json({ error: { message: "Model retired does not exist. PRIVATE" } }, { status: 400 });
  });
  await router.call("connect", { key: "fake-test" });
  assert.deepEqual(await router.call("audioModels"), {
    speech: [{ id: "read", voices: ["one", "two"] }],
    transcription: [{ id: "hear", voices: [] }],
  });
  await assert.rejects(router.call("speech", { model: "retired" }), (e) => {
    assert.match(e.message, /Listen.*retired.*Model unavailable/);
    assert.doesNotMatch(e.message, /PRIVATE/);
    return true;
  });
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
  await p.exposeFunction("localProof",require("./proof.cjs").run);
  await p.addInitScript(() => {
    window.calls = [];
    window.replies = [];
    window.studioAI = {
      proof:data=>window.localProof(data),
      call: async (op, data) => {
        if (op === "models")
          return [{ id: "test/editor", out: ["text"], input: ["text"] }];
        if (op === "status") return { connected: true };
        if (op === "connect") return true;
        if (op === "audioModels") return {
          speech: [
            { id: "elevenlabs/eleven-flash-v2.5", voices: ["george", "alice"] },
            { id: "alternate", voices: ["first", "second"] },
          ],
          transcription: [{ id: "openai/whisper-large-v3" }, { id: "hear" }],
        };
        if (op === "speech") {
          window.readRequest = data;
          return "AA==";
        }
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
    await p.evaluate(kind=>requestWork(kind==="web"?"chat":kind,"Review these notes",false,kind==="web"),name);
    await p.locator("#cancelAI").waitFor({ state: "hidden" });
  };
  await t.test(
    "custom reports, source labels and missing-citation warning",
    async () => {
      await respond("report", { text: "Verify the opening year." });
      assert.match(await p.textContent("#log"), /opening year/);
      await respond("web", { text: "Conflicting years." });
      assert.match(await p.textContent("#log"), /unverified/);
      await respond("web", {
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
    "custom draft uses only opted-in feedback and requires author decision",
    async () => {
      await p.check("#includeFeedback");
      await respond("draft", {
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
      await respond("draft", { text: "Partial", stop: "length" });
      assert.match(await p.textContent("#status"), /Incomplete/);
      await p.evaluate(() => {
        window.pause = true;
        replies.push({ text: "Late" });
      });
      await p.evaluate(()=>{void requestWork("draft","Prepare a draft")});
      await p.locator('footer[data-stage="busy"] #activity').filter({hasText:"Preparing draft"}).waitFor();
      await p.locator("#elapsed").filter({hasText:/[0-9]+s/}).waitFor();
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
  await t.test("Images reuses instructions without overwriting separate edits or sending a request", async () => {
    const count = await p.evaluate(() => calls.length);
    const images = p.locator("#tabs").getByText("Images");
    const diff = p.locator("#tabs").getByText("Diff");
    await p.fill("#instruction", "Draw the timeline.");
    await images.click();
    assert.equal(await p.inputValue("#artPrompt"), "Draw the timeline.");
    await p.fill("#artPrompt", "Keep my own image brief.");
    await diff.click();
    await p.fill("#instruction", "Draw a map.");
    await images.click();
    assert.equal(await p.inputValue("#artPrompt"), "Keep my own image brief.");
    await p.click("#usePrompt");
    assert.equal(await p.inputValue("#artPrompt"), "Draw a map.");
    assert.equal(await p.evaluate(() => calls.length), count);
    await diff.click();
  });
  await t.test("Run prompt sends one image request using the selection and opens Images", async () => {
    const instruction = "Make an infographic of this passage.";
    const before = await p.inputValue("#ed");
    const count = await p.evaluate(() => calls.length);
    await p.fill("#instruction", instruction);
    await p.selectOption("#destination", "image");
    await p.click("#pins");
    assert.equal(await p.inputValue("#body select"), "image");
    await p.click("#closeDlg");
    await p.evaluate(() => {
      ed.setSelectionRange(0, 2);
      replies.push({ images: [{image_url: {url:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="}}] });
    });
    await p.click("#run");
    await p.locator("#art").waitFor({state:"visible"});
    assert.equal(await p.inputValue("#ed"), before);
    assert.equal(await p.inputValue("#artPrompt"), instruction);
    const request = await p.evaluate(() => calls.at(-1));
    assert.equal(request.model, "test/painter");
    assert.equal(request.messages.at(-1).content, instruction+"\n\nManuscript material:\n"+before.slice(0,2));
    await p.locator("#tabs").getByText("Diff").click();
    await p.locator("#tabs").getByText("Images").click();
    assert.equal(await p.evaluate(() => calls.length), count + 1);
    await p.click("#clearSel");
    await p.selectOption("#destination", "edit");
  });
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
  await t.test("Article actions removed across layouts and quick prompts", async () => {
    await p.setViewportSize({ width: 980, height: 700 });
    for (const name of ["Write", "Research", "Proofread", "Edit", "Studio"]) {
      await p.getByRole("button", { name, exact: true }).click();
      assert.equal(
        await p.locator("#starter, #liveHint").count(),
        0,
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
    await p.click("#connection");
    await p.selectOption("#mode", "1");
    await p.click("#closeDlg");
    assert.equal(await p.inputValue("#ed"), "New notes");
  });
  await t.test("AI-first preference only affects future proposals",async()=>{
    await p.evaluate(()=>propose([{start:0,v:["New","Some"],choice:null}],"Preference test"));
    assert.equal(await p.inputValue("#ed"),"Some notes");
    await p.click("#connection");
    await p.selectOption("#mode","0");
    await p.click("#closeDlg");
    assert.equal(await p.inputValue("#ed"),"Some notes");
    await p.click("#undo");
    assert.equal(await p.inputValue("#ed"),"New notes");
  });
  await t.test("Compare manual edits live and browse commits without changing the manuscript", async () => {
    await p.getByRole("button",{name:"Edit",exact:true}).click();
    await p.locator("#tabs").getByText("Diff").click();
    await p.fill("#ed","The station opened in May.");
    const historyCount = await p.textContent("#hist");
    await p.click("#setBase");
    assert.equal(await p.textContent("#hist"),historyCount);
    await p.fill("#ed","The station opened in June.");
    await p.locator("#workingDiff ins").filter({hasText:"June"}).waitFor();
    assert.equal(await p.textContent("#workingDiff del"),"May");
    await p.click("#liveDiff");
    assert.equal(await p.textContent("#workingDiff"),"The station opened in May.");
    await p.click("#liveDiff");
    await p.locator("#state").filter({hasText:"Saved locally"}).waitFor();
    await p.reload();
    await p.locator("#workingDiff ins").filter({hasText:"June"}).waitFor();
    const commit = async name => {
      await p.click("#save");
      await p.fill("form input", name);
      await p.click("form button");
      assert.equal(await p.locator("#workingDiff ins, #workingDiff del").count(),0);
    };
    await commit("June version");
    await p.fill("#ed","The station opened in July.");
    await commit("July version");
    await p.fill("#ed","The station opened in August.");
    await p.evaluate(()=>ed.setSelectionRange(4,11));
    const prior = await p.evaluate(()=>JSON.stringify([text,ranges(),versions,stack]));
    await p.click("#older");
    assert.equal(await p.textContent("#workingDiff del"),"June");
    assert.equal(await p.textContent("#workingDiff ins"),"August");
    await p.click("#newer");
    assert.equal(await p.textContent("#workingDiff del"),"July");
    assert.equal(await p.evaluate(()=>JSON.stringify([text,ranges(),versions,stack])),prior);
    await p.evaluate(()=>propose([{start:4,v:["station","library"],choice:null}],"Editorial test"));
    assert.equal(await p.locator(".choice s, .choice del").count(),0);
    assert.ok(await p.isVisible(".alt"));
    await p.selectOption("#reviewKind","own");
    await p.click("#older");
    await p.selectOption("#reviewKind","ai");
    assert.match(await p.textContent(".alt"),/library/);
    assert.equal(await p.inputValue("#ed"),"The station opened in August.");
    await p.click("#save");
    await p.fill("form input","August version");
    await p.click("form button");
    await p.fill("#ed","New notes");
  });
  await t.test("Review follows changes without replacing the writer's selection", async () => {
    await p.getByRole("button", {name:"Edit",exact:true}).click();
    const prefix = "A paragraph of filler.\n\n".repeat(90);
    await p.fill("#ed", prefix+"Red apple.\nGreen pear.\n\nBlue sky.");
    await p.evaluate(() => {
      ed.setSelectionRange(0, 4);
      propose(["Red","Green","Blue"].map(word => ({
        v: [word, word.toUpperCase()], choice:null, start:text.indexOf(word)
      })), "Review test");
    });
    const mark = p.locator("#reviewLayer span");
    assert.equal(await mark.textContent(), "Red");
    assert.deepEqual(await p.evaluate(()=>ranges()), [[0,4]]);
    assert.ok(await p.evaluate(() => {
      const area = ed.getBoundingClientRect(), item = reviewLayer.firstElementChild.getBoundingClientRect();
      return item.top >= area.top && item.bottom <= area.bottom;
    }));
    await p.selectOption("#level", {label:"Sentence"});
    assert.equal(await mark.textContent(),"Red apple.");
    await p.selectOption("#level", {label:"Block"});
    assert.equal(await mark.textContent(),"Red apple.\nGreen pear.");
    await p.locator(".alt").click();
    assert.equal(await p.textContent("#which"), "2 / 2");
    assert.equal(await mark.textContent(),"Blue sky.");
    assert.match(await p.inputValue("#ed"),/RED apple\.\nGREEN pear/);
    await p.keyboard.press("ArrowLeft");
    assert.equal(await p.textContent("#which"),"1 / 2");
    await p.locator(".orig").click();
    assert.equal(await p.textContent("#which"),"2 / 2");
    await p.locator("#tabs").getByText("Preview").click();
    assert.equal(await mark.count(),0);
    await p.locator("#tabs").getByText("Diff").click();
    await p.selectOption("#level",{label:"Word"});
    await p.evaluate(()=>propose([{start:0,v:["","Start "],choice:null}],"Insertion"));
    assert.equal(await p.textContent(".orig [data-empty]"),"∅ ");
    assert.equal(await mark.count(),1);
    await p.click("#fmt");
    assert.ok(await p.isHidden("#bar"));
    await p.click("#fmt");
    await p.click("#help");
    assert.match(await p.textContent("#body"),/Proofread opens Editor/);
    await p.click("#closeDlg");
  });
  await t.test("Custom feedback leaves text intact and pinning copies the instruction and destination",async()=>{
    const draft = await p.inputValue("#ed");
    await p.selectOption("#destination","report");
    await p.fill("#instruction","Where does this argument lose you?");
    await p.evaluate(()=>replies.push({text:"The last line needs a transition."}));
    await p.click("#run");
    await p.getByText("The last line needs a transition.", {exact:false}).first().waitFor();
    assert.equal(await p.inputValue("#ed"),draft);
    await p.click("#pins");
    assert.equal(await p.inputValue("#pinTask"),"Where does this argument lose you?");
    assert.equal(await p.inputValue("#body select"),"report");
    await p.click("#closeDlg");
    await p.selectOption("#destination","edit");
  });
  await t.test("Saving does not move controls and a finished review stays clear", async () => {
    const positions = await p.evaluate(() => {
      const row = () => [...document.querySelectorAll("header button")].map(b => {
        const {x,y} = b.getBoundingClientRect();
        return [x,y];
      });
      indicator("Saving…");
      const during = row();
      indicator("Saved locally");
      return [during,row()];
    });
    assert.deepEqual(...positions);
    await p.getByRole("button",{name:"Edit",exact:true}).click();
    await p.fill("#ed","An article.");
    await p.evaluate(()=>propose([{start:0,v:["An","The"],choice:null}],"Test"));
    await p.locator(".alt").click();
    assert.equal(await p.locator("#reviewLayer span").count(),0);
    for(const name of ["Write","Edit"]) await p.getByRole("button",{name,exact:true}).click();
    assert.equal(await p.locator("#reviewLayer span").count(),0);
    await p.click("#undo");
    assert.equal(await p.textContent("#reviewLayer span"),"An");
    await p.click("#allOld");
    assert.equal(await p.locator("#reviewLayer span").count(),0);
  });
  const button = name => p.getByRole("button",{name,exact:true});
  const waitSave = () => p.locator("#state").filter({hasText:"Saved locally"}).waitFor();
  await t.test("Pasted research is private until selected and goes only with the next text request", async () => {
    const send = async () => {
      await p.evaluate(()=>replies.push({text:"Source reviewed."}));
      await p.click("#run");
      await p.locator("#cancelAI").waitFor({state:"hidden"});
      return p.evaluate(()=>calls.at(-1).messages.at(-1).content);
    };
    await p.click("#sources");
    await button("＋ Add source").click();
    await p.fill("#sourceName","Station history");
    await p.fill("#sourceRef","Town archive");
    await p.fill("#sourceBody","The footbridge closed in 1927.");
    await button("Save source").click();
    await button("Done").click();
    await p.selectOption("#destination","report");
    await p.fill("#instruction","Check this.");
    assert.doesNotMatch(await send(), /footbridge/);
    await p.click("#sources");
    await p.getByLabel("Station history").check();
    await button("Done").click();
    assert.match(await p.textContent("#attached"),/Station history/);
    assert.match(await send(), /Town archive.*footbridge/);
    assert.ok(await p.isHidden("#attached"));
    assert.doesNotMatch(await send(), /footbridge/);
    assert.equal(await p.inputValue("#ed"), "An article.");
    const download = p.waitForEvent("download");
    await p.click("#bundle");
    const zip = await require("jszip").loadAsync(fs.readFileSync(await (await download).path()));
    assert.equal(await zip.file("content.md").async("string"),"An article.");
    await p.locator(".keepSource").last().click();
    assert.equal(await p.inputValue("#sourceBody"),"Source reviewed.");
    await p.click("#closeDlg");
  });
  await t.test("Project round trip keeps manuscripts, threads and sources separate across reloads",async()=>{
    await p.click("#projects");
    await button("Rename").click();
    await p.fill("form input","Railway");
    await p.click("form button");
    await p.click("#projects");
    await button("＋ New project").click();
    await p.fill("form input","Science");
    await p.click("form button");
    await p.locator("#projectName").filter({hasText:"Science"}).waitFor();
    assert.equal(await p.inputValue("#ed"),"");
    assert.equal(await p.textContent("#sources"),"Sources · 0");
    assert.equal(await p.textContent("#log"),"");
    assert.equal(await p.textContent("#hist"),"↶ 0");
    await p.fill("#ed","Science notes");
    await waitSave();
    await p.reload();
    await waitSave();
    await p.click("#projects");
    await button("Railway").click();
    await p.locator("#projectName").filter({hasText:"Railway"}).waitFor();
    assert.equal(await p.inputValue("#ed"),"An article.");
    assert.match(await p.textContent("#log"),/Source reviewed/);
    assert.equal(await p.textContent("#sources"),"Sources · 1");
    await p.click("#sources");
    assert.ok(!await p.getByLabel("Station history").isChecked());
    await button("Done").click();
    await p.click("#projects");
    await button("Science").click();
    await p.locator("#projectName").filter({hasText:"Science"}).waitFor();
    assert.equal(await p.inputValue("#ed"),"Science notes");
  });
  await t.test("Link a phrase, preview, export and reload without exposing the URL in the prose",async()=>{
    await p.getByRole("button",{name:"Studio",exact:true}).click();
    await p.fill("#ed","Read Norbert Wiener today.");
    await p.evaluate(()=>{ed.focus(); ed.setSelectionRange(5,19)});
    await p.keyboard.press("Control+k");
    assert.equal(await p.inputValue("#linkLabel"),"Norbert Wiener");
    await p.fill("#linkUrl","javascript:alert(1)");
    await button("Insert link").click();
    assert.ok(await p.isVisible("#linkUrl"));
    await p.fill("#linkUrl","https://example.org/a_(b)?year=1948");
    await button("Insert link").click();
    const linked = "Read [Norbert Wiener][s1] today.";
    assert.equal(await p.inputValue("#ed"),linked);
    assert.equal(await p.evaluate(()=>spokenText(text)),"Read Norbert Wiener today.");
    await p.locator("#tabs").getByText("Preview").click();
    await waitSave();
    await p.reload();
    await p.locator("#paper a").waitFor();
    assert.equal(await p.textContent("#paper a"),"Norbert Wiener");
    await p.evaluate(()=>{studioAI.openLink=async url=>window.openedURL=url});
    await p.click("#paper a");
    assert.equal(await p.evaluate(()=>window.openedURL),"https://example.org/a_(b)?year=1948");
    const file = p.waitForEvent("download");
    await p.click("#export");
    const md = fs.readFileSync(await (await file).path(),"utf8");
    assert.equal(md,linked+"\n\n[s1]: <https://example.org/a_(b)?year=1948>\n");
    assert.equal(await p.evaluate(s=>importLinks(s),md),linked);
    const bundle = p.waitForEvent("download");
    await p.click("#bundle");
    const zip = await require("jszip").loadAsync(fs.readFileSync(await (await bundle).path()));
    assert.equal(await zip.file("content.md").async("string"),md);
    await p.selectOption("#destination","edit");
    await p.fill("#instruction","Polish");
    await p.evaluate(()=>{ed.setSelectionRange(0,0); replies.push({text:"Read [Norbert Wiener][s2] today."})});
    await p.click("#run");
    await p.locator("#status").filter({hasText:"changed a link reference"}).waitFor();
    assert.equal(await p.inputValue("#ed"),linked);
    assert.doesNotMatch(await p.evaluate(()=>calls.at(-1).messages.at(-1).content),/example.org/);
  });
  await t.test("Link to a saved source, remove a link and preserve multiple selections",async()=>{
    await p.click("#sources");
    await button("＋ Add source").click();
    await p.fill("#sourceName","Primary source");
    await p.fill("#sourceRef","https://example.net/research");
    await p.fill("#sourceBody","Private source text.");
    await button("Save source").click();
    await button("Done").click();
    await p.evaluate(()=>ed.setSelectionRange(8,8));
    await p.click("#addLink");
    await p.selectOption("#linkSource",{label:"Primary source"});
    await button("Save link").click();
    assert.equal(await p.getAttribute("#paper a","href"),"https://example.net/research");
    assert.doesNotMatch(await p.evaluate(()=>markdownForExport()),/Private source|example.org/);
    await p.evaluate(()=>ed.setSelectionRange(8,8));
    await p.click("#addLink");
    await button("Remove link").click();
    assert.equal(await p.inputValue("#ed"),"Read Norbert Wiener today.");
    await p.evaluate(()=>{extras=[[0,4]];ed.setSelectionRange(5,12);counts()});
    await p.click("#addLink");
    assert.deepEqual(await p.evaluate(()=>ranges()),[[0,4],[5,12]]);
    assert.ok(await p.isHidden("#modal"));
  });
  await t.test("Local spelling and grammar in Review never call a connected model",async()=>{
    await p.fill("#ed","We is reading teh book and the the mispelled word.");
    await p.evaluate(()=>{ extras=[];ed.setSelectionRange(0,0); counts(); });
    const count = await p.evaluate(()=>calls.length);
    await p.click("#checkText");
    await p.locator(".correction").first().waitFor();
    assert.equal(await p.locator(".correction").count(),4);
    assert.ok(await p.isHidden("#level"));
    assert.equal(await p.inputValue("#ed"),"We is reading teh book and the the mispelled word.");
    await p.locator(".current").getByText("Keep",{exact:true}).click();
    assert.equal(await p.textContent(".current .foundWord"),"teh");
    await p.click("#allNew");
    assert.equal(await p.inputValue("#ed"),"We is reading the book and the misspelled word.");
    await p.click("#undo");
    assert.equal(await p.inputValue("#ed"),"We is reading teh book and the the mispelled word.");
    assert.equal(await p.evaluate(()=>calls.length),count);
    assert.doesNotMatch(await p.textContent("#promptChoices"),/Expand notes|Check claims|Skeleton draft/);
  });
  await t.test("One click chooses and moves to each remaining proposal",async()=>{
    await p.fill("#ed","first next last");
    await p.selectOption("#level",{label:"Word"},{force:true});
    await p.evaluate(()=>propose(["first","next","last"].map(word=>({start:text.indexOf(word),v:[word,word.toUpperCase()],choice:null})),"Test"));
    await p.locator(".orig").click();
    assert.equal(await p.textContent("#which"),"2 / 3");
    await p.locator(".alt").click();
    assert.equal(await p.textContent("#which"),"3 / 3");
    await p.locator(".alt").click();
    assert.equal(await p.inputValue("#ed"),"first NEXT LAST");
    assert.equal(await p.locator("#reviewLayer span").count(),0);
  });
  await t.test("retired speech default migrates and voice choices follow the model", async () => {
    await p.evaluate(() => {
      config.tts = "openai/gpt-4o-mini-tts-2025-12-15";
      config.voice = "alloy";
      persist();
    });
    await p.getByText("Saved locally", { exact: true }).waitFor();
    await p.reload();
    await p.locator("#connection").filter({ hasText: "AI ·" }).waitFor();
    await p.click("#connection");
    await p.click("dialog summary");
    await p.locator("#tts option[value=alternate]").waitFor({ state: "attached" });
    assert.equal(await p.inputValue("#tts"), "elevenlabs/eleven-flash-v2.5");
    assert.equal(await p.inputValue("#voice"), "george");
    await p.selectOption("#tts", "alternate");
    assert.deepEqual(await p.locator("#voice option").allTextContents(), ["first", "second"]);
    await p.selectOption("#voice", "second");
    await p.selectOption("#stt", "hear");
    await p.getByText("Save and connect", { exact: true }).click();
    await p.getByText("Saved locally", { exact: true }).waitFor();
    await p.reload();
    await p.locator("#connection").filter({ hasText: "AI ·" }).waitFor();
    assert.deepEqual(await p.evaluate(() => [config.tts, config.voice, config.stt, config.model]),
      ["alternate", "second", "hear", "test/editor"]);
  });
  await t.test("Send and speak releases the chat job before starting audio", async () => {
    await p.evaluate(async () => {
      window.Audio = class { async play() {} pause() {} };
      replies.push({ text: "Spoken reply" });
      await requestWork("chat", "Hello", true);
    });
    assert.deepEqual(await p.evaluate(() => window.readRequest), {
      model: "alternate", voice: "second", input: "Spoken reply", response_format: "mp3",
    });
  });
  assert.deepEqual(errors, []);
});
