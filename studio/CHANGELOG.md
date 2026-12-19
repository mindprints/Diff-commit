# Studio changelog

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
