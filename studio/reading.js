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

let playback = null;

function stopAudio(message) {
  const session = playback;
  if (!session) return;
  playback = null;
  if (job === session) {
    job = null;
    bridge.cancel();
  }
  session.audio?.pause();
  session.toggle.textContent = session.draft ? "Read aloud" : "Listen to reply";
  session.stop.hidden = true;
  if (message) tell(message);
}

function playbackStatus(session) {
  session.toggle.textContent = session.paused ? "Resume" : "Pause";
  const state = session.paused ? "Paused" : session.audio ? "Reading" : "Preparing";
  tell(state + " · " + session.scope + " · " + (session.index + 1) +
    " of " + session.chunks.length + " · " + session.voice);
}

function failReading(session, message) {
  if (playback !== session) return;
  stopAudio("Playback failed on part " + (session.index + 1) + " of " +
    session.chunks.length + " (" + session.model + " · " + session.voice + "). " + message);
}

async function playPart(session) {
  const audio = session.audio;
  const attempt = ++session.attempt;
  try {
    await audio.play();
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
  if (session.paused) session.audio.pause();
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
    return tell("Connect AI and choose a speech model and voice in AI settings.");
  if ((job && job !== playback) || recording || speech)
    return tell("Finish the current request or recording first.");
  const chunks = speechChunks(spokenText(source), config.tts);
  if (!chunks.length) return tell("No readable text in this scope.");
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
