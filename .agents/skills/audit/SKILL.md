---
name: audit
description: "Full baseline audit of the codebase, plugins, skills and connectors; updates docs/ai/STATE.md. Use for /audit."
---
# /audit

Audit this entire repository and update `docs/ai/STATE.md` with:
1. **Codebase & Architecture:** tech stack, folder structure, core modules. Read `docs/PROJECT_CONTEXT.md` for the documented state and check it against the real files.
2. **Plugins, Skills & Connectors:** all `.claude/`, `.claude-plugin/`, `.agents/`, `skills/*/SKILL.md`, and `.mcp.json` files.
3. **Completion Status:** tag every component as ✅ Fully Built, ⚠️ Partially Built / Untested, or ❌ Missing / Broken (with exact file paths).
4. **Gaps & Risks:** blockers or wiring issues.

Do not write code or `TASK.md`. Present a concise summary and 3 ranked recommendations for what to do next.
