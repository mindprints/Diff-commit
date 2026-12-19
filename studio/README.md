# Studio 0.2.1 for Windows x64

This is an isolated, unsigned trial. Extract the whole ZIP to a fresh folder and run Studio.exe inside it. Keep the executable beside its resources and DLLs. You can run this alongside Diff & Commit. No installer or administrator access is required. No connection to Google Drive is made by Studio.

## Starting fresh

Export your existing draft before updating. Close Studio and keep the previous folder as a backup. Extract to the original location to retain the same app path. New draft saves the previous text in shared history, clears suggested edits and instructions, and starts a fresh conversation. Click the local draft name to rename it. A new workspace starts blank. The article actions above the panels become available once AI connects.

## First article

1. Save your notes in D&C as a historical version first. In Studio use Import to read a copy of the project's content.md or a .txt file. Its .diff-commit/commits.json is optional. Verify the last few lines. Name a version “Original notes” with Commit. You can also paste notes directly.
2. Click Connect AI. Enter an OpenRouter API key in Studio, choose Load available models and pick a text model. Click Save and connect. The key stays in memory unless you opt into Windows protected storage. Forget key removes Studio’s saved key. The model list comes from OpenRouter. Its presence does not guarantee availability for a particular request.
3. Put audience, tone and constraints in Author note. For example, “For non-specialists. Preserve dry humour. Flag gaps rather than inventing facts.” Notes are sent to the model but excluded from Markdown exports.
4. Clear selection for the whole manuscript, or select passages with Ctrl-drag. Expand notes generates a planning memo. Check claims requests web search, asks for conflicting statements and returns a report. Both appear in Conversation. Verify citations yourself. A model may skip search, return incomplete results or give an incorrect source. Results without provider citations are explicitly labelled.
5. Discuss the report in the lower right. Ask for a synthesis if useful. Include latest reply passes one specific reply as extra context on the next prompt while checked. Skeleton draft offers a single whole-draft alternative for the current scope. Review it before clicking All AI. Commit a new version if you want to keep it. The history count opens named versions and checkpoints.
6. Use the dropdown for common tasks and the lower-left box for custom edits. Custom edits request a replacement for each selected passage separately. This can cause several billable calls. Results begin in Author-first mode. Changing text while requests are in progress can invalidate the result. Use Cancel request to abandon a request. Cancellation cannot guarantee a refund.
7. Export downloads the working Markdown. ZIP includes images inserted through Studio. Do this regularly. Local autosave is not a cloud backup.

## Boundaries

- Practice mode uses sample editing rules and canned replies. Live operations send the selected passages or entire document and author note to OpenRouter and its providers. Conversation sends up to 12 prior messages from the active discussion. Web search may send details to a search service. Recheck the active conversation when changing manuscripts.
- Prompts allows pinned custom instructions and imports a JSON array with D&C name, systemInstruction, promptTask and pinned fields. Review the imported tasks before use. They default to editorial changes. This is not automatic migration of D&C preferences or API keys.
- Use Images to import or generate an illustration. Choose a compatible output model first. Insert at cursor adds a relative Markdown reference. ZIP bundles images inserted from this app. Plain Markdown import does not fetch external assets.
- With live AI, Dictate and Talk record up to 60 seconds for transcription. Stop submits the recording. Escape discards it while recording. Listen reads up to 4,000 characters. Speech models and voice name are editable in AI settings. Provider charges and compatibility vary. This is turn-based voice.
- The trial uses a single local workspace. Imports retain earlier versions, discussions, images and the last 20 checkpoints. The workspace is stored under the Windows application data directory mindprints-studio-trial, separate from production D&C. This version does not sync, publish, or send messages to readers. Text and history are not encrypted by the app. Preserve the same app path when updating and export first.

## Development

From this directory use npm install and npm start. npm test runs the Chromium scenarios and provider contract tests with simulated responses. Set CHROME_PATH to a Chromium executable or install desktop Chrome. Tests do not use a paid key. The distributed app bundles Electron 45.8.2, diff 8.0.4 and JSZip 3.10.1. The standalone HTML of 0.1 is superseded by this desktop package. Opening just this HTML will not provide the desktop bridge.
