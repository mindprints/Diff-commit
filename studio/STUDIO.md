# Studio | Design agreement

Studio helps an author develop an argument, hear the prose and weigh alternatives while keeping control of every change. An AI draft can be useful for its structure even when the author keeps none of its sentences.

## Four working areas

| Area | Purpose | Usual interaction |
| --- | --- | --- |
| Editor, upper left | Write Markdown, select passages, run standard prompts | Keyboard |
| Review, upper right | Compare wording, inspect previews, choose or refine alternatives | Mouse |
| Prompt, lower left | Give a custom instruction and specify what accompanies it | Voice or keyboard |
| Conversation, lower right | Explore, challenge, research and discuss independently | Voice or keyboard |

Keep the four panels resizable. Preserve light and dark themes. Write mode must support checking the rhythm of a draft without opening a conversation. See [the roadmap](ROADMAP.md) for missing features.

## Rules for changes

- Act on the selected passages in manuscript order, including discontiguous selections. With no selection, use the whole draft. Keep the scope visible. Never silently widen a selection.
- Keep quick standard prompts in the Editor dropdown. Leave custom instructions editable in Prompt. Preserve pinned prompts.
- Keep the manuscript intact until the author accepts an edit. Reports and conversation belong outside the manuscript. A skeleton draft is a proposal.
- Distinguish saving information from sending it to a model. An author must be able to see what research will accompany an edit. Treat external material as unverified evidence.
- Autosave protects work. Named versions mark decisions. Keep recovery possible when changing drafts and guard against late replies and concurrent saves.

## Development

Use the isolated Studio development profile and copies of writing projects. See [README](README.md) for startup and tests. Protect the production Diff & Commit data. Keep manuscripts, research, recordings and keys out of Git.

Record agreed behaviour here, proposals and acceptance checks in [ROADMAP.md](ROADMAP.md), and verified changes in [CHANGELOG.md](CHANGELOG.md). Check the current branch before implementation.
