"""
get_llm(task) must actually route to the configured model -- regression
test for a bug where _build_adapter() computed the right (provider, model)
pair from _TASK_ROUTES but discarded `model` when constructing the
adapter, so every .complete() call without an explicit model= kwarg
silently used the adapter class's own hardcoded default instead of the
routed model. Discovered live: ask_haip_freeform_sql (Gemini since 17 Nov 2026; deep_reason is the example now) was routed to
nemotron-3-ultra-550b-a55b but every call actually ran on
llama-3.3-nemotron-super-49b-v1.5 (the NvidiaNIMAdapter class default).
"""
from unittest.mock import AsyncMock, patch

import pytest

from app.adapters.llm import get_llm, _TASK_ROUTES


@pytest.fixture(autouse=True)
def _no_ai_feature_gate(monkeypatch):
    """These tests exercise routing / metering / provider shapes with no workspace; the Settings > AI gate (which blocks a
    call without a tenant) is tested in tests/test_ai_features.py."""
    monkeypatch.setattr("app.services.ai_features.check_task", lambda tenant_id, task: None)


@pytest.mark.parametrize("task", list(_TASK_ROUTES.keys()))
def test_get_llm_binds_the_routed_model_as_default(task):
    provider, expected_model = _TASK_ROUTES[task]
    adapter = get_llm(task)
    assert adapter._default_model == expected_model, (
        f"get_llm({task!r}) routed to {expected_model!r} in _TASK_ROUTES "
        f"but the adapter's default_model is {adapter._default_model!r}"
    )


@pytest.mark.asyncio
async def test_complete_without_explicit_model_uses_the_routed_default():
    """End-to-end through the public get_llm() factory, not just checking
    the internal attribute -- confirms the routed model is what actually
    gets sent to the provider call when the caller omits model=."""
    with patch("app.core.config.settings.NVIDIA_API_KEY", "test-key"), \
         patch("openai.AsyncOpenAI") as mock_openai:
        mock_client = mock_openai.return_value
        mock_response = AsyncMock()
        mock_response.choices = [AsyncMock(finish_reason="stop", message=AsyncMock(content="ok", tool_calls=None))]
        mock_response.usage.total_tokens = 10
        mock_client.chat.completions.create = AsyncMock(return_value=mock_response)

        llm = get_llm("deep_reason")
        await llm.complete(system_prompt="sys", user_message="hi", max_tokens=50)

        call_kwargs = mock_client.chat.completions.create.call_args.kwargs
        assert call_kwargs["model"] == "nvidia/nemotron-3-ultra-550b-a55b"
        assert "extra_body" not in call_kwargs      # no reasoning setting for a model that is not on the low list


# Left NVIDIA NIM (HTTP 410 / gone from /v1/models). A route on one of these fails every call: never route here again.
_RETIRED_NIM_MODELS = {
    "openai/gpt-oss-20b", "mistralai/mistral-nemotron",                      # 2026-11-18
    "meta/llama-3.1-8b-instruct", "nvidia/llama-3.3-nemotron-super-49b-v1.5",  # 2026-08-26
    "mistralai/mistral-medium-3.5-128b",                                     # 2026-08-07
}


def test_no_route_points_at_a_retired_nvidia_model():
    retired = {task: model for task, (_provider, model) in _TASK_ROUTES.items() if model in _RETIRED_NIM_MODELS}
    assert not retired, f"routed to a model NVIDIA retired: {retired}"


@pytest.mark.asyncio
async def test_inkling_routes_ask_for_low_reasoning():
    """inkling-2-mini (every small/mid NVIDIA route since 2026-12-12) reasons until max_tokens unless told otherwise: on
    the call-analysis prompt it used all 4,096 tokens and never answered. The adapter must send reasoning_effort low."""
    from app.core.config import settings

    with patch.object(settings, "NVIDIA_API_KEY", "test-key"), patch.object(settings, "GEMINI_API_KEY", ""), \
         patch("openai.AsyncOpenAI") as mock_openai:
        mock_client = mock_openai.return_value
        mock_response = AsyncMock()
        mock_response.choices = [AsyncMock(finish_reason="stop", message=AsyncMock(content="ok", tool_calls=None))]
        mock_response.usage.total_tokens = 10
        mock_client.chat.completions.create = AsyncMock(return_value=mock_response)

        await get_llm("call_analysis").complete(system_prompt="sys", user_message="hi", max_tokens=50)

        call_kwargs = mock_client.chat.completions.create.call_args.kwargs
        assert call_kwargs["model"] == "thinkingmachines/inkling-2-mini"
        assert call_kwargs["extra_body"] == {"reasoning_effort": "low"}


def test_concierge_draft_routes_to_gemini():
    """concierge_draft runs on Gemini (moved off NVIDIA 2026-08-25 after nemotron-49b hung on certain guest replies; detoured to
    NVIDIA 2026-09-27 to 2026-10-16 while the Google billing balance was negative). gemini-3.6-flash, not flash-lite (truncated
    replies at confidence 0.9) or 2.5-flash (blocked for new-project API keys). Every other task stays on NVIDIA."""
    from app.adapters.llm.gemini import GeminiAdapter

    adapter = get_llm("concierge_draft").inner
    assert isinstance(adapter, GeminiAdapter)
    assert adapter._default_model == "gemini-3.6-flash"


@pytest.mark.asyncio
async def test_explicit_model_kwarg_still_overrides_the_routed_default():
    """Callers that already pass model= explicitly (existing call sites)
    must keep working exactly as before -- this fix only changes behavior
    for calls that previously relied on an unintentional fallback."""
    with patch("app.core.config.settings.NVIDIA_API_KEY", "test-key"), \
         patch("openai.AsyncOpenAI") as mock_openai:
        mock_client = mock_openai.return_value
        mock_response = AsyncMock()
        mock_response.choices = [AsyncMock(finish_reason="stop", message=AsyncMock(content="ok", tool_calls=None))]
        mock_response.usage.total_tokens = 10
        mock_client.chat.completions.create = AsyncMock(return_value=mock_response)

        llm = get_llm("deep_reason")
        await llm.complete(system_prompt="sys", user_message="hi", model="openai/gpt-oss-20b", max_tokens=50)

        call_kwargs = mock_client.chat.completions.create.call_args.kwargs
        assert call_kwargs["model"] == "openai/gpt-oss-20b"


def test_lead_stage_classify_routes_to_the_structured_output_tier(monkeypatch):
    """Lead autopilot's AI classifier (lead_autopilot_ai.py) returns JSON: inkling-2-mini on NVIDIA, never a
    prose-only model, and it retries on Gemini when NVIDIA errors (when a Gemini key is set)."""
    from app.adapters.llm import _GEMINI_FALLBACK_TASKS
    from app.adapters.llm.fallback import FallbackAdapter
    from app.core.config import settings

    assert _TASK_ROUTES["lead_stage_classify"] == ("nvidia", "thinkingmachines/inkling-2-mini")
    assert _GEMINI_FALLBACK_TASKS["lead_stage_classify"] == 45
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")
    adapter = get_llm("lead_stage_classify").inner
    assert isinstance(adapter, FallbackAdapter) and adapter._default_model == "thinkingmachines/inkling-2-mini"


def test_outcome_reason_routes_to_the_structured_output_tier_with_gemini_fallback(monkeypatch):
    """Why a lead was won / lost (lead_outcome.py): JSON with verbatim quotes, inkling-2-mini on NVIDIA + Gemini fallback."""
    from app.adapters.llm import _GEMINI_FALLBACK_TASKS
    from app.adapters.llm.fallback import FallbackAdapter
    from app.core.config import settings
    from app.core.prompt_versions import get_version

    assert _TASK_ROUTES["outcome_reason"] == ("nvidia", "thinkingmachines/inkling-2-mini")
    assert _GEMINI_FALLBACK_TASKS["outcome_reason"] == 45
    assert get_version("lead_outcome_reason") == "lead-outcome-reason-v1"
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")
    adapter = get_llm("outcome_reason").inner
    assert isinstance(adapter, FallbackAdapter) and adapter._default_model == "thinkingmachines/inkling-2-mini"


def test_analyst_brief_routes_to_the_structured_output_tier_with_gemini_fallback(monkeypatch):
    """The AI business analyst's brief (services/analyst/brief.py): JSON output from computed facts, inkling-2-mini on NVIDIA,
    retried once on Gemini (90 s budget) when a Gemini key is set."""
    from app.adapters.llm import _GEMINI_FALLBACK_TASKS
    from app.adapters.llm.fallback import FallbackAdapter
    from app.core.config import settings

    assert _TASK_ROUTES["analyst_brief"] == ("nvidia", "thinkingmachines/inkling-2-mini")
    assert _GEMINI_FALLBACK_TASKS["analyst_brief"] == 90
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")
    adapter = get_llm("analyst_brief").inner
    assert isinstance(adapter, FallbackAdapter) and adapter._default_model == "thinkingmachines/inkling-2-mini"


def test_analyst_followup_has_its_own_route_with_gemini_fallback(monkeypatch):
    """"Ask a follow-up" timed out in production on ask_haip_freeform_summary (no fallback, 60 s). It now has its own route:
    inkling-2-mini on NVIDIA for 40 s, then Gemini. The Ask HAIP summary route itself stays without a fallback (raw rows)."""
    from app.adapters.llm import _GEMINI_FALLBACK_TASKS
    from app.adapters.llm.fallback import FallbackAdapter
    from app.core.config import settings
    from app.core.prompt_versions import get_version

    assert _TASK_ROUTES["analyst_followup"] == ("nvidia", "thinkingmachines/inkling-2-mini")
    assert _GEMINI_FALLBACK_TASKS["analyst_followup"] == 40
    assert "ask_haip_freeform_summary" not in _GEMINI_FALLBACK_TASKS
    assert get_version("analyst_followup") == "analyst-followup-v2"
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")
    adapter = get_llm("analyst_followup").inner
    assert isinstance(adapter, FallbackAdapter) and adapter._default_model == "thinkingmachines/inkling-2-mini"


def test_chief_explain_routes_to_the_structured_output_tier_with_gemini_fallback(monkeypatch):
    """AI Executive explanations (services/chief/explain.py): grounded JSON from code-detected findings, inkling-2-mini on
    NVIDIA, then Gemini after 45 s when a Gemini key is set."""
    from app.adapters.llm import _GEMINI_FALLBACK_TASKS
    from app.adapters.llm.fallback import FallbackAdapter
    from app.core.config import settings
    from app.core.prompt_versions import get_version

    assert _TASK_ROUTES["chief_explain"] == ("nvidia", "thinkingmachines/inkling-2-mini")
    assert _GEMINI_FALLBACK_TASKS["chief_explain"] == 45
    assert get_version("chief_explain") == "chief-explain-v1"
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")
    adapter = get_llm("chief_explain").inner
    assert isinstance(adapter, FallbackAdapter) and adapter._default_model == "thinkingmachines/inkling-2-mini"


def test_staff_assistant_routes_to_the_mid_tier_with_gemini_fallback_and_honours_the_claude_switch(monkeypatch):
    """Staff questions on WhatsApp (ops_staff_assistant.py): inkling-2-mini on NVIDIA, one attempt (a staff member is waiting),
    then Gemini after 30 s; LLM_FORCE_PROVIDER=claude puts Claude first with this route as the fallback."""
    from unittest.mock import patch

    from app.adapters.llm import _GEMINI_FALLBACK_TASKS, _SINGLE_PRIMARY_ATTEMPT
    from app.adapters.llm.anthropic_claude import ClaudeAdapter
    from app.adapters.llm.fallback import FallbackAdapter
    from app.core.config import settings
    from app.core.prompt_versions import get_version

    assert _TASK_ROUTES["staff_assistant"] == ("nvidia", "thinkingmachines/inkling-2-mini")
    assert _GEMINI_FALLBACK_TASKS["staff_assistant"] == 30 and "staff_assistant" in _SINGLE_PRIMARY_ATTEMPT
    assert get_version("staff_assistant") == "staff-assistant-v1"
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")
    adapter = get_llm("staff_assistant").inner
    assert isinstance(adapter, FallbackAdapter) and adapter._default_model == "thinkingmachines/inkling-2-mini"
    with patch("app.core.config.settings.LLM_FORCE_PROVIDER", "claude"),          patch("app.core.config.settings.ANTHROPIC_API_KEY", "sk-ant-test-not-real"), patch("anthropic.AsyncAnthropic"):
        forced = get_llm("staff_assistant").inner
        assert isinstance(forced._primary, ClaudeAdapter) and forced._primary_timeout == 30


def test_every_marketing_studio_step_runs_on_gemini_with_room_to_think():
    """24 Oct 2026: on gpt-oss the studio's tool calls came back empty (thinking used the whole 3,000-token budget,
    finish_reason MAX_TOKENS, 0 output). Every studio step is on Gemini now, with budgets well above that."""
    from app.adapters.llm import _TASK_ROUTES
    from app.services.marketing_ai_service import MAX_TOKENS
    studio = [t for t in _TASK_ROUTES if t.startswith("marketing_")]
    small = {
        "marketing_tagging", "marketing_review_reply",
        # Moved to Flash-Lite 25 Dec 2026 (internal/grounded/draft-only, before 3.6 Flash doubles Jan 1).
        "marketing_audit", "marketing_review", "marketing_brand_dna", "marketing_insights", "marketing_deck",
    }
    assert studio and all(_TASK_ROUTES[t] == ("gemini", "gemini-3.6-flash") for t in studio if t not in small)
    assert all(_TASK_ROUTES[t] == ("gemini", "gemini-3.1-flash-lite") for t in small)
    assert all(MAX_TOKENS[t] >= 4000 for t in MAX_TOKENS)


def test_website_art_director_plans_on_flash_and_polishes_copy_on_flash_lite():
    """Owner rule (W2): planning (sitemap, wireframe, style) on Gemini 3.6 Flash; a one-slot copy tweak is a small task and
    runs on the low model. Both get output budgets that leave room for Gemini's thinking."""
    from app.adapters.llm import _TASK_ROUTES
    from app.services.marketing_ai_service import MAX_TOKENS
    assert _TASK_ROUTES["website_plan"] == ("gemini", "gemini-3.6-flash")
    assert _TASK_ROUTES["website_copy"] == ("gemini", "gemini-3.1-flash-lite")
    assert _TASK_ROUTES["website_change"] == ("gemini", "gemini-3.1-flash-lite")      # small task, low model
    assert MAX_TOKENS["website_plan"] >= 24000 and MAX_TOKENS["website_copy"] >= 4000


def test_sop_generate_routes_to_the_structured_output_tier_with_gemini_fallback(monkeypatch):
    """Get found SOP texts (services/sops/generate.py): inkling-2-mini on NVIDIA, Gemini fallback (60 s) when a key is set."""
    from app.adapters.llm import _GEMINI_FALLBACK_TASKS
    from app.adapters.llm.fallback import FallbackAdapter
    from app.core.config import settings
    from app.core.prompt_versions import get_version

    assert _TASK_ROUTES["sop_generate"] == ("nvidia", "thinkingmachines/inkling-2-mini")
    assert _GEMINI_FALLBACK_TASKS["sop_generate"] == 60
    assert get_version("sop_generate") == "sop-generate-v2"
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")
    adapter = get_llm("sop_generate").inner
    assert isinstance(adapter, FallbackAdapter) and adapter._default_model == "thinkingmachines/inkling-2-mini"


def test_seo_agency_routes_brief_to_the_low_model_and_outreach_to_the_content_model():
    """Website SEO agency (services/website_seo_roles.py): the analyst's short brief over code-computed numbers is a small
    task (Flash-Lite, Haiku under the Claude switch); outreach messages are drafts (3.6 Flash). Both versioned."""
    from app.adapters.llm import _CLAUDE_FAST_TASKS
    from app.core.prompt_versions import get_version
    from app.services.marketing_ai_service import MAX_TOKENS

    assert _TASK_ROUTES["seo_brief"] == ("gemini", "gemini-3.1-flash-lite")
    assert _TASK_ROUTES["seo_outreach"] == ("gemini", "gemini-3.6-flash")
    assert "seo_brief" in _CLAUDE_FAST_TASKS and "seo_outreach" not in _CLAUDE_FAST_TASKS
    assert get_version("seo_brief") == "seo-brief-v1" and get_version("seo_outreach") == "seo-outreach-v1"
    assert MAX_TOKENS["seo_brief"] >= 4000 and MAX_TOKENS["seo_outreach"] >= 4000


def test_yaad_never_routes_to_nvidia_even_on_fallback(monkeypatch):
    """Yaad (personal workspaces) never uses NVIDIA (owner, 15 Nov 2026): the call read and Ask Yaad run on Gemini 3.6
    Flash with Flash-Lite as the backup (Ask: one attempt, a person waits); the daily email paragraph on Flash-Lite;
    LLM_FORCE_PROVIDER=claude puts Claude first with that Gemini route as the fallback."""
    from unittest.mock import patch

    from app.adapters.llm import _GEMINI_FALLBACK_TASKS
    from app.adapters.llm.anthropic_claude import ClaudeAdapter
    from app.adapters.llm.fallback import FallbackAdapter
    from app.core.config import settings
    from app.services import personal_ask, personal_calls, personal_digest

    tasks = (personal_calls.LLM_TASK, personal_ask.LLM_TASK, personal_digest.LLM_TASK)
    assert tasks == ("personal_call", "personal_ask", "personal_digest")
    assert all(_TASK_ROUTES[t][0] == "gemini" for t in tasks)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")
    for task, timeout in (("personal_call", 90), ("personal_ask", 40)):
        adapter = get_llm(task).inner
        assert isinstance(adapter, FallbackAdapter) and _GEMINI_FALLBACK_TASKS[task] == timeout
        assert adapter._primary.provider == "gemini" and adapter._secondary.provider == "gemini"
        assert adapter._secondary._default_model == "gemini-3.1-flash-lite" and adapter._primary_attempts == 1
    assert get_llm("personal_digest").inner.provider == "gemini"
    with patch("app.core.config.settings.LLM_FORCE_PROVIDER", "claude"), \
         patch("app.core.config.settings.ANTHROPIC_API_KEY", "sk-ant-test-not-real"), patch("anthropic.AsyncAnthropic"):
        forced = get_llm("personal_ask").inner
        assert isinstance(forced._primary, ClaudeAdapter) and forced._secondary._primary.provider == "gemini"


def test_yaad_folder_sorting_routes_to_gemini_flash_lite():
    from app.services import personal_folders

    assert personal_folders.LLM_TASK == "personal_folder"
    assert _TASK_ROUTES["personal_folder"] == ("gemini", "gemini-3.1-flash-lite")


def test_ask_haip_query_writing_runs_on_gemini_with_flash_lite_behind_it(monkeypatch):
    """Owner, 17 Nov 2026: Ask HAIP's SQL is written by Gemini 3.6 Flash (like Ask Yaad), one attempt, then Flash-Lite. The
    summary of the rows stays on NVIDIA, so query results never go to Google."""
    from app.adapters.llm import _GEMINI_FALLBACK_TASKS
    from app.adapters.llm.fallback import FallbackAdapter
    from app.core.config import settings

    assert _TASK_ROUTES["ask_haip_freeform_sql"] == ("gemini", "gemini-3.6-flash")
    assert _TASK_ROUTES["ask_haip_freeform_summary"][0] == "nvidia"
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")
    adapter = get_llm("ask_haip_freeform_sql").inner
    assert isinstance(adapter, FallbackAdapter) and _GEMINI_FALLBACK_TASKS["ask_haip_freeform_sql"] == 40
    assert adapter._primary.provider == "gemini" and adapter._primary._default_model == "gemini-3.6-flash"
    assert adapter._secondary._default_model == "gemini-3.1-flash-lite" and adapter._primary_attempts == 1
