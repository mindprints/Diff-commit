// Only the speech copy is transformed. Keep the editor's offsets in Markdown.
function spokenText(markdown) {
  return markdown
    .replace(/\r\n?/g, "\n")
    .replace(/^ {0,3}(?:`{3,}|~{3,}).*$/gm, "")
    .replace(/^ {0,3}(?:[-*_][ \t]*){3,}$|^={3,}[ \t]*$/gm, "")
    .replace(/^[ \t]*(?:>[ \t]*)*(?:#{1,6}[ \t]+|(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/gm, "")
    .replace(/^\[[^\]\n]+\]:[ \t]+\S+.*$/gm, "")
    .replace(/!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "$1")
    .replace(/!?\[([^\]\n]+)\]\[[^\]\n]*\]/g, "$1")
    .replace(/\*+|`+|~~/g, "")
    .replace(/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Bound requests in UTF-8 bytes as well as characters. Prefer a paragraph
// or sentence break, then a clause or word. Never bisect a surrogate pair.
function speechChunks(prose, model) {
  // Conservative budgets for the default voice, Kokoro and other MP3 models.
  const limit = model.startsWith("elevenlabs/")
    ? 4000
    : model === "hexgrad/kokoro-82m" ? 450 : 1500;
  const chunks = [];
  let start = 0;
  while (start < prose.length) {
    let end = start, bytes = 0;
    while (end < prose.length) {
      const code = prose.codePointAt(end);
      bytes += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
      if (bytes > limit) break;
      end += code > 65535 ? 2 : 1;
    }
    if (end < prose.length) {
      const part = prose.slice(start, end);
      let cut = 0;
      for (const boundary of [
        /\n\n/g,
        /[.!?。！？][”’"')\]]*(?=\s)|\n/g,
        /[,;:](?=\s)/g,
        /\s/g,
      ]) {
        for (const m of part.matchAll(boundary)) cut = m.index + m[0].length;
        if (cut >= part.length / 2) break;
      }
      if (cut) end = start + cut;
    }
    const chunk = prose.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    start = end;
  }
  return chunks;
}

// Short generated 587 Hz tone for testing the same MP3 playback path offline.
const speakerTone = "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";
let playback = null;

function readingWarning(message) {
  tell(message);
  if (!job && !playback) activity("Cannot read aloud", "error");
}


function stopAudio(message) {
  const session = playback;
  if (!session) return;
  playback = null;
  if (job === session) {
    job = null;
    bridge.cancel();
  }
  clearTimeout(session.watchdog);
  activity();
  session.audio?.pause();
  session.toggle.textContent = session.draft ? "Read aloud" : "Listen to reply";
  session.stop.hidden = true;
  if (message) tell(message);
}

function playbackStatus(session) {
  session.toggle.textContent = session.paused ? "Resume" : "Pause";
  const state = session.paused ? "Paused" : session.audio ? "Reading" : "Preparing";
  activity(state, session.paused ? "paused" : session.audio ? "playing" : "busy");
  tell(session.scope + " · " + (session.index + 1) +
    " of " + session.chunks.length + " · " + session.voice);
}

function failReading(session, message) {
  if (playback !== session) return;
  stopAudio("Playback failed on part " + (session.index + 1) + " of " +
    session.chunks.length + " (" + session.model + " · " + session.voice + "). " + message);
  activity("Playback failed", "error");
}

async function playPart(session) {
  const audio = session.audio;
  const attempt = ++session.attempt;
  clearTimeout(session.watchdog);
  session.watchdog = setTimeout(() => {
    if (playback === session && !session.paused && attempt === session.attempt)
      failReading(session, "Audio did not start. Try Test speakers in AI settings.");
  }, 15000);
  try {
    await audio.play();
    if (attempt === session.attempt) clearTimeout(session.watchdog);
  } catch (error) {
    // Pausing and immediately resuming can reject the previous play promise.
    if (audio === session.audio && !session.paused && attempt === session.attempt)
      failReading(session, voiceError(error));
  }
}

function pauseOrResume() {
  const session = playback;
  session.paused = !session.paused;
  playbackStatus(session);
  if (!session.audio) return; // A pending response will observe the pause.
  if (session.paused) { clearTimeout(session.watchdog); session.audio.pause(); }
  else playPart(session);
}

async function loadPart(session) {
  job = session;
  playbackStatus(session);
  try {
    const data = await bridge.call("speech", {
      model: session.model,
      voice: session.voice,
      input: session.chunks[session.index],
      response_format: "mp3",
    });
    if (playback !== session) return;
    job = null;
    if (!data) throw Error("No audio returned.");
    const audio = new Audio("data:audio/mpeg;base64," + data);
    session.audio = audio;
    audio.onerror = () => {
      if (session.audio === audio) failReading(session, "Could not decode the audio.");
    };
    audio.onended = () => {
      if (playback !== session || session.audio !== audio) return;
      clearTimeout(session.watchdog);
      session.audio = null;
      if (++session.index === session.chunks.length) stopAudio("Reading complete.");
      else loadPart(session);
    };
    playbackStatus(session);
    if (!session.paused) await playPart(session);
  } catch (error) {
    if (job === session) job = null;
    failReading(session, voiceError(error));
  }
}

function readVoice(source, draft = false) {
  if (!active || !config.tts || !config.voice)
    return readingWarning("Connect AI and choose a speech model and voice in AI settings.");
  if ((job && job !== playback) || recording || speech)
    return readingWarning("Finish the current request or recording first.");
  const chunks = speechChunks(spokenText(source), config.tts);
  if (!chunks.length) return readingWarning("No readable text in this scope.");
  stopAudio();
  const session = {
    draft, chunks, index: 0, attempt: 0, paused: false,
    manuscript: text,
    model: config.tts,
    voice: config.voice,
    scope: draft ? $("scope").textContent : "Conversation reply",
    toggle: $(draft ? "readAloud" : "speak"),
    stop: $(draft ? "stopReading" : "stopReply"),
  };
  playback = session;
  session.stop.hidden = false;
  return loadPart(session);
}

