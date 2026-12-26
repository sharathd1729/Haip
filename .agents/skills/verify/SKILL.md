---
name: verify
description: "Verify Claude Code's git diff against TASK.md and the PRD, then update docs/ai/STATE.md. Use for /verify."
---
# /verify

Inspect the latest changes made by Claude Code: run `git status -s` and `git diff` in the project root.

Compare them against `docs/ai/TASK.md` and `docs/ai/PRD.md`:
1. Confirm whether every requirement is fully built or if anything is missing or broken.
2. On pass, reset `docs/ai/TASK.md` to the blank template so a fresh Claude Code session never re-executes a finished task.
3. Update `docs/ai/STATE.md` with the new verified status.
4. If the change adds or alters a module, migration, endpoint, task, integration, route, env var or rule, check that `docs/PROJECT_CONTEXT.md` was updated in the same change; if not, say so (or update it).
5. Tell the user the next highest-value step from `docs/ai/ROADMAP.md`.
