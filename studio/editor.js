const $ = (id) => document.getElementById(id);
const data = [
  [
    ["Every Thursday I miss the train."],
    ["There is ", ["a good reason", "an explanation"], " for this."],
  ],
  [
    [
      "The ",
      ["bookseler", "bookseller"],
      " at ",
      ["the station", "our station"],
      " knows what I ",
      ["like", "enjoy reading"],
      ".",
    ],
  ],
  [
    ["I ", ["never ask", "rarely ask"], " for a recommendation."],
    ["He leaves a book beside the till."],
    [["I miss the train.", "By then the train has gone."]],
  ],
  [
    [
      "I have ",
      ["no idea", "little sense of"],
      " what the journey ",
      ["ought to", "should"],
      " cost.",
    ],
    [
      "I have ",
      ["a pretty good idea", "a fair idea"],
      " what the delay costs.",
    ],
  ],
  [["It is ", ["one book a week", "the price of a book each week"], "."]],
];
const changes = [],
  sentences = [],
  paragraphs = [];
data.forEach((p, i) => {
  let para = [];
  p.forEach((s) => {
    let row = s.map((t) => {
      if (typeof t === "string") return t;
      let item = { v: t, id: changes.length, p: i };
      changes.push(item);
      return item;
    });
    sentences.push(row);
    if (para.length) para.push(" ");
    para.push(...row);
  });
  paragraphs.push(para);
});
const ed = $("ed"),
  tell = (t) => {
    if (!job && !playback) activity();
    $("status").textContent = t;
  };
function add(p, tag, txt, c = "") {
  let e = document.createElement(tag);
  e.className = c;
  e.textContent = txt;
  p.append(e);
  return e;
}
function btn(p, t, f, c = "") {
  let b = add(p, "button", t, c);
  b.onclick = f;
  return b;
}
function dialog(title, t = "") {
  $("title").textContent = title;
  $("body").textContent = t;
  $("modal").showModal();
  return $("body");
}
$("closeDlg").onclick = () => $("modal").close();
$("help").onclick = () => {
  const p = dialog("Studio · Quick guide");
  for (const [heading, body] of [
    ["Choose a workspace", "Write shows the Editor. Edit adds Review and Prompt. Research pairs Editor with Conversation. Proofread opens Editor beside the rendered Markdown Preview. Studio shows all four panels. Drag dividers to resize and use the footer to restore hidden panels."],
    ["Write and select", "Use the triangle beside Editor to show or hide Markdown tools. Select text, then Ctrl-drag to add another passage. No selection means the whole draft. Blue marks your selections. Gold marks the current review item and does not change your prompt scope."],
    ["Links", "Select one word or phrase and press Ctrl+K or use Link in the Markdown toolbar. Paste a web address or choose a source with a URL. Click inside a linked phrase and press Ctrl+K to edit or remove it. Preview opens the address in your browser. Export and ZIP add Markdown reference definitions."],
    ["Check text", "In Review, Check text runs local spelling and basic grammar for the chosen language. Select passages first or check the whole manuscript. Review suggested replacements before accepting all. Kept wording stays unchanged. Grammar checks cover repeated function words and a few English agreement rules."],
    ["Run a prompt", "Choose a standard prompt with the arrow, then click its name to run. Spelling and Grammar run locally. Custom AI prompts and Polish still use your connected model."],
    ["Custom prompts", "With AI connected, choose Diff for wording changes, Conversation for feedback or Images to generate an illustration. Opening Images copies your instruction into an empty image field without running it. Use prompt replaces a separate image instruction. Include latest reply adds the current thread’s latest eligible AI reply while checked. Pinned prompts starts with your current instruction. Give it a name and save to reuse it."],
    ["Track your edits", "In Diff, Set baseline copies the current draft for comparison without a commit. Live updates as you type. Turn it off to read the earlier text alone. Step through named versions with the arrows or select a version by name. These controls never restore the earlier text. Commit saves what is in Editor as the next baseline. With AI suggestions open, switch to My edits to compare without losing them."],
    ["Review wording", "Select Word, Sentence, Paragraph (one line) or Block (up to a blank line). Click Original or AI to choose that wording and advance to the next undecided change. Use the arrows to revisit changes. ∅ means no text. AI settings includes the default for future reviews. The checkmark shows which wording is in the draft. Manual edits retire overlapping suggestions."],
    ["Voice and images", "Read aloud uses the selected passages or whole draft. Listen to reply reads Conversation. Test speakers in AI settings plays a local tone. Stop dictation to transcribe. Escape discards the recording. Images inserts a Markdown reference at the cursor."],
    ["Projects and sources", "Projects opens or creates a separate local workspace. New draft starts fresh within this project. In Sources, paste external research and save it, or use Save as source under a reply. Check sources to include the full texts in the next AI text request. The strip shows what will be sent. Click × to detach. Source documents stay outside the manuscript and exports."],
    ["Keep your work", "Studio autosaves locally. Commit names a version. The history count opens versions and checkpoints. New draft keeps previous text in this project’s history. Export saves Markdown and ZIP includes inserted images. This workspace has no Drive sync. Connected requests use your OpenRouter credits."]
  ]) {
    add(p, "h3", heading);
    add(p, "p", body);
  }
};
let speech = null,
  reader = window.speechSynthesis;
const panels = ["editor", "review", "promptPanel", "chat"].map($),
  layouts = {
    Write: "0",
    Edit: "012",
    Research: "03",
    Proofread: "01",
    Studio: "0123",
  };
let preset = "Studio",
  shown,
  max = -1,
  dims = {},
  drag = null;
try {
  dims = JSON.parse(localStorage.getItem("dcTrialSizes") || "{}");
} catch {}
function layout() {
  let v = panels.map((p, i) =>
      max < 0 ? shown.includes(String(i)) : i === max,
    ),
    D = dims[preset] || [0.5, 0.62, 0.56],
    l = v[0] || v[2],
    r = v[1] || v[3];
  if (playback && !v[playback.draft ? 0 : 3]) stopAudio("Playback stopped.");
  if (
    speech &&
    ((!v[2] && $("dict").classList.contains("live")) ||
      (!v[3] && $("talk").classList.contains("live")))
  )
    cancelVoice();
  $("left").hidden = !l;
  $("right").hidden = !r;
  $("vertical").hidden = !(l && r);
  $("left").style.flex = l && r ? "0 0 calc(" + 100 * D[0] + "% - 5px)" : "1";
  $("hiddenPanels").replaceChildren();
  panels.forEach((p, i) => {
    p.hidden = !v[i];
    p.querySelector(".zoom").textContent = max === i ? "↙" : "↗";
    if (!v[i])
      btn($("hiddenPanels"), "+ " + p.querySelector("b").textContent, () =>
        reveal(i),
      );
  });
  for (let i of [0, 1]) {
    let both = v[i] && v[i + 2];
    $(i ? "rightGrip" : "leftGrip").hidden = !both;
    panels[i].style.flex = both
      ? "0 0 calc(" + D[i + 1] * 100 + "% - 5px)"
      : "1";
  }
  requestAnimationFrame(() => {
    markReview(true);
    if (!panels[1].hidden && !view && reviewingChanges()) showComparison(true, true);
  });
  for (let b of $("presets").children)
    b.classList.toggle(
      "on",
      b.textContent === preset && shown === layouts[preset] && max < 0,
    );
}
function reveal(i) {
  max = -1;
  if (!shown.includes(String(i))) shown += i;
  layout();
}
for (let k in layouts)
  btn($("presets"), k, () => {
    preset = k;
    shown = layouts[k];
    max = -1;
    layout();
    if (k === "Proofread") tab(1);
  });
panels.forEach((p, i) => {
  let h = p.querySelector(".head");
  btn(
    h,
    "↗",
    () => {
      max = max === i ? -1 : i;
      layout();
    },
    "flat zoom",
  ).title = "Maximise or restore";
  btn(
    h,
    "−",
    () => {
      max = -1;
      if (shown.length > 1) shown = shown.replace(i, "");
      else tell("Keep at least one panel open.");
      layout();
    },
    "flat",
  ).title = "Collapse";
});
shown = layouts.Studio;
layout();
["vertical", "leftGrip", "rightGrip"].forEach((id, i) => {
  $(id).onpointerdown = (e) => {
    e.preventDefault();
    drag = i;
    $(id).setPointerCapture(e.pointerId);
  };
  $(id).onpointermove = (e) => {
    if (i !== drag) return;
    let r = $(
        i === 0 ? "workspace" : i === 1 ? "left" : "right",
      ).getBoundingClientRect(),
      D = (dims[preset] ??= [0.5, 0.62, 0.56]);
    D[i] = Math.max(
      0.24,
      Math.min(
        0.76,
        i ? (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width,
      ),
    );
    layout();
  };
  $(id).onlostpointercapture = () => {
    drag = null;
    try {
      localStorage.setItem("dcTrialSizes", JSON.stringify(dims));
    } catch {}
  };
});
let text = "# The last bookshop on the line",
  edits = [],
  pos = 0,
  mode = 0,
  stack = [],
  versions = [],
  view = 0;
for (let para of paragraphs) {
  text += "\n\n";
  for (let t of para) {
    if (typeof t === "string") text += t;
    else {
      edits.push({ start: text.length, v: t.v, choice: null });
      text += t.v[0];
    }
  }
}

const sampleText = text,
  sampleEdits = structuredClone(edits);
let draftName = "Untitled",
  draftEpoch = 0;
function titleDraft(name) {
  draftName = name.trim() || "Untitled";
  $("draftTitle").textContent = draftName;
  $("draftTitle").title = draftName + " · Click to rename";
  document.title =
    draftName + (window.studioDev ? " — Studio Dev" : " — Studio 0.2.1");
}
function invalidateDraft() {
  draftEpoch++;
  resetComparison();
  clearAttachments();
  cancelVoice();
  if (job) {
    job.cancelled = true;
    bridge?.cancel();
  }
  extras = [];
  edits = [];
  pos = 0;
  mode = 0;
  $("includeFeedback").checked = false;
  $("instruction").value = "";
  $("destination").value = "edit";
  $("artPrompt").value = "";
  separateArtPrompt = false;
  updateImageControls();
  $("file").value = "";
  $("art").hidden = true;
  $("art").removeAttribute("src");
  candidate = "";
  $("insertArt").disabled = $("saveArt").disabled = true;
  config.note = "";
}
function freshThread(name) {
  threads.push({ name, draft: "", messages: [] });
  switchThread(threads.length - 1);
}
function archiveWorkingDraft() {
  if (!text.trim()) return;
  checkpoint("Before leaving " + draftName);
  if (versions.at(-1)?.text !== text)
    versions.push({
      name: draftName + " · autosaved",
      text,
      time: Date.now(),
      draftName,
    });
}
function startBlank(name) {
  if (blocked || !ready)
    return tell(
      "Please export your work before resolving the storage warning.",
    );
  archiveWorkingDraft();
  invalidateDraft();
  stack = [];
  text = "";
  titleDraft(name);
  freshThread(name);
  reveal(0);
  tab(0);
  ed.focus();
  persist();
  tell("Blank draft ready. Previous text remains in version history.");
}
$("newDraft").onclick = () =>
  naming("New draft · keep previous text in history", "Untitled", startBlank);
$("draftTitle").onclick = () =>
  naming("Rename local draft", draftName, titleDraft);
function remember() {
  stack.push(JSON.stringify({ text, edits, mode, pos }));
  if (stack.length > 120) stack.shift();
}
const val = (e) => e.v[e.choice ?? mode];
function modify(s) {
  if (text === s) return;
  stopAudio("Playback stopped because the draft changed.");
  if (!s.length) {
    checkpoint("Before clearing " + draftName);
    draftEpoch++;
    if (job) {
      job.cancelled = true;
      bridge?.cancel();
    }
    edits = [];
    pos = 0;
    mode = 0;
    extras = [];
    text = "";
    return;
  }
  let a = 0,
    b = 0,
    m = Math.min(text.length, s.length);
  while (a < m && text[a] === s[a]) a++;
  while (b < m - a && text.at(-1 - b) === s.at(-1 - b)) b++;
  let end = text.length - b,
    delta = s.length - text.length;
  edits = edits.filter((e) => {
    if (!val(e).length && a <= e.start && e.start <= end) return false;
    if (e.start >= end) {
      e.start += delta;
      return true;
    }
    return e.start + val(e).length <= a;
  });
  text = s;
}
function groups() {
  let all = [],
    k = localReview() ? 0 : $("level").selectedIndex;
  for (let e of edits) {
    let a = e.start,
      b = a + val(e).length;
    if (k === 3) {
      while (a > 0 && !(text[a - 1] === "\n" && /^\s*$/.test(text.slice(text.lastIndexOf("\n", a - 2) + 1, a - 1)))) a--;
      const gap = /\n[ \t]*\n/g;
      gap.lastIndex = b;
      b = gap.exec(text)?.index ?? text.length;
    } else if (k) {
      let sep = k === 1 ? /[.!?\n]/ : /\n/;
      while (a && !sep.test(text[a - 1])) a--;
      while (a < e.start && /\s/.test(text[a])) a++;
      if (k === 2 || !sep.test(text[b - 1])) {
        while (b < text.length && !sep.test(text[b])) b++;
        if (b < text.length && text[b] !== "\n") b++;
      }
    }
    if (!e.rule && all.length && (all.at(-1).b > e.start || (k && all.at(-1).a === a))) {
      all.at(-1).items.push(e);
      all.at(-1).b = Math.max(b, all.at(-1).b);
    } else all.push({ a, b, items: [e] });
  }
  return all;
}
function choose(items, v, newMode = mode, advanceFrom = null) {
  if (!items.length) return;
  if (items.length > 1 || mode !== newMode) checkpoint("Before grouped edit");
  remember();
  applyWording(items, v, newMode);
  if (advanceFrom !== null) {
    const all = groups();
    const pending = g => g.items.some(e => e.choice == null);
    let next = all.findIndex((g,i) => i > advanceFrom && pending(g));
    if (next < 0) next = all.findIndex(pending);
    pos = next < 0 ? advanceFrom : next;
  }
  paint();
  tell("Draft updated. Undo restores the previous decision.");
}
function applyWording(items, v, newMode) {
  const selected = new Set(items);
  let out = "",
    a = 0;
  for (let e of edits) {
    out += text.slice(a, e.start);
    a = e.start + val(e).length;
    e.start = out.length;
    if (selected.has(e)) e.choice = v;
    out += e.v[e.choice ?? newMode];
  }
  text = out + text.slice(a);
  mode = newMode;
}
let extras = [];
function ranges() {
  const parts = extras.map((pair) => pair.slice());
  if (ed.selectionStart !== ed.selectionEnd)
    parts.push([ed.selectionStart, ed.selectionEnd]);
  let merged = [];
  for (let [a, b] of parts.sort((p, q) => p[0] - q[0])) {
    if (merged.length && merged.at(-1)[1] >= a)
      merged.at(-1)[1] = Math.max(merged.at(-1)[1], b);
    else merged.push([a, b]);
  }
  return merged;
}
// Keep the native textarea in charge of selection, typing and accessibility.
// The matching layer paints only the backgrounds of the selected ranges.
const layer = $("selectionLayer"), reviewLayer = $("reviewLayer");
function markReview(follow = false, current) {
  reviewLayer.replaceChildren();
  if (reviewingChanges() || view !== 0 || panels[0].hidden || panels[1].hidden || !edits.length) return;
  const g = current || groups()[pos];
  if (!g || edits.every(e => e.choice != null)) return;
  reviewLayer.append(text.slice(0, g.a));
  const mark = add(reviewLayer, "span", text.slice(g.a, g.b));
  reviewLayer.append(text.slice(g.b) + "\u200b");
  sizeHighlights();
  if (!follow) return;
  const top = mark.offsetTop, height = ed.clientHeight;
  if (top < ed.scrollTop + 6 || top + mark.offsetHeight > ed.scrollTop + height - 6)
    ed.scrollTop = Math.max(0, top - Math.max(12, (height - mark.offsetHeight) / 2));
  alignHighlights();
}
function alignHighlights() {
  reviewLayer.scrollTop = ed.scrollTop;
  reviewLayer.scrollLeft = ed.scrollLeft;
  layer.scrollTop = ed.scrollTop;
  layer.scrollLeft = ed.scrollLeft;
}
function sizeHighlights() {
  reviewLayer.style.width = ed.clientWidth + "px";
  reviewLayer.style.height = ed.clientHeight + "px";
  layer.style.width = ed.clientWidth + "px";
  layer.style.height = ed.clientHeight + "px";
  alignHighlights();
}
new ResizeObserver(sizeHighlights).observe(ed);
ed.addEventListener("scroll", alignHighlights);
function paintHighlights(parts) {
  layer.replaceChildren();
  if (!parts.length) return;
  let last = 0;
  for (const [a, b] of parts) {
    layer.append(ed.value.slice(last, a));
    add(layer, "mark", ed.value.slice(a, b));
    last = b;
  }
  layer.append(
    ed.value.slice(last) + (ed.value.endsWith("\n") ? "\u200b" : ""),
  );
  sizeHighlights();
}
function counts() {
  const parts = ranges(),
    n = parts.reduce((s, [a, b]) => s + b - a, 0);
  $("count").textContent = (text.match(/\S+/g) || []).length + " words";
  $("scope").textContent = $("target").textContent = n
    ? parts.length > 1
      ? parts.length + " selections"
      : n + " characters selected"
    : "Entire draft";
  $("scope").title = $("target").title = parts
    .map(([a, b]) => text.slice(a, b))
    .join("\n…\n");
  $("clearSel").hidden = !n;
  paintHighlights(parts);
}
ed.onmousedown = (e) => {
  if (e.ctrlKey || e.metaKey) extras = ranges();
  else extras = [];
};
ed.addEventListener("selectionchange", counts);
ed.onselect = ed.onkeyup = ed.onclick = counts;
$("clearSel").onclick = () => {
  extras = [];
  ed.setSelectionRange(0, 0);
  counts();
};
// Named versions are append-only. A working snapshot is separate from commits.
let baseline = null, comparisonIndex = -1, liveComparison = true;
let compareTimer, pickerKey = "", reviewOwn = false;
function resetComparison(index = -1) {
  baseline = null;
  comparisonIndex = index;
  reviewOwn = false;
  pickerKey = "";
}
function reviewingChanges() {
  return reviewOwn || edits.length === 0;
}
function comparisonOptions() {
  const select = $("baseVersion");
  const count = versions.length + Number(baseline !== null);
  const key = versions.length + "/" + (baseline !== null);
  if (key !== pickerKey) {
    pickerKey = key;
    select.replaceChildren();
    versions.forEach((v, i) => select.add(new Option((i+1) + " · " + v.name, i)));
    if (baseline !== null) select.add(new Option("Working snapshot", versions.length));
    if (comparisonIndex < 0) select.add(new Option("No baseline", -1));
  }
  select.value = String(comparisonIndex);
  select.title = "Compare Editor with " + select.selectedOptions[0]?.textContent;
  select.disabled = !count;
  $("older").disabled = comparisonIndex < 0 ? !count : comparisonIndex === 0;
  $("newer").disabled = comparisonIndex < 0 || comparisonIndex >= count - 1;
  $("liveDiff").disabled = comparisonIndex < 0;
  $("liveDiff").setAttribute("aria-pressed", String(liveComparison && comparisonIndex >= 0));
  $("liveDiff").textContent = liveComparison && comparisonIndex >= 0 ? "⚡ Live" : "⚡ Off";
  $("liveDiff").title = comparisonIndex < 0 ? "Set a baseline first" : liveComparison ? "Pause comparison and show the earlier text" : "Compare as you type";
}
function showComparison(follow, immediate) {
  clearTimeout(compareTimer);
  const own = reviewingChanges();
  $("reviewKind").hidden = !edits.length;
  $("reviewKind").value = own ? "own" : "ai";
  $("diffTools").hidden = view !== 0;
  for (const id of ["diff","actions","aiTools"]) $(id).hidden = view !== 0 || own;
  for (const id of ["historyTools","workingDiff","baselineBar"]) $(id).hidden = view !== 0 || !own;
  if (!own || view !== 0 || panels[1].hidden) return;
  comparisonOptions();
  const draw = () => {
    if (panels[1].hidden) return;
    const paper = $("workingDiff");
    const previous = comparisonIndex === versions.length ? baseline : versions[comparisonIndex]?.text;
    const info = $("changeInfo");
    const scroll = paper.scrollTop;
    paper.replaceChildren();
    if (previous == null || !liveComparison || previous === text) {
      paper.textContent = previous ?? text;
      info.textContent = previous == null ? "Set a baseline to track your next edits without a commit."
        : !liveComparison ? "Earlier text · comparison paused" : "No changes since this version";
      paper.scrollTop = scroll;
      return;
    }
    const parts = Diff.diffWordsWithSpace(previous, text, {timeout:80, maxEditLength:1200});
    if (!parts) {
      paper.textContent = previous;
      info.textContent = "Large revision · showing earlier text only";
      return;
    }
    let changes = 0, offset = 0, nearest, distance = Infinity, inChange = false;
    const fragment = document.createDocumentFragment();
    for (const part of parts) {
      if (part.added || part.removed) {
        const node = add(fragment, part.added ? "ins" : "del", part.value);
        node.title = part.added ? "Added in Editor" : "Removed from the earlier version";
        const id = part.value.trim().toLowerCase();
        if (/^s\d+$/.test(id) && links[id]) node.title += " · " + links[id];
        const gap = Math.abs(ed.selectionEnd - offset);
        if (gap < distance) { nearest = node; distance = gap; }
        if (!inChange) changes++;
        inChange = true;
      } else {
        fragment.append(part.value);
        inChange = false;
      }
      if (!part.removed) offset += part.value.length;
    }
    paper.append(fragment);
    info.textContent = "Earlier → Editor · " + changes + (changes === 1 ? " change" : " changes");
    paper.scrollTop = scroll;
    const target = follow ? paper.querySelector("ins,del") : nearest;
    if (target) {
      const top = target.offsetTop;
      if (top < paper.scrollTop || top + target.offsetHeight > paper.scrollTop + paper.clientHeight)
        paper.scrollTop = Math.max(0, top - paper.clientHeight / 3);
    }
  };
  if (immediate) draw();
  else if (!liveComparison && comparisonIndex >= 0) return;
  else compareTimer = setTimeout(draw, 140);
}
function pickVersion(index) {
  if (comparisonIndex < 0) pickerKey = "";
  comparisonIndex = index;
  showComparison(true, true);
}
$("baseVersion").onchange = () => pickVersion(+$("baseVersion").value);
$("older").onclick = () => pickVersion(comparisonIndex < 0 ? versions.length - 1 : comparisonIndex - 1);
$("newer").onclick = () => pickVersion(comparisonIndex + 1);
$("setBase").onclick = () => {
  baseline = text;
  comparisonIndex = versions.length;
  pickerKey = "";
  liveComparison = true;
  showComparison(true, true);
  tell("Working snapshot saved locally. Commit makes a named version.");
};
$("liveDiff").onclick = () => {
  if (comparisonIndex < 0) return;
  liveComparison = !liveComparison;
  showComparison(true, true);
};
$("reviewKind").onchange = () => {
  reviewOwn = $("reviewKind").value === "own";
  paint();
};
function localReview() {
  return Boolean(edits[0]?.rule);
}
async function checkText(kind = "both") {
  if (job || blocked || !ready || playback || recording || speech)
    return tell("Finish the current task or resolve the save warning before checking.");
  if (!bridge?.proof) return tell("Restart Studio Dev after installing the local dictionaries.");
  const before = text, epoch = draftEpoch, prior = JSON.stringify(edits);
  const ranges = scopeNow(), language = $("lang").value;
  if (!ranges.some(([a,b]) => before.slice(a,b).trim())) return tell("Select or enter some text first.");
  const task = job = {local:true};
  $("checkText").disabled = true;
  activity("Checking locally");
  tell($("scope").textContent + " · " + language);
  try {
    const {found, unrecognised} = await bridge.proof({text:before, ranges, language, kind});
    if (task.cancelled || epoch !== draftEpoch || before !== text || prior !== JSON.stringify(edits))
      return tell("The draft or review changed. Run the check again.");
    const note = unrecognised ? " · " + unrecognised + " unrecognised without suggestions" : "";
    if (!found.length) return tell("No new corrections suggested · " + language + note);
    checkpoint("Before local check");
    remember();
    edits = found;
    startReview();
    persist();
    tell(found.length + " local suggestions · " + language + note);
  } catch (error) {
    tell("Local check failed. " + error.message);
  } finally {
    job = null;
    $("checkText").disabled = false;
    activity();
  }
}
$("checkText").onclick = () => checkText();

function renderCorrections(d, follow) {
  const remaining = edits.filter(e => e.choice == null).length;
  add(d,"small",remaining ? remaining + " left · Choose a correction or keep your wording" : "Check complete · Undo reverses your last action");
  for (const [i,e] of edits.entries()) {
    const row = add(d,"div","", "correction" + (pos === i && remaining ? " current" : ""));
    const original = btn(row,e.v[0].trim() || "∅",() => { pos = i; paint(); },"foundWord");
    original.title = e.rule + " · Show in Editor";
    add(row,"span","→");
    if (e.alternatives.length > 1 && e.choice == null) {
      const select = add(row,"select","");
      select.setAttribute("aria-label","Correction for " + e.v[0]);
      for (const word of e.alternatives) select.add(new Option(word,word));
      select.value = e.v[1];
      select.onchange = () => { e.v[1] = select.value; };
    } else add(row,"span",e.v[1] || "Remove repeat","replacement");
    for (const [v,label] of [[0,"Keep"],[1,"Accept"]]) {
      const button = btn(row,label,() => {
        if (e.choice === v) return;
        choose([e],v,mode,i);
      }, e.choice === v ? "on" : "");
      button.setAttribute("aria-pressed",String(e.choice === v));
      button.title = (v ? "Accept correction" : "Keep original") + " and advance";
    }
  }
  if (follow && remaining && view === 0 && !reviewOwn) {
    const current = d.querySelector(".current");
    if (current) d.scrollTop = Math.max(0,current.offsetTop - d.clientHeight/3);
  }
}

function startReview() {
  reviewOwn = false;
  mode = 0;
  pos = 0;
  if (!localReview() && config.aiFirst) applyWording([], null, 1);
  reveal(1);
  tab(0);
}

function paint(follow = true) {
  if (playback && playback.manuscript !== text)
    stopAudio("Playback stopped because the draft changed.");
  if (ed.value !== text) {
    extras = [];
    let y = ed.scrollTop;
    ed.value = text;
    ed.scrollTop = y;
    ed.setSelectionRange(0, 0);
  }
  counts();
  $("hist").textContent = "↶ " + versions.length;
  showComparison(follow, follow);
  $("undo").disabled = !stack.length;
  let all = groups(),
    d = $("diff");
  pos = Math.max(0, Math.min(pos, all.length - 1));
  markReview(follow, all[pos]);
  const previousChoices = [...d.querySelectorAll(".choice")];
  d.replaceChildren();
  d.scrollTop = 0;
  for (let id of ["previous", "next", "allOld", "allNew"])
    $(id).disabled = !all.length;
  $("which").textContent = all.length ? pos + 1 + " / " + all.length : "0 / 0";
  const local = localReview();
  $("reviewKind").options[0].text = local ? "Corrections" : "AI suggestions";
  $("level").hidden = local;
  const left = edits.filter(e => e.choice == null).length;
  $("allNew").disabled = !left;
  $("allNew").textContent = left ? "Accept all (" + left + ")" : "Accept all";
  $("allNew").classList.add("primary");
  $("allOld").textContent = local ? "Keep remaining" : "All original";
  $("allOld").title = local ? "Keep undecided words unchanged" : "Restore all original wording";
  $("allOld").disabled = local ? !left : !all.length;
  if (local) renderCorrections(d, follow);
  else if (all.length) {
    let g = all[pos];
    add(
      d,
      "small",
      edits.every(e => e.choice != null)
        ? "Review complete · choices can still be changed"
        : g.items.every((e) => e.choice !== null)
        ? "Reviewed · choose again to change"
        : "Choose the wording to keep",
    );
    for (let v of [0, 1]) {
      let on = g.items.every((e) => (e.choice ?? mode) === v),
        b = previousChoices[v] || document.createElement("button");
      b.replaceChildren();
      b.className = "choice " + (v ? "alt" : "orig") + (on ? " used" : "");
      b.title = "Choose this wording and advance to the next undecided change";
      b.onclick = () => {
        choose(g.items, v, mode, pos);
        b.focus({preventScroll:true});
      };
      d.append(b);
      add(
        b,
        "b",
        (v ? "AI suggestion" : "Original") + (on ? "   ✓ In draft" : ""),
      );
      let a = g.a;
      for (let e of g.items) {
        b.append(text.slice(a, e.start));
        const part = add(b, "span", e.v[v] || "∅ ", "wording");
        if (!e.v[v]) {
          part.dataset.empty = "";
          part.title = "No text here";
        }
        a = e.start + val(e).length;
      }
      b.append(text.slice(a, g.b));
    }
  }
  if (view === 1) preview();
}
ed.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
    event.preventDefault();
    extras = [];
    ed.select();
    counts();
  }
});
ed.oninput = () => {
  extras = [];
  remember();
  modify(ed.value);
  paint(false);
};

$("level").onchange = () => {
  pos = 0;
  paint();
};
$("undo").onclick = () => {
  if (stack.length) {
    ({ text, edits, mode, pos } = JSON.parse(stack.pop()));
    paint();
  }
};
$("allOld").onclick = () => choose(localReview() ? edits.filter(e => e.choice == null) : edits, 0);
$("allNew").onclick = () => choose(edits.filter(e => e.choice == null), 1);
for (let [id, n] of [
  ["previous", -1],
  ["next", 1],
])
  $(id).onclick = () => {
    let m = groups().length;
    pos = (pos + n + m) % m;
    paint();
  };
function locate(a, b) {
  extras = [];
  if (panels[0].hidden) reveal(0);
  ed.focus();
  ed.setSelectionRange(a, b);
  let m = ed.cloneNode();
  m.removeAttribute("id");
  m.style.cssText =
    "position:fixed;left:-9999px;height:1px;min-height:0;width:" +
    ed.clientWidth +
    "px;overflow:hidden;font:" +
    getComputedStyle(ed).font +
    ";padding:" +
    getComputedStyle(ed).padding;
  document.body.append(m);
  m.value = text.slice(0, a) + "X";
  ed.scrollTop = Math.max(0, m.scrollHeight - ed.clientHeight / 2 - 30);
  m.remove();
  counts();
}
$("review").addEventListener("keydown", (e) => {
  if (view || !edits.length || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
      !e.target.matches(".choice, #previous, #next")) return;
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  e.preventDefault();
  $(e.key === "ArrowLeft" ? "previous" : "next").click();
  e.target.focus({preventScroll:true});
});
// An image instruction follows Prompt until the writer edits it separately.
let separateArtPrompt = false;
function updateImageControls() {
  const instruction = $("instruction").value;
  $("usePrompt").hidden = !instruction.trim() || instruction === $("artPrompt").value;
  $("includeLabel").hidden = !active || $("destination").value === "image";
}
function copyImagePrompt(value) {
  $("artPrompt").value = value;
  separateArtPrompt = false;
  updateImageControls();
}
$("usePrompt").onclick = () => copyImagePrompt($("instruction").value);
$("artPrompt").addEventListener("input", () => {
  separateArtPrompt = Boolean($("artPrompt").value.trim());
  updateImageControls();
});
$("instruction").addEventListener("input", updateImageControls);
$("destination").onchange = updateImageControls;
function tab(n, copyInstruction = true) {
  if (n === 2 && copyInstruction && !separateArtPrompt && $("instruction").value.trim())
    copyImagePrompt($("instruction").value);
  updateImageControls();
  view = n;
  Array.from($("tabs").children).forEach((b, i) =>
    b.classList.toggle("on", n === i),
  );
  for (let [i, ids] of [
    ["diff", "diffTools", "actions"],
    ["preview", "pvTools"],
    ["images"],
  ].entries())
    for (let id of ids) $(id).hidden = i !== n;
  paint();
}
["Diff", "Preview", "Images"].forEach((t, i) =>
  btn($("tabs"), t, () => tab(i)),
);
function preview() {
  let paper = $("paper"),
    offset = 0,
    y = $("preview").scrollTop;
  paper.replaceChildren();
  for (let line of text.split("\n")) {
    let mark = line.match(/^(#{1,5}|>|-) +/)?.[0] || "",
      tag = mark.startsWith("#")
        ? "h" + mark.trim().length
        : mark.startsWith(">")
          ? "blockquote"
          : mark.startsWith("-")
            ? "li"
            : "p";
    const pic = line.match(/^!\[(.*?)\]\((images\/[^)]+)\)$/);
    if (pic && validImage(config.assets[pic[2]])) {
      const im = add(paper, "img", "");
      im.src = config.assets[pic[2]];
      im.alt = pic[1];
    } else if (line.trim()) {
      let el = add(paper, tag, ""),
        strong = false,
        italic = false;
      for (let m of line
        .slice(mark.length)
        .matchAll(/(?<!!)\[([^\[\]\n]+)\](?:\[([sS]\d+)\]|\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+)\))|\*\*|\*|[\p{L}\p{M}\p{N}’'-]+|./gu)) {
        if (m[0] === "**") {
          strong = !strong;
          continue;
        }
        if (m[0] === "*") {
          italic = !italic;
          continue;
        }
        const start = offset + mark.length + m.index;
        const dest = m[1] && webAddress(m[3] || links[m[2]?.toLowerCase()] || "");
        const w = add(el, dest ? "a" : "span", dest ? m[1] : m[0]);
        if (dest) {
          w.href = dest;
          w.title = dest;
          w.rel = "noopener noreferrer";
          w.target = "_blank";
          w.onclick = async event => {
            if (!bridge) return;
            event.preventDefault();
            try { await bridge.openLink(dest); }
            catch { tell("Unable to open the link. Restart Studio Dev and check the address."); }
          };
        }
        if (strong) w.style.fontWeight = "bold";
        if (italic) w.style.fontStyle = "italic";
        if (!dest) w.ondblclick = () => {
          getSelection().removeAllRanges();
          locate(start, start + m[0].length);
        };
      }
    }
    offset += line.length + 1;
  }
  $("preview").scrollTop = y;
}
let lock;
for (let [x, y] of [
  [ed, $("preview")],
  [$("preview"), ed],
])
  x.onscroll = () => {
    if (view === 1 && $("sync").checked && lock !== x) {
      lock = y;
      y.scrollTop =
        (x.scrollTop / Math.max(1, x.scrollHeight - x.clientHeight)) *
        (y.scrollHeight - y.clientHeight);
      requestAnimationFrame(() => (lock = null));
    }
  };
$("file").onchange = (e) => {
  let f = e.target.files[0];
  if (f) {
    $("art").src = URL.createObjectURL(f);
    $("art").hidden = false;
  }
};
function toolbar(show) {
  $("bar").hidden = !show;
  $("fmt").textContent = show ? "▾" : "▸";
  $("fmt").title = (show ? "Hide" : "Show") + " Markdown toolbar";
  $("fmt").setAttribute("aria-expanded", String(show));
}
toolbar(true);
$("fmt").onclick = () => toolbar($("bar").hidden);
for (let t of ["H1", "H2", "H3", "H4", "H5", "B", "I", "• List", "❝ Quote"])
  btn($("bar"), t, () => {
    let a = ed.selectionStart,
      b = ed.selectionEnd;
    if (t === "B" || t === "I") {
      let k = t === "B" ? "**" : "*",
        v = text.slice(a, b) || "text";
      if (
        a >= k.length &&
        text.slice(a - k.length, a) === k &&
        text.slice(b, b + k.length) === k
      )
        ed.setRangeText(v, a - k.length, b + k.length, "select");
      else {
        ed.setRangeText(k + v + k, a, b);
        ed.setSelectionRange(a + k.length, a + k.length + v.length);
      }
    } else {
      a = text.slice(0, a).lastIndexOf("\n") + 1;
      let end = text.indexOf("\n", b);
      b = end < 0 ? text.length : end;
      let k =
        t[0] === "H" ? "#".repeat(+t[1]) + " " : t[0] === "•" ? "- " : "> ";
      ed.setRangeText(
        text
          .slice(a, b)
          .split("\n")
          .map((l) =>
            l.startsWith(k)
              ? l.slice(k.length)
              : k + l.replace(/^(#{1,5}|>|-) /, ""),
          )
          .join("\n"),
        a,
        b,
        "end",
      );
    }
    ed.focus();
    ed.oninput();
  });
// IDs are append-only within a project. Earlier versions and undo frames can
// therefore keep their original destinations even after a link is edited.
let links = {};
function webAddress(value) {
  const clean = value.trim();
  if (!/^https?:\/\//i.test(clean) || /[\s<>\\]/.test(clean)) return "";
  try {
    const url = new URL(clean);
    return url.username || url.password ? "" : url.href;
  } catch { return ""; }
}
function linkTokens(value) {
  return [...value.matchAll(/(?<!!)\[([^\[\]\n]+)\]\[([sS]\d+)\]/g)];
}
function linkId(url, manuscript) {
  for (const [id, existing] of Object.entries(links))
    if (existing === url) return id;
  let n = 1;
  while (links["s"+n] || manuscript.toLowerCase().includes("[s"+n+"]")) n++;
  links["s"+n] = url;
  return "s"+n;
}
function markdownForExport() {
  const used = new Set(linkTokens(text).map(m => m[2].toLowerCase()));
  const definitions = [...used].filter(id => links[id])
    .map(id => "[" + id + "]: <" + links[id] + ">");
  return definitions.length ? text + "\n\n" + definitions.join("\n") + "\n" : text;
}
function importLinks(markdown) {
  const trailer = markdown.match(/\n\n((?:\[s\d+\]: <https?:\/\/[^\s<>]+>\n?)+)$/i);
  if (!trailer) return markdown;
  const body = markdown.slice(0, trailer.index);
  const defs = new Map();
  for (const m of trailer[1].matchAll(/\[(s\d+)\]: <([^>]+)>/gi)) {
    const url = webAddress(m[2]);
    if (!url || defs.has(m[1].toLowerCase())) return markdown;
    defs.set(m[1].toLowerCase(), url);
  }
  const tokens = linkTokens(body);
  if ([...defs.keys()].some(id => !tokens.some(m => m[2].toLowerCase() === id))) return markdown;
  let result = body;
  for (const m of tokens.reverse()) {
    const id = m[2].toLowerCase(), url = defs.get(id);
    if (!url) continue;
    if (!links[id]) links[id] = url;
    const dest = links[id] === url ? id : linkId(url, body);
    result = result.slice(0,m.index) + "[" + m[1] + "][" + dest + "]" + result.slice(m.index+m[0].length);
  }
  return result;
}
function linkDialog() {
  if (ranges().length > 1 || extras.length)
    return tell("Select one continuous phrase to link. Your other selections are unchanged.");
  const original = text;
  let a = ed.selectionStart, b = ed.selectionEnd;
  const tokens = [...text.matchAll(/(?<!!)\[([^\[\]\n]+)\](?:\[([sS]\d+)\]|\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+)\))/gi)];
  const existing = tokens.find(m => a >= m.index && b <= m.index+m[0].length);
  if (existing) {
    a = existing.index;
    b = a + existing[0].length;
  } else {
    while (a < b && /\s/.test(text[a])) a++;
    while (b > a && /\s/.test(text[b-1])) b--;
    if (tokens.some(m => a < m.index+m[0].length && b > m.index) ||
        /[\[\]\n]/.test(text.slice(a,b)) || text[a-1] === "!")
      return tell("Choose a single phrase without brackets or line breaks.");
  }
  const p = dialog(existing ? "Edit link" : "Add link");
  const label = field(p, "Clickable text", "linkLabel", existing?.[1] ?? text.slice(a,b));
  const address = field(p, "Web address", "linkUrl", existing ? existing[3] || links[existing[2]?.toLowerCase()] || "" : "");
  address.placeholder = "https://…";
  const choices = sources.filter(item => webAddress(item.ref));
  if (choices.length) {
    const select = add(add(p,"label","Link to source","field"),"select","");
    select.id = "linkSource";
    select.add(new Option("Choose a saved source…",""));
    for (const item of choices) select.add(new Option(item.title, webAddress(item.ref)));
    select.onchange = () => { if (select.value) address.value = select.value; };
    address.oninput = () => select.value = "";
  }
  const error = add(p,"p","");
  error.setAttribute("role","alert");
  const actions = add(p,"div","","row");
  function apply(remove) {
    if (text !== original) return error.textContent = "The draft changed. Close this window and select the phrase again.";
    const phrase = label.value.trim(), url = webAddress(address.value);
    if (!phrase || /[\[\]]/.test(phrase)) return error.textContent = "Enter a word or phrase without brackets.";
    if (!remove && !url) return error.textContent = "Enter a complete HTTP or HTTPS address.";
    const next = remove ? phrase : "["+phrase+"]["+linkId(url,text)+"]";
    $("modal").close();
    ed.setRangeText(next,a,b,"end");
    ed.focus();
    ed.oninput();
    persist();
  }
  btn(actions,existing ? "Save link" : "Insert link",()=>apply(false),"primary");
  if (existing) btn(actions,"Remove link",()=>apply(true));
  for (const input of [label,address]) input.onkeydown = e => {
    if (e.key === "Enter") { e.preventDefault(); apply(false); }
  };
  (label.value ? address : label).select();
}
const linkButton = btn($("bar"), "↗ Link", linkDialog);
linkButton.id = "addLink";
linkButton.setAttribute("aria-label","Add or edit link");
ed.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    linkDialog();
  }
});

function loadExample() {
  if (text || versions.length) return;
  text = sampleText;
  edits = structuredClone(sampleEdits);
  titleDraft("Bookshop · example");
  versions.push({ name: "First draft", text, draftName });
  resetComparison(0);
  tab(0);
  persist();
}
const rules = {
  Spelling: [],
  Grammar: [],
  "UK English": [
    ["color", "colour"],
    ["favor", "favour"],
    ["organize", "organise"],
    ["analyze", "analyse"],
    ["behavior", "behaviour"],
    ["center", "centre"],
    ["favorite", "favourite"],
  ],
  Shorten: [
    ["I have no idea", "I don’t know"],
    ["I have a pretty good idea", "I know"],
    ["a pretty good idea", "an idea"],
    ["to do the shopping", "to shop"],
    ["in order to", "to"],
  ],
  Polish: changes.map((e) => e.v),
};
const picker = $("choosePrompt"),
  menu = $("promptChoices"),
  execute = $("executePrompt");
function selectPrompt(name) {
  execute.textContent = name;
  execute.title = (["Spelling","Grammar"].includes(name) ? "Run locally · " : "Run ") + name + " on the selection or entire draft";
  for (const option of menu.children)
    option.setAttribute("aria-pressed", String(option.textContent === name));
}
function showMenu(open) {
  menu.hidden = !open;
  picker.setAttribute("aria-expanded", String(open));
  if (open) menu.querySelector('[aria-pressed="true"]').focus();
}
for (const name of Object.keys(rules))
  btn(menu, name, () => {
    selectPrompt(name);
    showMenu(false);
    execute.focus();
    persist();
  });
selectPrompt("Spelling");
picker.onclick = () => showMenu(menu.hidden);
document.addEventListener("pointerdown", (e) => {
  if (!menu.hidden && !e.target.closest(".split")) showMenu(false);
});
document.addEventListener("focusin", (e) => {
  if (!menu.hidden && !e.target.closest(".split")) showMenu(false);
});
document.addEventListener("keydown", (e) => {
  if (menu.hidden) return;
  if (e.key === "Escape") {
    showMenu(false);
    picker.focus();
  }
  if (menu.contains(e.target) && ["ArrowUp", "ArrowDown"].includes(e.key)) {
    e.preventDefault();
    const opts = Array.from(menu.children);
    opts[
      (opts.indexOf(e.target) + (e.key === "ArrowUp" ? -1 : 1) + opts.length) %
        opts.length
    ].focus();
  }
});
execute.onclick = () => {
  showMenu(false);
  runPrompt(execute.textContent);
};
$("run").onclick = () => runPrompt();
function runPrompt(presetName) {
  if (presetName === "Spelling" || presetName === "Grammar")
    return checkText(presetName.toLowerCase());
  if (!presetName && $("destination").value === "edit") {
    const command = $("instruction").value.trim().toLowerCase().replace(/[.!?]+$/, "");
    if (/^(?:spell[ -]?check|(?:check )?spelling)$/.test(command)) return checkText("spelling");
    if (/^(?:check )?grammar$/.test(command)) return checkText("grammar");
    if (/^(?:check )?(?:spelling and grammar|grammar and spelling)$/.test(command)) return checkText();
  }
  const image = active && (presetName
    ? presetsMap().get(presetName)?.[0] === "image"
    : $("destination").value === "image");
  const usingSources = active && attached.size && (presetName
    ? presetsMap().get(presetName)?.[0] === "report"
    : $("destination").value === "report");
  if (!text.trim() && !image && !usingSources)
    return tell("Type or import your notes before running a prompt.");
  if (speech) cancelVoice();
  if (active) {
    const [kind, q] = presetName
      ? presetsMap().get(presetName)
      : [$("destination").value, $("instruction").value];
    return requestWork(kind, q);
  }
  if (speech) cancelVoice();
  let q = $("instruction").value.trim(),
    key =
      presetName ||
      (/short|concise|compress/i.test(q)
        ? "Shorten"
        : /uk|british/i.test(q)
          ? "UK English"
          : /spell|typo/i.test(q)
            ? "Spelling"
            : /sample|polish|review/i.test(q)
              ? "Polish"
              : "");
  if (key === "Spelling") return checkText("spelling");
  if (!key)
    return tell(
      "Simulated editing · choose Spelling, UK English, Shorten or Polish.",
    );
  let parts = ranges(),
    matches = [];
  if (!parts.length) parts = [[0, text.length]];
  for (let [a, b] of parts)
    for (let v of rules[key]) {
      for (
        let i = text.indexOf(v[0], a);
        i !== -1 && i + v[0].length <= b;
        i = text.indexOf(v[0], i + v[0].length)
      ) {
        if (
          !matches.some(
            (e) => i < e.start + e.v[0].length && e.start < i + v[0].length,
          ) &&
          !/[\p{L}]/u.test(text[i - 1] || "") &&
          !/[\p{L}]/u.test(text[i + v[0].length] || "")
        )
          matches.push({ v, start: i, choice: null });
      }
    }
  if (!matches.length)
    return tell(
      "No sample rule matches this passage. Try Polish on the original draft.",
    );
  checkpoint("Before prompt");
  remember();
  edits = matches.sort((x, y) => x.start - y.start);
  startReview();
  tell(
    matches.length + " suggestions. Undo returns to your last review.",
  );
}
let threads = [{ name: "Notes", draft: "", messages: [] }],
  current = 0;
function log() {
  let p = $("log");
  p.replaceChildren();
  for (let [mine, t, by] of threads[current].messages) {
    let d = add(p, "div", "", mine ? "msg mine" : "msg");
    if (!mine) add(d, "strong", by || "PRACTICE REPLY");
    d.append(t);
    if (!mine) btn(d, "Save as source", () => editSource(null, t), "keepSource");
  }
  p.scrollTop = p.scrollHeight;
}
function switchThread(i) {
  discardAudio();
  $("includeFeedback").checked = false;
  if (!playback?.draft) cancelVoice();
  threads[current].draft = $("ask").value;
  current = i;
  $("ask").value = threads[i].draft;
  $("thread").replaceChildren();
  threads.forEach((v, j) => (add($("thread"), "option", v.name).value = j));
  $("thread").value = i;
  log();
}
$("thread").onchange = () => switchThread(+$("thread").value);
function speak(t) {
  if (active) return readVoice(t);
  if (!reader) return tell("Speech playback unavailable in this browser.");
  reader.cancel();
  let u = new SpeechSynthesisUtterance(t);
  u.lang = "en-GB";
  u.onend = u.onerror = () => {
    $("speak").textContent = "Listen to reply";
  };
  $("speak").textContent = "Stop";
  reader.speak(u);
}
$("readAloud").onclick = () => {
  if (playback?.draft) return pauseOrResume();
  counts();
  const source = scopeNow().map(([a, b]) => text.slice(a, b)).join("\n\n");
  readVoice(source, true);
};
$("stopReading").onclick = $("stopReply").onclick = () =>
  stopAudio("Playback stopped.");
$("speak").onclick = () => {
  if (playback && !playback.draft) return pauseOrResume();
  if (reader?.speaking) {
    reader.cancel();
    $("speak").textContent = "Listen to reply";
    return;
  }
  const t = threads[current].messages.findLast(([mine]) => !mine)?.[1];
  if (t) speak(t);
  else tell("No conversation reply to read yet.");
};
function send(read = false) {
  if (speech) cancelVoice();
  let q = $("ask").value.trim();
  if (!q) return;
  if (active) return requestWork("chat", q, read, $("web").checked);
  let h = threads[current].messages,
    answer = /source|research|evidence|search/i.test(q)
      ? "This trial has no live search. Save this question for later research."
      : /joke|funny|repetition/i.test(q)
        ? "The repetition sets up the punchline. Try keeping the final sentence short."
        : [
            "What changes if you open with the final sentence?",
            "Try removing the explanation and reading the passage aloud.",
            "Which detail would the narrator prefer to leave out?",
          ][Math.floor(h.length / 2) % 3];
  h.push([1, q], [0, answer]);
  $("ask").value = "";
  log();
  persist();
  if (read) speak(answer);
}
$("send").onclick = () => send();
$("ask").onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    send();
  }
};
function cancelVoice() {
  discardAudio();
  stopAudio();
  reader?.cancel();
  $("speak").textContent = "Listen to reply";
  if (speech) {
    let s = speech;
    speech = null;
    s.abort();
    for (let b of [$("talk"), $("dict")]) {
      b.classList.remove("live");
      b.innerHTML = b.dataset.rest;
    }
  }
}
for (let [id, target] of [
  ["dict", "instruction"],
  ["talk", "ask"],
]) {
  let b = $(id),
    input = $(target),
    talk = id === "talk";
  b.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M9 22h6"/></svg>' +
    b.textContent;
  b.dataset.rest = b.innerHTML;
  b.onclick = () => {
    if (active) return dictate(b, input, talk);
    if (speech && b.classList.contains("live")) {
      speech.stop();
      return;
    }
    cancelVoice();
    let R = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!R) {
      tell(
        "Browser dictation unavailable. Click in the field and press Windows + H, or type.",
      );
      input.focus();
      return;
    }
    if (!window.voiceOK) {
      if (
        !confirm(
          "Allow browser dictation for this trial? Your browser may send audio to its speech service. Only the selected microphone will listen.",
        )
      )
        return;
      window.voiceOK = true;
    }
    let s = (speech = new R()),
      base = input.value.trim(),
      final = "",
      failed = false;
    s.lang = $("lang").value;
    s.interimResults = true;
    s.continuous = false;
    s.onresult = (e) => {
      if (speech !== s) return;
      let parts = Array.from(e.results);
      final = parts
        .filter((p) => p.isFinal)
        .map((p) => p[0].transcript)
        .join(" ");
      input.value = [base, ...parts.map((p) => p[0].transcript)]
        .filter(Boolean)
        .join(" ");
    };
    s.onerror = (e) => {
      if (speech === s) {
        failed = true;
        tell(
          "Voice unavailable (" +
            e.error +
            "). Type or use Windows + H in the field.",
        );
        input.focus();
      }
    };
    s.onend = () => {
      if (speech !== s) return;
      speech = null;
      b.innerHTML = b.dataset.rest;
      b.classList.remove("live");
      if (failed) return;
      input.value = [base, final].filter(Boolean).join(" ");
      if (!final.trim()) return tell("No speech detected. Try again or type.");
      tell(
        talk
          ? "Conversation transcript ready."
          : "Instruction ready. Check it before proposing edits.",
      );
      persist();
      if (talk && $("auto").checked) send(true);
    };
    try {
      s.start();
      b.classList.add("live");
      b.textContent = "■ Stop";
      tell(
        talk
          ? "Listening for conversation…"
          : "Listening for an editing instruction…",
      );
    } catch {
      speech = null;
      tell("Dictation could not start. Try Windows + H.");
    }
  };
}
text = "";
edits = [];
titleDraft("Untitled");
initAI();
for (const [id, hint] of Object.entries({
  help:"Open the Studio quick guide", newDraft:"Archive the current text and start a blank draft",
  import:"Open a local copy of Markdown or plain text", export:"Save the working draft as Markdown",
  theme:"Switch between light and dark", save:"Name a version in local history",
  clearSel:"Use the whole draft", dict:"Record an instruction. Stop to transcribe and Escape to discard.",
  context:"Set author guidance for AI requests", pins:"Save the current prompt or manage pinned prompts",
  includeFeedback:"Include the latest AI reply from this conversation in your prompt",
  level:"Group changes by word, sentence, line or blank-line block", undo:"Undo the last editing decision",
  previous:"Previous change", next:"Next change", allOld:"Use all original wording", allNew:"Accept all undecided suggestions, keeping your previous decisions",
  generate:"Generate an image using the image model", insertArt:"Insert Markdown at the cursor",
  saveArt:"Save the image separately", talk:"Record a conversation message", send:"Send to this conversation",
  stopReading:"Stop manuscript playback", stopReply:"Stop reply playback",
  sync:"Scroll Editor and Preview together", web:"Allow web search for this message"
})) if ($(id)) $(id).title = hint;
for (const b of [...$("presets").children, ...$("tabs").children, ...$("bar").children])
  b.title = ({
    "↗ Link":"Add or edit a link (Ctrl+K)", Write:"Editor only", Edit:"Editor, Review and Prompt", Studio:"All four panels",
    Research:"Editor and Conversation", Proofread:"Open Editor beside the rendered Preview",
    Diff:"Compare with an earlier version or review AI suggestions", Preview:"Render Markdown without changing your layout",
    Images:"Generate and insert illustrations", B:"Bold", I:"Italic", "• List":"Bulleted list", "❝ Quote":"Block quote"
  })[b.textContent] || "Heading level " + b.textContent.slice(1);
switchThread(0);
tab(0);
// The trial never takes a writable file handle. Imported manuscripts are copies.
let lastPayload = null,
  db,
  revision = 0,
  ready = false,
  blocked = false,
  busy = false,
  pending = null,
  checkpoints = [],
  serial = 0;
// The current project stays at the legacy "draft" key. Inactive projects
// are written only on switch, in the same transaction as the active record.
let projectId = "original", projects = [{ id: projectId, name: "My project" }];
let sources = [], attached = new Set(), switching = false;
function currentProject() {
  return projects.find(p => p.id === projectId);
}
function refreshProject() {
  $("projectName").textContent = currentProject().name;
  $("projects").title = "Local projects · " + currentProject().name;
  $("sources").textContent = "Sources · " + sources.length;
  const strip = $("attached");
  strip.replaceChildren();
  strip.hidden = !attached.size;
  if (!strip.hidden) {
    add(strip, "small", "Next text request");
    for (const source of sources) if (attached.has(source.id))
      btn(strip, source.title + " ×", () => {
        attached.delete(source.id);
        refreshProject();
      }).title = "Remove from next request · " + source.title;
  }
}
function clearAttachments() {
  attached.clear();
  refreshProject();
}
function editSource(source, reply = "") {
  const p = dialog(source ? "Edit source" : "Add a source");
  const name = field(p, "Title", "sourceName", source?.title || "");
  const ref = field(p, "URL or citation (optional)", "sourceRef", source?.ref || "");
  const body = field(p, "Source text", "sourceBody", source?.body || reply, "area");
  body.placeholder = "Paste the research here…";
  const note = add(p, "small", "Saved locally in " + currentProject().name + ". No text is sent when you save.");
  const row = add(p, "div", "", "row");
  function save(use) {
    if (!name.value.trim() || !body.value.trim()) {
      note.textContent = "Please enter a title and source text.";
      return;
    }
    const record = source || { id: crypto.randomUUID() };
    Object.assign(record, {title:name.value.trim(), ref:ref.value.trim(), body:body.value});
    if (!source) sources.push(record);
    if (use) attached.add(record.id);
    else attached.delete(record.id);
    refreshProject();
    persist();
    if (use) $("modal").close();
    else sourceList();
  }
  btn(row, "Save source", () => save(false), "primary");
  btn(row, "Save and use next", () => save(true));
  btn(row, "Back", sourceList);
  name.focus();
}
function sourceList() {
  const p = dialog("Sources · " + currentProject().name);
  add(p, "p", "Sources stay outside the manuscript and exports. Choose which full texts to send with your next AI edit, report or chat. Image requests skip them.");
  btn(p, "＋ Add source", () => editSource(), "primary");
  for (const s of sources) {
    const item = add(p, "div", "", "sourceItem");
    const label = add(item, "label", "");
    const box = add(label, "input", "");
    box.type = "checkbox";
    box.checked = attached.has(s.id);
    box.onchange = () => {
      if (box.checked) attached.add(s.id);
      else attached.delete(s.id);
      refreshProject();
    };
    label.append(" " + s.title);
    const details = add(item, "details", "");
    add(details, "summary", "View · " + s.body.length.toLocaleString() + " characters");
    if (s.ref) add(details, "p", s.ref);
    add(details, "pre", s.body);
    btn(details, "Edit source", () => editSource(s));
    btn(details, "Remove source", () => {
      if (!confirm("Remove “" + s.title + "” from this project?")) return;
      sources = sources.filter(r => r !== s);
      attached.delete(s.id);
      refreshProject();
      persist();
      sourceList();
    });
  }
  if (sources.length) btn(p, "Done", () => $("modal").close());
}
$("sources").onclick = sourceList;
$("projects").onclick = () => {
  const p = dialog("Local projects");
  add(p, "p", "Each project has its own draft, versions, conversations and sources. Projects are stored on this device. Google Drive sync is not connected.");
  for (const project of projects) {
    const row = add(p, "div", "", "row projectItem");
    if (project.id === projectId) {
      add(row, "strong", project.name + " · current");
      btn(row, "Rename", () => naming("Rename project", project.name, name => {
        if (projects.some(other => other !== project && other.name === name))
          return tell("That project name is already in use.");
        project.name = name;
        refreshProject();
      }));
    } else btn(row, project.name, () => openProject(project));
  }
  btn(p, "＋ New project", () => naming("New local project", "", name =>
    openProject({id:crypto.randomUUID(), name}, true)), "primary");
};
function openProject(project, creating = false) {
  $("modal").close();
  if (creating && projects.some(p => p.name === project.name))
    return tell("That project name is already in use.");
  if (switching || blocked || !ready || job || recording || speech || playback)
    return tell("Finish any active request or playback and resolve any save warning before switching projects.");
  persist();
  switching = true;
  document.body.inert = true;
  function switchWhenSaved() {
    if (blocked) return finish("Could not switch projects. Check the save warning.");
    if (busy || pending) return setTimeout(switchWhenSaved, 30);
    busy = true;
    const previous = snapshot();
    let next;
    try {
      const tx = db.transaction("workspace", "readwrite", {durability:"strict"});
      const store = tx.objectStore("workspace");
      const head = store.get("draft");
      const incoming = store.get("project-" + project.id);
      incoming.onsuccess = () => {
        if (head.result?.revision !== revision || (!creating && !incoming.result)) {
          tx.abort();
          return;
        }
        next = creating ? {
          ...previous, baseline:null, comparisonIndex:-1, reviewOwn:false, text:"", draftName:"Untitled", mode:0, edits:[], pos:0,
          versions:[], checkpoints:[], threads:[{name:"Notes", draft:"", messages:[]}],
          current:0, view:0, scroll:0, instruction:"", artPrompt:"", separateArtPrompt:false,
          destination:"edit", sources:[], links:{}, config:{assets:{},note:""}, preset:"Studio", shown:"0123"
        } : incoming.result;
        next.config = {...config, assets:next.config.assets, note:next.config.note};
        next.projectId = project.id;
        next.projects = creating ? [...projects, project] : projects;
        next.theme = previous.theme;
        store.put(previous, "project-" + projectId);
        store.delete("project-" + project.id);
        store.put({payload:JSON.stringify(next), revision:revision+1}, "draft");
      };
      tx.onabort = () => finish("Project switch failed. Your current project is still open. Check for another Studio window.");
      tx.oncomplete = () => {
        revision++;
        invalidateDraft();
        stack = [];
        max = -1;
        ed.setSelectionRange(0,0);
        loadWorkspace(next);
        rebuild(next.activePrompt);
        lastPayload = JSON.stringify(snapshot());
        finish("Opened " + project.name);
      };
    } catch { finish("Unable to open the project. Local storage is unavailable."); }
  }
  function finish(message) {
    busy = false;
    switching = false;
    document.body.inert = false;
    tell(message);
  }
  switchWhenSaved();
}
refreshProject();

function indicator(message, error = false) {
  $("state").classList.toggle("warning", error);
  $("state").textContent = message;
  $("state").style.color = error ? "#ffcd85" : "#b0e8d8";
}
function snapshot() {
  threads[current].draft = $("ask").value;
  return {
    text,
    draftName,
    projectId, projects, sources, links,
    baseline, comparisonIndex, liveComparison, reviewOwn,
    mode,
    edits,
    pos,
    versions,
    checkpoints,
    threads,
    current,
    preset,
    shown,
    dims,
    view,
    destination: $("destination").value,
    level: $("level").selectedIndex,
    scroll: ed.scrollTop,
    theme: document.body.classList.contains("night"),
    format: !$("bar").hidden,
    config,
    activePrompt: execute.textContent,
    language: $("lang").value,
    instruction: $("instruction").value,
    artPrompt: $("artPrompt").value,
    separateArtPrompt,
  };
}
function persist() {
  if (!ready || blocked || switching) return;
  const next = JSON.stringify(snapshot());
  if (next === lastPayload) return;
  pending = lastPayload = next;
  indicator("Saving…");
  flush();
}
function flush() {
  if (busy || !pending || blocked) return;
  busy = true;
  let payload = pending;
  pending = null;
  try {
    const tx = db.transaction("workspace", "readwrite", {
      durability: "strict",
    });
    const store = tx.objectStore("workspace"),
      read = store.get("draft");
    let conflict = false;
    read.onsuccess = () => {
      if ((read.result?.revision ?? 0) !== revision) {
        conflict = true;
        store.put(
          { payload, revision, conflict: true },
          "conflict-" + crypto.randomUUID(),
        );
      } else store.put({ payload, revision: revision + 1 }, "draft");
    };
    tx.oncomplete = () => {
      busy = false;
      if (conflict) {
        blocked = true;
        indicator("Conflict · export your copy", true);
        tell(
          "A newer tab saved first. Autosave paused. Export your copy before reloading.",
        );
        return;
      }
      revision++;
      if (pending) flush();
      else indicator("Saved locally");
    };
    tx.onabort = failed;
  } catch {
    failed();
  }
  function failed() {
    busy = false;
    blocked = true;
    indicator("Save failed · export now", true);
  }
}
window.addEventListener("beforeunload", (e) => {
  if (ready && (pending || busy || switching || blocked)) {
    e.preventDefault();
    e.returnValue = true;
  }
});
function checkpoint(name) {
  checkpoints.push({
    name,
    text,
    draftName,
    time: Date.now(),
    edits: structuredClone(edits),
    mode,
  });
  checkpoints = checkpoints.slice(-20);
}
function restore(v) {
  $("includeFeedback").checked = false;
  checkpoint("Before restore");
  remember();
  if (v.draftName && v.draftName !== draftName) {
    invalidateDraft();
    titleDraft(v.draftName);
    freshThread(v.draftName);
  }
  text = v.text;
  edits = structuredClone(v.edits || []);
  mode = v.mode ?? 0;
  pos = 0;
  versions.push({
    name: "Restored " + v.name,
    text,
    draftName,
    time: Date.now(),
  });
  resetComparison(versions.length - 1);
  paint();
  $("modal").close();
  persist();
}
function naming(title, defaultText, callback) {
  let p = dialog(title),
    f = add(p, "form", ""),
    i = add(f, "input", "");
  i.required = true;
  i.value = defaultText;
  i.maxLength = 120;
  add(f, "button", "Save", "primary");
  f.onsubmit = (e) => {
    e.preventDefault();
    if (i.value.trim()) {
      $("modal").close();
      callback(i.value.trim());
      persist();
    }
  };
  i.select();
}
$("plus").onclick = () =>
  naming("New conversation", "Discussion " + (threads.length + 1), (name) => {
    threads.push({ name, draft: "", messages: [] });
    switchThread(threads.length - 1);
  });
$("save").onclick = () =>
  naming("Name this version", "Draft " + (versions.length + 1), (name) => {
    checkpoint("Before commit");
    versions.push({ name, text, draftName, time: Date.now() });
    resetComparison(versions.length - 1);
    liveComparison = true;
    remember();
    edits = [];
    paint();
    tell("Version added to local history.");
  });
$("hist").onclick = () => {
  const p = dialog("Versions and recovery");
  compareHistory(p);
  function entry(v) {
    let box = add(p, "details", "");
    add(
      box,
      "summary",
      v.name + (v.time ? " · " + new Date(v.time).toLocaleString() : ""),
    );
    add(box, "pre", v.text);
    btn(box, "Restore as a new version", () => restore(v));
  }
  versions.slice().reverse().forEach(entry);
  add(p, "h3", "Automatic checkpoints · last 20");
  checkpoints.slice().reverse().forEach(entry);
  if (db) {
    let req = db.transaction("workspace").objectStore("workspace").getAll();
    req.onsuccess = () => {
      for (const r of req.result)
        if (r.conflict && (JSON.parse(r.payload).projectId || "original") === projectId)
          entry({
            name: "Conflicting draft",
            text: JSON.parse(r.payload).text,
          });
    };
  }
};
function download(name, content) {
  let a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([content], { type: "text/plain;charset=utf-8" }),
  );
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
$("export").onclick = () => download("Studio-draft.md", markdownForExport());
$("theme").onclick = () => {
  document.body.classList.toggle("night");
  persist();
};
$("import").onclick = () => {
  let p = dialog("Import a working copy");
  add(
    p,
    "p",
    "Choose a Markdown or text file. Optionally add its D&C commits.json. Studio keeps a local copy. Export your current work first if you need a separate file.",
  );
  function file(label, ext) {
    add(p, "p", label);
    let i = add(p, "input", "");
    i.type = "file";
    i.accept = ext;
    return i;
  }
  const nameInput = field(p, "Local draft name (optional)", "importTitle", "");
  const doc = file("Manuscript", ".md,.txt"),
    history = file("Optional version history", ".json"),
    error = add(p, "p", "");
  btn(
    p,
    "Import copy",
    async () => {
      const draft = doc.files[0],
        source = history.files[0],
        stamp = serial;
      try {
        if (!draft) throw Error("Choose a manuscript first.");
        const rawBody = (await draft.text()).replace(/\r\n?/g, "\n"),
          entries = source ? JSON.parse(await source.text()) : [];
        if (
          !Array.isArray(entries) ||
          entries.some((e) => typeof e?.content !== "string")
        )
          throw Error("Invalid D&C history. Draft unchanged.");
        if (stamp !== serial || !$("modal").open || !p.contains(doc)) return;
        const body = importLinks(rawBody);
        archiveWorkingDraft();
        invalidateDraft();
        titleDraft(
          nameInput.value.trim() || draft.name.replace(/\.(md|txt)$/i, ""),
        );

        stack = [];
        cancelVoice();
        versions.push(
          ...entries.map((e) => ({
            name: draftName + " · " + e.commitNumber,
            draftName,
            time: e.timestamp,
            text: e.content,
          })),
        );
        versions.push({
          name: draftName,
          draftName,
          text: body,
          time: Date.now(),
        });
        resetComparison(versions.length - 1);
        text = body;
        freshThread(draftName);
        reveal(0);
        $("modal").close();
        tab(1);
        persist();
        tell(
          "Imported a copy. Earlier versions remain in this trial’s history.",
        );
      } catch (e) {
        error.textContent = e.message;
      }
    },
    "primary",
  );
};
function loadWorkspace(s) {
  projectId = s.projectId || "original";
  projects = s.projects || [{id:projectId, name:"My project"}];
  links = s.links || {};
  sources = s.sources || [];
  clearAttachments();
  ({
    text,
    mode,
    edits,
    pos,
    versions,
    checkpoints,
    threads,
    preset,
    shown,
    dims,
    view,
  } = s);
  current = s.current;
  resetComparison(s.comparisonIndex ?? versions.findLastIndex(v => !v.draftName || v.draftName === s.draftName));
  baseline = s.baseline ?? null;
  liveComparison = s.liveComparison !== false;
  reviewOwn = Boolean(s.reviewOwn);
  titleDraft(
    s.draftName ||
      (s.text === sampleText
        ? "Bookshop · example"
        : "Recovered draft"),
  );
  if (!text) {
    edits = [];
    pos = 0;
    mode = 0;
  }

  if (s.config) Object.assign(config, s.config);
  else threads.forEach((t) => (t.demo = true));
  $("ask").value = threads[current].draft;
  if (s.activePrompt === "Sample edits") s.activePrompt = "Polish";
  if (Object.hasOwn(rules, s.activePrompt))
    selectPrompt(s.activePrompt);
  $("lang").value = s.language || "en-GB";
  $("instruction").value = s.instruction;
  $("level").selectedIndex = s.level;
  $("destination").value = ["report", "image"].includes(s.destination) ? s.destination : "edit";
  $("artPrompt").value = s.artPrompt || "";
  separateArtPrompt = Boolean(s.separateArtPrompt);
  toolbar(s.format);
  document.body.classList.toggle("night", s.theme);
  switchThread(current);
  layout();
  tab(view, false);
  ed.scrollTop = s.scroll;
}
function boot() {
  document.body.inert = true;
  function fail() {
    document.body.inert = false;
    blocked = true;
    indicator("Storage unavailable", true);
    tell("Autosave unavailable. Use Export to keep changes.");
  }
  try {
    const open = indexedDB.open("mindprints-studio-trial-v1", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("workspace");
    open.onerror = fail;
    open.onsuccess = () => {
      db = open.result;
      let r = db.transaction("workspace").objectStore("workspace").get("draft");
      r.onerror = fail;
      r.onsuccess = () => {
        try {
          if (r.result) {
            revision = r.result.revision;
            let s = JSON.parse(r.result.payload);
            loadWorkspace(s);
          }
          document.body.inert = false;
          ready = true;
          if (window.studioDev) restoreDevSession();
          resumeAI(
            r.result ? JSON.parse(r.result.payload).activePrompt : undefined,
          );
          if (revision) lastPayload = JSON.stringify(snapshot());
          indicator(revision ? "Saved locally" : "Local trial");
          if (!revision) persist();
        } catch {
          fail();
        }
      };
    };
  } catch {
    fail();
  }
}
for (let event of ["input", "change", "click", "lostpointercapture"])
  document.addEventListener(event, (e) => {
    if (e.target.type === "file" || e.target.closest("dialog")) return;
    serial++;
    persist();
  });
let scrollTimer;
ed.addEventListener("scroll", () => {
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(persist, 250);
});
function restoreDevSession() {
  const saved = sessionStorage.getItem("studio-dev-session");
  if (!saved) return;
  sessionStorage.removeItem("studio-dev-session");
  const state = JSON.parse(saved);
  if (state.revision !== revision) return;
  if (state.artPrompt !== $("artPrompt").value) {
    $("artPrompt").value = state.artPrompt || "";
    separateArtPrompt = Boolean($("artPrompt").value.trim());
  }
  updateImageControls();
  if (state.candidate) showArt(state.candidate);
  extras = state.extras;
  for (const [id, start, end] of state.selections) {
    const field = $(id);
    if (!(field instanceof HTMLTextAreaElement)) continue;
    if (id === state.focus) field.focus({ preventScroll: true });
    field.setSelectionRange(start, end);
  }
  counts();
}
if (window.studioDev) {
  document.querySelector("header strong i").textContent = "Dev";
  let retry, lastInput = 0;
  document.addEventListener("input", () => (lastInput = Date.now()));
  window.studioDev.onReload(function reloadWhenSaved() {
    clearTimeout(retry);
    if (blocked) return;
    if (
      !ready || switching || busy || pending || job || recording || speech || playback ||
      reader?.speaking || drag !== null || $("modal").open ||
      Date.now() - lastInput < 800
    ) {
      retry = setTimeout(reloadWhenSaved, 250);
      return;
    }
    persist();
    if (blocked || busy || pending) {
      retry = setTimeout(reloadWhenSaved, 250);
      return;
    }
    // Keep the intended AI scope even when focus is in the prompt panel.
    const selections = [ed, $("instruction"), $("ask"), $("artPrompt")].map(
      (field) => [field.id, field.selectionStart, field.selectionEnd],
    );
    try {
      sessionStorage.setItem("studio-dev-session", JSON.stringify({
        revision, selections, extras, focus: document.activeElement.id,
        artPrompt: $("artPrompt").value, candidate,
      }));
    } catch {
      tell("Automatic reload paused. Save your work before reloading manually.");
      return;
    }
    window.studioDev.reload();
  });
}
boot();
function compareHistory(p) {
  const options = [...versions, { name: "Current draft", text }];
  if (options.length < 2) return;
  const controls = add(p, "div", "", "row");
  const result = add(p, "div", "", "comparison");
  const selectors = ["Earlier version", "Later version"].map((label, i) => {
    const sel = add(controls, "select", "");
    sel.setAttribute("aria-label", label);
    options.forEach(
      (v, j) => (add(sel, "option", j + 1 + " · " + v.name).value = j),
    );
    sel.selectedIndex = options.length - 2 + i;
    return sel;
  });
  btn(controls, "Compare", () => {
    result.replaceChildren();
    const [a, b] = selectors.map((s) =>
      options[s.selectedIndex].text.split("\n"),
    );
    const differences = compareLines(a, b);
    if (!differences.length) {
      add(result, "p", "Identical text.");
      return;
    }
    for (let [kind, line] of differences) {
      add(
        result,
        kind === "old" ? "del" : "ins",
        (kind === "old" ? "− " : "+ ") + line,
      );
    }
  });
}
function compareLines(a, b) {
  let i = 0,
    x = a.length,
    y = b.length;
  while (i < x && i < y && a[i] === b[i]) i++;
  while (x > i && y > i && a[x - 1] === b[y - 1]) {
    x--;
    y--;
  }
  const out = [];
  let j = i;
  if ((x - i) * (y - i) > 1000000 || Math.max(x - i, y - i) > 5000) {
    for (; i < x; i++) out.push(["old", a[i]]);
    for (; j < y; j++) out.push(["new", b[j]]);
    return out;
  }
  const n = i;
  const lengths = Array.from(
    { length: x - n + 1 },
    () => new Uint32Array(y - n + 1),
  );
  for (let l = x - 1; l >= n; l--)
    for (let r = y - 1; r >= n; r--)
      lengths[l - n][r - n] =
        a[l] === b[r]
          ? 1 + lengths[l + 1 - n][r + 1 - n]
          : Math.max(lengths[l + 1 - n][r - n], lengths[l - n][r + 1 - n]);
  while (i < x || j < y) {
    if (i < x && j < y && a[i] === b[j]) {
      i++;
      j++;
    } else if (
      j === y ||
      (i < x && lengths[i + 1 - n][j - n] >= lengths[i - n][j + 1 - n])
    )
      out.push(["old", a[i++]]);
    else out.push(["new", b[j++]]);
  }
  return out;
}
