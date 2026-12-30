// Offline checking runs off the Electron UI thread. No network or AI bridge.
const { Worker, parentPort, workerData } = require("node:worker_threads");
const dictionaries = { "en-GB": "dictionary-en-gb", "en-US": "dictionary-en", "sv-SE": "dictionary-sv" };

async function check({ text, ranges, language, kind }) {
  if (typeof text !== "string" || !Object.hasOwn(dictionaries, language) ||
      !["spelling","grammar","both"].includes(kind) || !Array.isArray(ranges))
    throw Error("Invalid proofreading request.");
  let dictionary;
  if (kind !== "grammar") {
    const { aff, dic } = (await import(dictionaries[language])).default;
    const factory = await require("hunspell-asm").loadModule();
    dictionary = factory.create(factory.mountBuffer(aff), factory.mountBuffer(dic));
  }
  const found = [], cache = new Map();
  let unrecognised = 0;
  const inScope = (start,end) => ranges.some(([a,b]) => a <= start && end <= b);
  // Preserve UTF-16 offsets, including when a URL contains non-BMP characters.
  const plain = text.replace(/^```[^]*?^```[^\n]*|^~~~[^]*?^~~~[^\n]*|`[^`\n]*`|^\[[^\]\n]+\]:[^\n]*|\]\((?:[^()\n]|\([^()\n]*\))*\)|\]\[[^\]\n]*\]|(?:https?:\/\/|www\.)\S+|[^\s@]+@[^\s@]+|<[^>\n]+>/gmi,
    m => "#".repeat(m.length));
  function offer(start, original, alternatives, rule) {
    if (!inScope(start,start+original.length) || !alternatives.length) return;
    found.push({start, v:[original,alternatives[0]], alternatives, rule, choice:null});
  }
  let previous;
  for (const token of plain.matchAll(/[\p{L}\p{M}\d_]+(?:[’'][\p{L}\p{M}]+)*/gu)) {
    const word = token[0], lower = word.toLowerCase(), start = token.index;
    const last = previous;
    previous = {word,lower,end:start+word.length};
    if (!inScope(start,start+word.length) || /[\d_]/u.test(word)) continue;
    const joined = last && /^[ \t]+$/.test(plain.slice(last.end,start));
    if (kind !== "spelling" && joined && inScope(last.end-last.word.length,start+word.length)) {
      if (lower === last.lower && /^(the|a|an|in|of|to|on|for|and|och|att|en|ett|på|i|till)$/.test(lower)) {
        offer(last.end,text.slice(last.end,start+word.length),[""],"Repeated word");
        continue;
      }
      if (language !== "sv-SE") {
        const agreement = { "he are":"is","she are":"is","it are":"is","they is":"are","we is":"are",
          "you is":"are","i is":"am","they has":"have","we has":"have","he have":"has","she have":"has","it have":"has" };
        const fix = agreement[last.lower+" "+lower];
        if (fix) { offer(start,word,[fix],"Subject and verb"); continue; }
      }
    }
    if (!dictionary || word.length < 2 || word.length > 40 || /\p{Lu}/u.test(word.slice(1))) continue;
    const clean = word.replaceAll("’","'");
    if (!cache.has(clean)) {
      let options = null;
      if (!dictionary.spell(clean)) {
        options = dictionary.suggest(clean).slice(0,6);
        if (word[0] !== lower[0] && options.length && options[0][0] === options[0][0].toLowerCase())
          options = options.map(s => s[0].toUpperCase()+s.slice(1));
      }
      cache.set(clean,options);
    }
    const suggestions = cache.get(clean);
    if (!suggestions) continue;
    if (!suggestions.length) { unrecognised++; continue; }
    offer(start,word,suggestions,"Spelling");
  }
  return {found, unrecognised};
}

function synonyms(word) {
  if (!/^[a-z -]+$/i.test(word)) return [];
  const key = word.toLowerCase();
  const matches = require("thesaurus").find(key);
  return Array.isArray(matches) ? matches.filter(s => s !== key) : [];
}
function run(data) {
  return new Promise((resolve,reject) => {
    const worker = new Worker(__filename,{workerData:data});
    const timer = setTimeout(() => { worker.terminate(); reject(Error("Local check timed out. Select a smaller passage.")); },120000);
    worker.once("message",result => {
      clearTimeout(timer);
      worker.terminate();
      if (result.error) reject(Error(result.error));
      else resolve(result);
    });
    worker.once("error",err => { clearTimeout(timer); reject(err); });
    worker.once("exit",code => { clearTimeout(timer); if (code) reject(Error("Local checker stopped.")); });
  });
}
if (parentPort && workerData) check(workerData).then(
  result => parentPort.postMessage(result),
  error => parentPort.postMessage({error:error.message})
);
module.exports = {run, synonyms};
