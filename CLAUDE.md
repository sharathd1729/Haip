## GEMINI + CLAUDE WORKFLOW (owner, 25 Dec 2026)
Gemini does architecture, research, planning and verification; Claude Code is the developer. When `docs/ai/TASK.md` holds a task:
1. Read ONLY `docs/ai/TASK.md` and the files it lists; do not explore unrelated files.
2. Edit ONLY the listed files; no drive-by refactors or long explanations.
3. Use asset paths in `public/assets/` and match any prototype in `docs/ai/prototypes/`.
4. Run the task's verification command; report pass/fail and errors only.
5. If `TASK.md` lacked a path or was unclear, append a 1-line note to `docs/ai/EVOLUTION.md`.
6. Consult Gemini (`gemini -p "<prompt>"`) only when explicitly asked.
With no task in `TASK.md`, everything below applies. `docs/ai/` is git-ignored.

# HAIP — Claude Code Working Instructions
**Version**: 3.0 (rules-only) · **Owner**: Sharath D. · **Updated**: 25 Dec 2026 (Alembic head `240`)
**Reference docs**: docs/PROJECT_CONTEXT.md (full context, plain path) · HAIP_FULL_BUILD_PLAN.md · architecture-delta.md · docs/HAIP_Module_Audit_M0.md

**KEEP THE REFERENCE CURRENT — standing rule from the owner.** When a change adds or alters a module, migration, endpoint, Celery task, integration, LLM route, env var, test baseline or rule, update the matching section in docs/PROJECT_CONTEXT.md in the same commit (and the Alembic head above). If it and the code disagree, the code wins and it is a bug. Keep THIS file rules-only and under 150 lines.

## PRODUCT IN ONE LINE
HAIP is the AI intelligence and communication layer for Indian luxury hospitality — pre-call prep, post-call analysis, AI-drafted WhatsApp replies, unified lead record across every touchpoint.

## WHAT HAIP IS NOT
- Not a PMS (Hostaway/eZee remain source of truth) · not a softphone (agents take calls on personal mobile via IVR) · not a channel manager (we sync via Hostaway) · not a booking engine

## TECH STACK — LOCKED, DO NOT SUGGEST ALTERNATIVES

| Layer | Decision |
|---|---|
| Backend | Python 3.12 + FastAPI |
| Frontend | Next.js 16 App Router |
| Database | PostgreSQL 16 + pgvector + RLS |
| Queue | Celery + Redis (pinned together: celery 5.4.0, redis 5.2.1, kombu 5.6.2; kombu 5.7+ needs redis-py >= 6.4 and breaks the worker). Two prod workers (Phase 1 Step 3, 7 Nov): `worker` = `transcription,ai_scoring,whatsapp,call_ingest,default`; `worker_replies` (`haip_worker_replies`, concurrency 2, pool 2+1, queues `replies` + `personal` (Ask Yaad only); both workers read optional `backend/.env.workers` = `DATABASE_URL` on Supabase's transaction pooler :6543, api/beat stay on the session pooler, DEPLOY.md "Database connections") = guest replies only on `replies`: exact-name routes for `whatsapp.process_message`, `process_instagram_dm`, `tasks.concierge_draft`, `tasks.rewrite_draft`, `tasks.send_whatsapp`, `tasks.send_whatsapp_template` (campaigns send through `run_campaign`'s adapter, never this task), `send_instagram_dm`, `concierge.recover_missed_replies[_all_tenants]` (`tests/test_celery_task_routing.py` pins the set). Never route bulk work (campaigns, syncs, Studio) to `replies`; a deploy that skips `worker_replies` stops every guest reply. DB connection budget: DEPLOY.md "Database connections" (worst case 30 on the app role) |
| Storage | Cloudflare R2 through the S3 API (`AWS_*`, `S3_BUCKET_NAME`, `AWS_S3_ENDPOINT_URL`); app on one VPS, database on Supabase Postgres (see DEPLOY.md) |
| Transcription | Provider chosen by `TRANSCRIPTION_PROVIDER` or by which key is set (Sarvam, then Groq, then Deepgram, else local Whisper). **No runtime failover**: a failed call only retries the same provider (5×, backoff). Sarvam model = `SARVAM_STT_MODEL` (default `saaras:v3` translate job; `saaras:v4` = plain job in translate mode + `SARVAM_KEYTERMS`, opt-in after `scripts/compare_sarvam_models.py` on a real call); SDK `sarvamai==0.1.33` |
| LLM | Router pattern — see LLM routing table below |
| Auth | NextAuth.js + JWT (15m) + refresh token |
| IVR | Vobiz (Ratha) + Mcube (Jade, inbound only) — CallerDesk/Acefone adapters still exist in code, not active for any tenant |
| WhatsApp | Meta Cloud API via client's own WABA credentials |
| Region | AWS Mumbai ap-south-1 |

## WHERE THE DETAIL LIVES
Long reference (milestone history, shipped modules, LLM routing table, Leads360 data model, auth/IAM history, Dograh, Meta Ads, Operations, UI rules) is in docs/PROJECT_CONTEXT.md. It is NOT imported: read it only when the task touches that area (search it by heading or keyword), not every session.

## HARD RULES FROM THE REFERENCE (summary; the file has the why)
- LLM: always `get_llm(task)` from `backend/app/adapters/llm/`; never import a provider or hardcode `model=`. `_TASK_ROUTES` is the source of truth for routing. Never call an LLM inside a request handler.
- Stages: `pipeline_stages` is a per-tenant catalog; two stage code paths coexist in `inquiry_service.py` (`update_stage`/`_apply_stage` and `update_stage_by_id`/`_apply_stage_by_id`): anything hooking stage transitions must hook BOTH. Only `valid`-category stages count as leads.
- A lead = a guest with a usable phone (`guests.lead_identified_at`); never count DMs/conversations as leads.
- Alembic: one head (now `240`); a failed `alembic upgrade` that "logs success" means a swallowed earlier error: check `env.py`. `CREATE TABLE IF NOT EXISTS` never repairs an existing table.
- UI: build from `frontend/src/components/ui/kit/`; colours from tokens (`--haip-*`), no new hex, no AI-looking icons/emoji; phone first (375px, 44px tap targets); money in lakh/crore, times in the workspace timezone; first client render must equal the server's (no `localStorage`/`Date.now()` in render).
- Tests: run what the change needs (`cd backend && python scripts/select_tests.py`); frontend: `cd frontend && npx tsc --noEmit --skipLibCheck` + `npx vitest related <files> --run`. Product "today" = the workspace timezone, never the machine clock.
- Auth: custom JWT (not Supabase Auth); MFA enforced at login; module entitlement fails closed.

## IDENTITY ARCHITECTURE — CRITICAL
GID (HAIP Guest ID, a system UUID) is the canonical identity; phone is one signal among many and may never exist (Instagram-only guests are valid). Signals live in `guest_identities`; composite confidence >= 0.85 auto-merges. **The only place for GID resolution is `backend/app/services/identity_service.py`** (`add_signal`, `resolve_gid`, `merge_guests`, `get_confidence_score`); never in endpoints or other services. Weights: `CONFIDENCE_WEIGHTS` in `models/guest_identity.py`. See architecture-delta.md → MODIFICATION 1.

## CORE DATA THREAD — NEVER BREAK

```
Inquiry → Conversation → Booking → Stay → Revenue
```

Every entity must trace back through this thread.
Every table must have tenant_id.

## MULTI-TENANCY + WORKSPACE NEUTRALITY — NON-NEGOTIABLE

- Every table has tenant_id + RLS; every new table needs migration + RLS + tenant_id; weekly cross-tenant breach test; per-tenant KMS for credentials.
- **Neutrality (owner, 3 Dec 2026):** a request for ONE client builds the feature for every workspace, and that client's content
  (template text, wording, notes, samples, rules) goes ONLY into that client's workspace data. Code defaults are blank or neutral,
  never one client's words (Ratha's tolls line printed on every workspace's invoices until 222 made it `invoice_profile.invoice_note`). A client's
  template is private to its workspace; HAIP's catalogue is written neutral, never copied from a client's. Differences come from data (property
  type, settings), never tenant name. Finder: `backend/scripts/tenant_neutrality_scan.py`; booking templates: `wa_booking_pack.NEUTRAL`/`aliases`.

## FUTURE MODULES — ARCHITECT FOR, DO NOT BUILD

- Predictive (no-show / cancellation risk) · two-way Google Calendar sync of bookings (plan drafted, not built) · marketing channels beyond Meta ads (Google Ads, ROAS by other sources) · channel manager (direct, beyond Hostaway sync)
- Voice of Guest thematic analysis · multi-region tenancy · BYOK (customer-managed KMS) · white-label · vendor marketplace · travel agent portal

## FILE CREATION ORDER
Pydantic schema (`schemas/`) → SQLAlchemy model → Alembic migration with RLS → service → endpoint (`api/v1/endpoints/`) → Celery task (if async) → tests → hand-written frontend types → page/component.

## CODING RULES — ALWAYS

- Multi-tenant by default — every row has tenant_id
- API-first — no UI before backend contract is defined
- No hardcoded secrets — environment variables only
- Webhook idempotency — dedup every incoming webhook
- Fail loudly — no silent failures, log everything
- No new dependencies without justification in PR
- No refactors unless explicitly asked
- No new tables without migration + RLS + tenant_id
- Prompt version bump on every prompt content change
- **Never call LLM inline in a request handler** — use `generate_ai_summary` Celery task
- **One inquiry = one Leads360 card** — a guest with 2 inquiries = 2 cards in pipeline
- **`identity_service` is the only place for GID resolution** — never in endpoints or other services
- **Profile completeness uses active signal types only** — exclude FUTURE signals (`website_session_id`, `device_fingerprint`)

## PERFORMANCE REQUIREMENTS

- `GET /api/v1/leads` must respond in **< 200ms**
- Use `joinedload` for guest, inquiry, assigned_user — prevent N+1 on leads list
- Batch-fetch `guest_identities` for all guest_ids per page in one query
- Timeline capped at **50 entries** for V1; return `timeline_capped: true` in metadata
- AI summary reads from `inquiries.ai_summary` (DB) in all list and detail endpoints — no LLM calls

## TESTING REQUIREMENTS — EVERY PR

- New service function: 1 happy path + 1 tenant-isolation test
- New endpoint: 1 happy path + 1 forbidden (wrong role) + 1 cross-tenant
- New adapter: webhook signature verification + payload fixture test

## DEFINITION OF DONE — EVERY PR

- [ ] Tests added and green
- [ ] Alembic migration present if schema changed
- [ ] RLS policy added if table is tenant-scoped
- [ ] Audit event written if destructive or permission-sensitive
- [ ] Prompt version bumped if prompt content changed
- [ ] No new dependency without 1-line justification

## SECURITY — NON-NEGOTIABLE

- No bypass tokens (demo/owner-bypass removed)
  Fully removed from `frontend/src/lib/auth.ts` (Sept 2026): no hardcoded credentials, in any environment. Sign-in only succeeds if the backend accepts it. `backend/scripts/seed_ratha.py` reads `SEED_RATHA_PASSWORD` (refuses to run without it in production; generates a one-time random password in dev) -- still rotate passwords on any environment it previously ran against.
- No dev fallback encryption keys
- Per-tenant webhook secrets (not global shared secret)
- SSRF protection on all external URL fetches
- PII never logged in plaintext — hash phone numbers in logs (`_phone_token()`)
- Meta Graph tokens go in the `Authorization` header, never `?access_token=` (httpx error messages carry the full URL; one leaked into `automation_runs.detail`). Strip Meta's `paging.next` URLs with `adapters/meta_http.strip_token` before following them; log `meta_http.safe_error(exc)`, never `str(exc)`. debug_token keeps `input_token` in the query by Meta's design: never log that URL. Test: `tests/test_meta_token_not_in_urls.py`. Still on `?access_token=`: `refresh_instagram_token.py` (Instagram's refresh endpoint needs it), and `InstagramGraphAdapter` until `fix/ig-private-reply` merges.
- WhatsApp verify token uses `secrets.compare_digest` not `==`
- **Agent-added phone/email signals**: auto-write `Consent` row with `consent_source="agent_manual"`, `collected_by=user_id`, `collected_at=now`, `signal_type=type` (handled in `identity_service.add_signal()`)

**Settings › Security (4 Nov)** reads `GET /security/status` (owner/manager, `services/security_status.py`): storage + encryption from config (R2 when `AWS_S3_ENDPOINT_URL` is set = Cloudflare's own at-rest encryption, SSE-KMS only on real AWS S3, one KMS key per server, never per tenant), key names set/missing/not_used (Deepgram/Groq not used unless they are the transcription provider), session facts that code enforces (no lockout, no device limit, MFA only for users who turned it on). Never values.

## AVOID ALWAYS

- Phone as primary key or dedup key
- Direct LLM provider imports in services
- Shared webhook secrets across tenants; a global rate limit bypass for webhook endpoints
- Synchronous blocking operations in webhook handlers
- Building UI before backend contract
- Expanding scope on bug fix PRs

## PRICING (for reference)
Starter ₹3,999/mo · Growth ₹6,999/mo · Scale ₹9,999/mo · Enterprise ₹15,000+/mo.
Ratha: Growth tier free 6 months (design partner) · Jade: Growth tier ₹4,999/mo first 3 months
