"""Text embedding adapter -- Google Gemini embeddings (knowledge base search).

Routing note: CLAUDE.md mandates all model access go through the adapter
layer, never a provider client imported into a service. Embeddings are not
part of `_TASK_ROUTES` (that dict maps chat tasks to chat models), so this
module is the embedding equivalent of `get_llm()` -- callers ask for
`embed_texts()` and never touch the provider.

Model: gemini-embedding-001 at 1536 dims (Matryoshka output, one of Google's
recommended sizes; below pgvector's 2000-dim index cap). It is an
*asymmetric* retrieval model: stored passages and search queries are embedded
with different task types (RETRIEVAL_DOCUMENT / RETRIEVAL_QUERY) or recall
degrades. Callers must say which they are producing -- there is deliberately
no default.

History: NVIDIA NIM's nv-embedqa-e5-v5 (1024 dims) hit end-of-life on
2026-08-25 and nemotron-3-embed-1b (2048 dims) followed in early November
2026 (HTTP 410 Gone), which left knowledge search dead for every tenant. The
owner then dropped NVIDIA (docs/ai/REMOVE_NVIDIA_SPEC.md, 22 Nov 2026), so
embeddings moved here first. Migration 221 resizes the columns and makes
every entry re-index. There is no second-provider fallback on purpose: a
vector from another model lives in a different space and cannot be compared
with the stored ones, so a fallback would return wrong matches, not no match.
"""

from __future__ import annotations

import asyncio
import math
import time
from typing import Literal, Sequence

import httpx
import structlog

from app.core.config import settings

log = structlog.get_logger()

_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"

EMBED_MODEL = "gemini-embedding-001"
EMBED_DIM = 1536
EMBED_PROVIDER = "gemini"

# batchEmbedContents accepts at most 100 requests per call.
_MAX_BATCH = 100
# The model takes 2,048 tokens; upstream chunking keeps inputs far below that. A hard character cap stops a pathological
# entry from erroring the whole batch (roughly 4 chars/token, with headroom).
_MAX_CHARS = 1800
# Public list price for gemini-embedding-001 input, USD per 1M tokens. The API returns no token count, so usage is estimated.
_USD_PER_M_TOKENS = 0.15

InputType = Literal["passage", "query"]
_TASK_TYPE = {"passage": "RETRIEVAL_DOCUMENT", "query": "RETRIEVAL_QUERY"}

QUERY_TIMEOUT_SECONDS = 8.0
PASSAGE_TIMEOUT_SECONDS = 30.0


class EmbeddingError(RuntimeError):
    """Raised when embeddings could not be produced. Callers are expected to
    mark their rows failed rather than silently storing a zero vector -- a
    zero vector is not 'no result', it is a vector that matches everything
    equally and quietly poisons retrieval."""


def _api_key() -> str:
    return settings.GEMINI_API_KEY


async def _post(url: str, body: dict, timeout: float) -> dict:
    """One HTTP call. The key goes in a header, never the URL (URLs end up in logged exception messages)."""
    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await client.post(url, json=body, headers={"x-goog-api-key": _api_key()})
        if resp.status_code != 200:
            raise EmbeddingError(f"HTTP {resp.status_code}: {resp.text[:500]}")
        return resp.json()


def _normalise(vec: list[float]) -> list[float]:
    # Google returns unit vectors only at the full 3072 dims; smaller Matryoshka outputs must be normalised by the caller.
    norm = math.sqrt(sum(x * x for x in vec))
    return [x / norm for x in vec] if norm else vec


async def embed_texts(texts: Sequence[str], input_type: InputType) -> list[list[float]]:
    """Embed a batch of texts. Returns one vector per input, order preserved.

    `input_type` must be "passage" when indexing stored content and "query"
    when embedding a user's search string.
    """
    if not texts:
        return []
    if not _api_key():
        raise EmbeddingError("No GEMINI_API_KEY set, so knowledge search cannot run. Set it in .env.")

    # A search query runs inside the reply path while the guest waits, so it gets a short bound; indexing runs in a background
    # task and gets longer. There is no silent retry: failing fast raises EmbeddingError, which callers already treat as
    # "knowledge unavailable" (the reply is drafted without it and says the team will confirm).
    timeout = QUERY_TIMEOUT_SECONDS if input_type == "query" else PASSAGE_TIMEOUT_SECONDS
    url = f"{_BASE_URL}/models/{EMBED_MODEL}:batchEmbedContents"
    cleaned = [(t or "").strip()[:_MAX_CHARS] or " " for t in texts]

    out: list[list[float]] = []
    started = time.monotonic()
    tokens = sum(len(t) for t in cleaned) // 4
    for start in range(0, len(cleaned), _MAX_BATCH):
        batch = cleaned[start:start + _MAX_BATCH]
        body = {"requests": [
            {"model": f"models/{EMBED_MODEL}", "content": {"parts": [{"text": t}]},
             "taskType": _TASK_TYPE[input_type], "outputDimensionality": EMBED_DIM}
            for t in batch
        ]}
        try:
            data = await _post(url, body, timeout)
        except Exception as exc:
            log.error("embed_batch_failed", error=str(exc)[:500], batch_size=len(batch), input_type=input_type, model=EMBED_MODEL)
            _meter(input_type, tokens, started, exc)
            if isinstance(exc, EmbeddingError):
                raise
            raise EmbeddingError(f"Embedding request failed: {exc}") from exc

        vectors = data.get("embeddings") or []
        # Responses are positional (one per request, same order); a short answer would attach vectors to the wrong entries.
        if len(vectors) != len(batch):
            exc = EmbeddingError(f"Asked for {len(batch)} embeddings, got {len(vectors)}")
            _meter(input_type, tokens, started, exc)
            raise exc
        for item in vectors:
            vec = list(item.get("values") or [])
            if len(vec) != EMBED_DIM:
                exc = EmbeddingError(
                    f"Expected {EMBED_DIM}-dim vectors from {EMBED_MODEL}, got {len(vec)}. "
                    "The embeddings/transcripts columns are sized per migration 221."
                )
                _meter(input_type, tokens, started, exc)
                raise exc
            out.append(_normalise(vec))

    _meter(input_type, tokens, started, None)
    return out


def _meter(input_type: str, tokens: int, started: float, exc: Exception | None) -> None:
    """One usage_events row (kind embedding_call) per embed_texts() call; tenant from the current llm_scope."""
    from app.adapters.llm.metered import record
    record("embedding_call", task=f"embed_{input_type}", provider=EMBED_PROVIDER, model=EMBED_MODEL, input_units=tokens,
           cost_usd=round(tokens * _USD_PER_M_TOKENS / 1e6, 6), latency_ms=int((time.monotonic() - started) * 1000),
           ok=exc is None, error_class=type(exc).__name__ if exc else None)


async def embed_one(text: str, input_type: InputType) -> list[float]:
    vecs = await embed_texts([text], input_type)
    if not vecs:
        raise EmbeddingError("Embedding returned no vectors")
    return vecs[0]


def embed_texts_sync(texts: Sequence[str], input_type: InputType) -> list[list[float]]:
    """Blocking wrapper for Celery tasks, which are sync functions."""
    return asyncio.run(embed_texts(texts, input_type))


def embed_one_sync(text: str, input_type: InputType) -> list[float]:
    return asyncio.run(embed_one(text, input_type))
