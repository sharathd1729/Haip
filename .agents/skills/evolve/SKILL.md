---
name: evolve
description: "Review the friction log and recent git history, then tighten GEMINI.md, CLAUDE.md and the skills to cut Claude token use. Use for /evolve."
---
# /evolve

Read `docs/ai/EVOLUTION.md` and run `git log -n 10 --oneline`.

Identify:
1. Any friction Claude Code hit because `TASK.md` was incomplete.
2. Any tasks sent to Claude Code that you should handle directly from now on.
3. Propose and apply concrete edits to `GEMINI.md`, `CLAUDE.md` (keep it rules-only and under 150 lines; move reference material to `docs/PROJECT_CONTEXT.md`, never delete project rules), or `.agents/skills/` to reduce Claude token usage. Clear resolved items from `docs/ai/EVOLUTION.md`.
