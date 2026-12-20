# Studio roadmap

Working proposals, 19 December 2026. These are design notes for local development. Implement and test one workflow at a time.

## 1. Hear the writing (working on Windows, confirmed by the author)

Add Read aloud to Editor, visible in Write mode. Keep Conversation playback separate and label it Listen to reply. Use the chosen speech model and voice.

- Read selected passages in order or the whole draft by default. Display the scope before starting.
- Split long text at natural boundaries within provider limits. Test beyond 4,000 characters, including the final sentence. Do not speak Markdown punctuation unnecessarily.
- Offer pause, resume and stop. Stop on draft changes. Keep the text, selection and undo history intact. Show failures and avoid silently switching voices.

## 2. Keep and reuse research

20 December 2026 · Local projects, pasted sources, Save as source on replies and optional full-source attachments are implemented. The following refinements remain proposals.

Start with one existing long reply. Preserve the report and citations in place. Allow the author to choose Keep as research and give it a title. Show a short expandable summary in the thread with a way to reopen the full original.

- Give drafts stable IDs before associating reports with them. A rename must preserve references and two drafts with the same title must remain separate. Existing conversations need a manual way to associate earlier reports.
- Offer a Research tab in Review, accessible from Edit. Show the date, originating question, source links when supplied and the draft version or passage examined. Flag outdated scope. Treat missing citations explicitly.
- From the report or a selected excerpt choose Use in next edit. Show the named attachment and allow removal in Prompt. Send only the chosen material as reference, separately from the editable text. Clear it after a successful request or changing drafts. Avoid sending the latest reply twice.
- Test saving, restarting, having more conversation, then editing one paragraph using the earlier report. Confirm the next unrelated request excludes it. Saving alone must never add a report to the manuscript, Markdown export or subsequent prompts.

## 3. Dictate a prompt

Aim for words appearing as the author speaks. Check streaming support in the configured transcription path first. Keep an explicit recording indicator and an editable transcript. Stop ends dictation. Only Run prompt submits the instruction. Retain the current recording option for models that require completed audio. Test cancellation, errors and switching drafts.

## Small image editor (proposal)

Keep image adjustments inside Images. Offer crop, rotate and proportional resize on a copy before insertion. Preview the result, allow reset and keep the original file and earlier manuscript versions intact. Avoid a separate workspace.

## Later

Revisit project sync and conflicts, block-level review for structure and transitions, model choice and publication handoff after real writing sessions. Defer a fifth panel and automatic long-term context.
