const test = require("node:test");
const assert = require("node:assert/strict");
const {run, synonyms} = require("./proof.cjs");
test("Offline dictionaries recognise British, US and Swedish spelling",async()=>{
  for (const [language,text,expected] of [
    ["en-GB","colour teh mispelled",["the","misspelled"]],
    ["en-US","color recieve",["receive"]],
    ["sv-SE","Stockholm svnska sjukdommar",["svenska","sjukdomar"]]
  ]) {
    const {found} = await run({text,language,kind:"spelling",ranges:[[0,text.length]]});
    assert.deepEqual(found.map(e=>e.v[1]),expected);
    for(const e of found) assert.equal(text.slice(e.start,e.start+e.v[0].length),e.v[0]);
  }
});
test("Ignore links, code, acronyms, unselected text and partial words", async()=>{
  const text = "teh https://example.net/teh [the][s1] `mispelled` AI \nrecieve mispelled";
  const {found} = await run({text,language:"en-GB",kind:"both",ranges:[[1,text.indexOf("recieve")],[text.lastIndexOf("mispelled"),text.length]]});
  assert.deepEqual(found.map(e=>e.v[0]),["mispelled"]);
});
test("The English thesaurus is available offline",()=>{
  assert.ok(synonyms("fast").includes("accelerated"));
});
