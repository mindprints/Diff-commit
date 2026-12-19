const fs = require("node:fs");
const path = require("node:path");
function createRouter(directory, vault, request = fetch) {
  const keyFile = path.join(directory, "router-key.bin");
  let secret = "",
    controller;
  if (fs.existsSync(keyFile)) {
    try {
      secret = vault.decryptString(fs.readFileSync(keyFile));
    } catch {}
  }
  const cancel = () => controller?.abort();
  async function call(op, data = {}) {
    if (op === "status")
      return { connected: Boolean(secret), remembered: fs.existsSync(keyFile) };
    if (op === "forget") {
      cancel();
      secret = "";
      fs.rmSync(keyFile, { force: true });
      return true;
    }
    if (controller) throw Error("Finish or cancel the current request first.");
    const endpoint = {
      connect: "key",
      models: "models",
      chat: "chat/completions",
      speech: "audio/speech",
      transcribe: "audio/transcriptions",
    };
    if (!Object.hasOwn(endpoint, op)) throw Error("Unsupported request.");
    const token = op === "connect" ? data.key.trim() : secret;
    if (!token && op !== "models")
      throw Error("Enter your OpenRouter key in AI settings.");
    controller = new AbortController();
    const timer = setTimeout(cancel, 180000);
    try {
      const post = op !== "models" && op !== "connect";
      const res = await request(
        "https://openrouter.ai/api/v1/" + endpoint[op],
        {
          method: post ? "POST" : "GET",
          headers: {
            ...(token ? { Authorization: "Bearer " + token } : {}),
            "Content-Type": "application/json",
            "X-Title": "Studio editorial trial",
          },
          body: post ? JSON.stringify(data) : undefined,
          redirect: "error",
          signal: controller.signal,
        },
      );
      if (!res.ok)
        throw Error(
          "OpenRouter " +
            res.status +
            " · " +
            ({
              401: "Check your key.",
              402: "Check available credits.",
              429: "Rate limited. Try later.",
              400: "Check model, input and supported features.",
              404: "No compatible model route.",
            }[res.status] ||
              "Request failed. Check your model and connection."),
        );
      if (op === "speech")
        return Buffer.from(await res.arrayBuffer()).toString("base64");
      const result = await res.json();
      if (result.error) throw Error("Provider failed to complete the request.");
      if (op === "connect") {
        if (!result.data) throw Error("Key verification failed.");
        if (data.remember) {
          if (
            !vault.isEncryptionAvailable() ||
            (process.platform === "linux" &&
              vault.getSelectedStorageBackend?.() === "basic_text")
          )
            throw Error("Protected storage unavailable. Use session only.");
          fs.writeFileSync(keyFile, vault.encryptString(token), {
            mode: 0o600,
          });
        } else fs.rmSync(keyFile, { force: true });
        secret = token;
        return true;
      }
      if (op === "models")
        return result.data.map((m) => ({
          id: m.id,
          out: m.architecture?.output_modalities ?? [],
          input: m.architecture?.input_modalities ?? [],
        }));
      return result;
    } finally {
      clearTimeout(timer);
      controller = null;
    }
  }
  return { call, cancel };
}
module.exports = { createRouter };
