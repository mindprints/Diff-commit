# Studio 0.2.1 for Windows x64

This is an isolated, unsigned trial. Extract the whole ZIP to a fresh folder and run Studio.exe inside it. Keep the executable beside its resources and DLLs. You can run this alongside Diff & Commit. No installer or administrator access is required. No connection to Google Drive is made by Studio.

## Starting fresh

Export your existing draft before updating. Close Studio and keep the previous folder as a backup. Extract to the original location to retain the same app path. New draft saves the previous text in the current project’s history, clears suggested edits and instructions, and starts a fresh conversation. Click the local draft name to rename it. A new workspace starts blank.

## Local projects and sources

Projects lets you rename the initial My project workspace, switch or start a separate project. Each project remembers its current draft, versions, conversations, inserted images, author note and sources. New draft keeps the project and starts a fresh conversation. The selected models and pinned prompts are shared across projects.

Choose Sources → Add source. Paste text, give it a title and optionally add a URL or citation. A URL is a label only. Save source stores the reference locally. Save as source under an AI reply opens the same form.

Check sources and click Done, or use Save and use next. The strip shows the titles selected for the next text operation. Click × to detach. Each selected source is sent in full to the model with that operation, once per requested passage for multi-passage edits. A request may incur charges even if it fails. Image and voice requests do not consume the selection. Starting another draft or switching projects clears it. Responses may contain source material and remain in chat history. Review them before sharing. Neither Markdown nor ZIP export includes the source library.

## Linking words and phrases

Select one continuous phrase and use Ctrl+K or Link on the Markdown toolbar. Paste an HTTP or HTTPS address or choose a saved source whose citation is a plain web address. Click within the phrase and press Ctrl+K to edit or remove the link.

Editor displays a compact Markdown reference such as `[Norbert Wiener][s1]`. Preview shows the clickable name and Read aloud speaks the name. Destinations stay in the local project. Export or ZIP includes the referenced addresses as definitions at the end of the Markdown file. Use Export to transfer working links outside Studio. Copying the Editor text alone omits those definitions. Linked addresses are part of the publication, while saved research text stays separate.

Restart Studio Dev after pulling this change so Electron can open web links in the default browser.

## Local proofreading

After pulling this update, close Studio Dev, run `npm ci` in the studio folder and restart Studio Dev.

Choose English UK, English US or Swedish at the top. In Edit, click Check text in Review. With no selection Studio checks the entire draft. Select one or more passages to limit the check. The Spelling and Grammar shortcuts in the Editor dropdown run the checks separately. These checks do not require a key or send text to a model. Custom AI editing instructions and Polish can send text to a model.

Hunspell offers spelling suggestions, including alternatives in a dropdown. Grammar checks currently cover repeated function words and a few English subject–verb agreement rules. Check names and technical terms before accepting a batch. Keep or Accept advances to the next undecided item. Accept all applies only the remaining suggestions. Undo reverses the last decision or batch. In AI review, click either wording once to choose and advance.

Studio disables the built-in Electron spellchecker. To stop Windows suggestions across applications on Windows 11, open Settings → Time & language → Typing and disable physical keyboard text suggestions and multilingual suggestions.

## Reviewing your own writing

Open Diff. If a proposal is open, select My edits to leave those decisions intact. Set baseline takes a local working snapshot, replacing any previous working snapshot. Type in Editor and see deletions in red and additions in green. Switch off Live to see the earlier wording alone. Step through project versions or choose one by name. This never restores an older draft or sends a request.

Commit saves the text currently in Editor, ends the current suggestion review and starts comparison from that named version. Only a named commit stays in version history when you replace the working snapshot. Checkpoints and restore remain available under the history count. If a comparison exceeds the live processing limit, Studio displays the earlier version with a notice.

AI settings controls how future reviews start. Author-first retains your text until you make a choice. AI-first immediately puts the proposed wording into Editor when a proposal arrives. The checkmark indicates the current wording.

## First article

1. Save your notes in D&C as a historical version first. In Studio use Import to read a copy of the project's content.md or a .txt file. Its .diff-commit/commits.json is optional. Verify the last few lines. Name a version “Original notes” with Commit. You can also paste notes directly.
2. Click Connect AI. Enter an OpenRouter API key in Studio, choose Load available models and pick a text model. Click Save and connect. The key stays in memory unless you opt into Windows protected storage. Forget key removes Studio’s saved key. The model list comes from OpenRouter. Its presence does not guarantee availability for a particular request.
3. Put audience, tone and constraints in Author note. For example, “For non-specialists. Preserve dry humour. Flag gaps rather than inventing facts.” Notes are sent to the model but excluded from Markdown exports.
4. Clear the selection for the whole manuscript, or select passages with Ctrl-drag. Request feedback in Conversation. Verify citations yourself when using web search.
5. Include latest reply passes one specific reply as extra context on the next prompt while checked. Commit a new version if you want to keep it. The history count opens named versions and checkpoints.
6. Use the dropdown for common tasks and the lower-left box for custom edits. Custom edits request a replacement for each selected passage separately. This can cause several billable calls. Reviews default to Author-first. Changing text while requests are in progress can invalidate the result. Use Cancel request to abandon a request. Cancellation cannot guarantee a refund.
7. Export downloads the working Markdown. ZIP includes images inserted through Studio. Do this regularly. Local autosave is not a cloud backup.

## Boundaries

- Practice mode uses sample editing rules and canned replies. Live operations send the selected passages or entire document and author note to OpenRouter and its providers. Conversation sends up to 12 prior messages from the active discussion. Web search may send details to a search service. Recheck the active conversation when changing manuscripts.
- Prompts allows pinned custom instructions and imports a JSON array with D&C name, systemInstruction, promptTask and pinned fields. Review the imported tasks before use. They default to editorial changes. This is not automatic migration of D&C preferences or API keys.
- Use Images to import or generate an illustration. Choose a compatible output model first. Insert at cursor adds a relative Markdown reference. ZIP bundles images inserted from this app. Plain Markdown import does not fetch external assets.
- In Editor, check the scope beside **Read aloud**. With live AI connected, it reads the selected passages in manuscript order, or the entire draft when nothing is selected. This works in Write mode. **Listen to reply** in Conversation reads the latest reply separately. Long readings send one part at a time to the speech provider. Pause and resume the current part, or choose **Stop** or press Escape. Editing the draft stops playback. A request already sent may still incur charges.
- With live AI, Dictate and Talk record up to 60 seconds for transcription. Stop submits the recording. Escape discards it while recording. **Send & speak after dictation** sends a Talk transcript to the writing model and reads its response.
- In **AI settings → Voice models and voice name**, Studio loads the OpenRouter speech and transcription lists separately. Both playback controls use the same MP3 speech model and voice. Choose the speech model first, then its voice. The default is ElevenLabs Flash v2.5 with George. Dictate and Talk default to Whisper Large V3. Save and connect applies the choices. Each operation uses the selected provider through OpenRouter and may incur charges.
- The trial supports local projects in the current Studio profile. Imports retain earlier versions, discussions, images and the last 20 checkpoints. The workspace is stored under the Windows application data directory mindprints-studio-trial, separate from production D&C. This version does not sync, publish, or send messages to readers. Text and history are not encrypted by the app. Preserve the same app path when updating and export first.

## Development

Use a separate checkout of `studio/isolated-trial`. Work in its `studio` folder. This requires Git and Node.js 22.12 or newer.

1. Double-click **Studio Dev.cmd** on Windows. The first launch installs dependencies. From a terminal, run `npm ci` once and then `npm run dev`.
2. Look for **Studio Dev** in the title bar. It uses its own profile in `%APPDATA%\mindprints-studio-dev`, including its own Windows-protected key if you choose to remember one. Import copies of manuscripts. Keep private files outside the checkout.
3. Use **Pull Studio.cmd** or `git pull --ff-only` for updates. Saving or pulling HTML, CSS, JavaScript or preload changes in this folder reloads the interface after autosave finishes, typing pauses, dialogs close and AI requests finish. The saved workspace returns. An interface reload resets the undo stack, so commit important versions first.
4. Restart Studio Dev after changes to `main.cjs` or `router.cjs`. For dependency changes, close Studio Dev and run `npm ci` before restarting. The existing `npm start` command opens the regular trial profile without the development watcher.

Run `npm test` for the Chromium scenarios and simulated provider tests. Set `CHROME_PATH` to a Chromium executable or install desktop Chrome. Run `npm run test:dev` for an Electron reload test in a disposable copy with a temporary profile. Neither test command uses a paid key.
