# Studio 0.1 · Isolated engineering trial

This directory runs independently of the D&C application. It contains the four-panel trial renderer and a separate Electron entry point. It does not import the production main process, access Drive or read production settings. The existing editor and AI services have not been migrated.

## Run

Download Studio-Trial.html and open it directly in a modern desktop Chromium browser. Keep the download in the same location and use the same browser profile. Alternatively, in this directory run `npm install` and `npm start` with Node 22 or newer. The Electron build uses a dedicated app-data directory and session partition. Browser and Electron workspaces are separate. Browser speech support varies and may use a network service. Electron trial permissions are disabled. Editing presets and conversation replies are simulated.

## Editor prompts

Use the arrow to choose a trial preset. Click its name to run it directly, even in Write mode. The choice is remembered independently of the free-form instruction. The four local examples stand in for the production pinned prompt library.

## Exercise recovery

1. Use the bookshop example. Accept the spelling correction, change a phrase by hand and switch review mode. Wait for Saved locally. Reload and verify the wording.
2. Commit a named version. Type a different ending. Click the history count, compare the two texts and restore the named version. Look under automatic checkpoints for the replaced ending.
3. Import a disposable content.md and optionally the corresponding .diff-commit/commits.json. Only text and historical content are imported. Images and folder settings are excluded.
4. Select a passage and Ctrl-drag another. Hover over the selection count and run Polish. Only matched phrases within the ranges should be offered.
5. Export the current text as Markdown before leaving the trial.

One local workspace holds all imported copies, history and conversations. State is stored in IndexedDB. This is not a backup. Browser storage clearing, private windows, file relocation and profile changes may lose access. Export saves only the current Markdown. Up to 20 automatic checkpoints are retained. The stale-tab check applies to tabs sharing a database. On conflict export your work before reloading. The trial does not handle cross-device conflicts. Large history comparisons fall back to showing the changed region.

## Test

Run `npm test` from this directory after installing dependencies. Tests use desktop Chrome or the Chromium executable specified by CHROME_PATH. Browser coverage includes simulated selection events, manual edits, page closure after confirmed persistence, non-destructive restoration, legacy import, stale tabs, version comparison and laptop-sized workspaces. This does not certify Windows Electron, power loss during a write, live provider requests or production migration.
