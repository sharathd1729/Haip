---
name: route
description: "Decide whether Gemini executes a request directly or delegates it to Claude Code via docs/ai/TASK.md. Use for /route <idea or task>."
---
# /route <request>

First read `docs/ai/STATE.md`, and `docs/PROJECT_CONTEXT.md` if the request touches an area it covers.

Evaluate the user's request (the text after `/route`):
1. Before prescribing a new test or delegating, inspect any existing test file(s) for that area (e.g. `_KNOWN_*` allowlists) and note exact line numbers/helpers.
2. Check whether it can be done safely by YOU using 0 Claude tokens (docs, configs, scripts, single-file edits, prototypes, research, or small exact mechanical fixes ≤ 3 files reusing existing helpers).
3. If YES: execute it directly now, then update `docs/ai/STATE.md`.
4. If NO (complex multi-file coding, debugging, or iterative test-and-fix loops): update `docs/ai/PRD.md`, write a surgical `docs/ai/TASK.md` for Claude Code (use the template already in that file: exact file paths, assets, acceptance criteria, verification command — e.g. `cd backend && .venv/bin/pytest ...`), and tell the user it is ready.
