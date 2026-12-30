# Studio changelog

## Local proofreading · 30 December 2026

- Removed Expand notes, Check claims and Skeleton draft shortcuts and their preset instructions.
- Disabled the built-in spellchecker. Check text offers offline Hunspell dictionaries for British English, American English and Swedish, plus basic grammar rules. Added an English thesaurus library for future use.
- Added a compact corrections list, one-click decisions and bulk acceptance that respects earlier decisions. AI reviews also advance with one click.
- Close Studio Dev and run `npm ci` in the studio folder after pulling this update.

## Phrase links · 21 December 2026

- Ctrl+K and Link create, edit and remove Markdown reference links. Choose a URL from a project source or paste an address.
- Preview opens web links in the system browser. Markdown and ZIP export include definitions for used references. Read aloud skips the targets.
- AI replacement proposals that change the sequence of complete Studio link identifiers are rejected. Only one continuous selection can be linked at a time.

## Live comparison · 21 December 2026

- Diff compares the working text with a named version or a replaceable working snapshot. Use Set baseline, the version picker and the older and newer arrows without leaving Review. Live can be paused to read the earlier copy.
- Commit starts the next comparison from the saved text. Switching between My edits and AI suggestions preserves pending decisions.
- Both alternatives remain legible. In draft marks the current wording. Only removed text in a historical comparison is struck through.
- The Author-first and AI-first preference moved to AI settings and applies to future reviews.

## Projects, sources and review · 20 December 2026

- Existing work opens in My project. Rename it or create and switch between local projects. Each keeps a working draft, history, conversations, sources and inserted images. New draft stays in the same project. Google Drive sync is still pending.
- Sources accepts pasted text with a title and optional citation, or a conversation reply. Check sources for the next text operation only. No sources are attached by default. The project source list is excluded from publication exports.
- The save status occupies a fixed width. Finishing all review decisions clears the gold highlight, including after layout switches. Undo and revisiting decisions remain available.
- Tested with simulated model responses and a sample upgrade from the previous workspace format.

## Image prompts and playback · 19 December 2026

- Choose Images in Prompt and run an instruction once to open the result in Images. Pinned prompts can retain that destination. Image requests use the selection or the whole draft when nothing is selected.
- Opening Images alone copies the current instruction without calling a model. Separately edited image instructions remain in place until the writer chooses Use prompt or clears them. The image instruction is saved locally with the workspace.
- The author confirmed Read aloud is working on Windows.

## Review and prompts · 19 December 2026

- Diff follows the active change in Editor. Gold shows review focus independently of the blue manuscript selection. An insertion uses a caret. Block groups lines separated by blank lines. It does not rearrange sections.
- Click a wording to choose it. Double-click to choose and advance without wrapping past the last change. Keep the arrow buttons or use left and right when a review choice or arrow has focus.
- The prompt picker shows the chosen name and an arrow. The triangle beside Editor toggles Markdown tools. Updated Help and tooltips explain scope, layouts and shortcuts.
- Run prompt routes custom instructions to Diff or Conversation when connected. Pinned prompts copies the current instruction and result destination for editing before save.
- The three article shortcuts still run the corresponding built-in prompts, now with standard button styling. The local workspace remains independent of Drive.

## Activity and sound checks · 19 December 2026

- A coloured footer shows the running task, a spinner and elapsed seconds for model requests, transcription and speech preparation. Playback failures include the part, model and voice. A stalled playback start now times out after 15 seconds.
- AI settings includes Test speakers. It plays a short generated MP3 locally without sending a request. If silent, check the selected Windows output and application volume. If audible, try Read aloud on one sentence and check the footer for a provider or playback error.
- 34 tests passed in headless Chromium and Node, including native MP3 playback using a local tone and a simulated provider. The reported silent playback on Windows still needs confirmation.

## Hear the writing · 19 December 2026

- **Read aloud** sits beside the scope in Editor, including in Write mode. It reads selected passages in manuscript order or the entire draft when nothing is selected. **Listen to reply** reads the latest reply in Conversation.
- Both controls use the chosen OpenRouter speech model and voice. Studio removes common Markdown formatting from the speech copy and sends long readings in successive parts, preferring paragraph and sentence breaks. Pause, resume or stop playback without changing the manuscript, selection or undo history.
- Editing or switching drafts stops playback. Late responses are ignored. If a part fails, Studio identifies the part, model and voice and stops the queue.
- Verified with 33 passing browser and provider tests and one Electron reload test. A 10,567-character sample reached its final sentence in three requests. A short synthetic passage produced live OpenRouter audio in Electron. The long playback check reused that MP3 to exercise the queue without submitting a manuscript.

## Development branch reviewed 19 December 2026

- Local development supports a separate profile and delayed interface reloads. See [README.md](README.md) for startup, test commands and changes requiring restart.
- Voice settings list speech models, voices and transcription models. The author reports voice is working locally.
- Listen plays the last conversation message. Live playback takes the first 4,000 characters. Dictate transcribes a completed recording.
- Research appears in the local conversation. Include latest reply passes the latest eligible AI reply in the current thread to an edit while checked. This does not pin a report. See [ROADMAP.md](ROADMAP.md) for proposed changes.

## 0.2.1

- Added New draft and local draft naming. Fresh workspaces start blank. Previous writing stays in shared history.
- Moved Expand notes, Check claims and Skeleton draft above the panels and labelled the standard prompt menu.
- Clearing the editor discards pending insertions. New drafts invalidate outstanding edit requests.
- The packaged renderer and simulated provider suite passed 20 tests. Windows playback and live provider calls were outside that test run.
