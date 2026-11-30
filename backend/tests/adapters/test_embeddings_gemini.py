"""Knowledge-search embeddings on Gemini: the request asks for the right task type and size, vectors come back unit length and
in order, and every failure is an EmbeddingError (callers treat that as "knowledge unavailable", never as "no answer")."""
import asyncio
import math

import pytest

from app.adapters.llm import embeddings
from app.adapters.llm.embeddings import EMBED_DIM, EmbeddingError


@pytest.fixture
def calls(monkeypatch):
    seen = []

    async def _post(url, body, timeout):
        seen.append((url, body, timeout))
        return {"embeddings": [{"values": [3.0, 4.0] + [0.0] * (EMBED_DIM - 2)} for _ in body["requests"]]}

    monkeypatch.setattr(embeddings, "_api_key", lambda: "k")
    monkeypatch.setattr(embeddings, "_post", _post)
    return seen


def test_queries_and_passages_use_their_own_task_type_at_the_column_size(calls):
    asyncio.run(embeddings.embed_texts(["can we bring a dog"], "query"))
    asyncio.run(embeddings.embed_texts(["Pets are welcome."], "passage"))
    (q_url, q_body, _), (_, p_body, _) = calls
    assert q_url.endswith("/models/gemini-embedding-001:batchEmbedContents") and "key=" not in q_url
    assert q_body["requests"][0]["taskType"] == "RETRIEVAL_QUERY" and p_body["requests"][0]["taskType"] == "RETRIEVAL_DOCUMENT"
    assert q_body["requests"][0]["outputDimensionality"] == EMBED_DIM


def test_vectors_are_unit_length_and_batches_split_at_100(calls):
    vecs = asyncio.run(embeddings.embed_texts([f"t{i}" for i in range(150)], "passage"))
    assert len(vecs) == 150 and [len(b["requests"]) for _, b, _ in calls] == [100, 50]
    assert math.isclose(math.sqrt(sum(x * x for x in vecs[0])), 1.0) and vecs[0][:2] == [0.6, 0.8]


@pytest.mark.parametrize("answer", [
    {"embeddings": []},                                          # fewer vectors than texts: would mis-attach
    {"embeddings": [{"values": [1.0] * 2048}]},                  # old column size
])
def test_a_bad_answer_is_an_embedding_error(monkeypatch, answer):
    async def _post(url, body, timeout):
        return answer
    monkeypatch.setattr(embeddings, "_api_key", lambda: "k")
    monkeypatch.setattr(embeddings, "_post", _post)
    with pytest.raises(EmbeddingError):
        asyncio.run(embeddings.embed_texts(["x"], "query"))


def test_a_provider_failure_or_missing_key_is_an_embedding_error(monkeypatch):
    async def _post(url, body, timeout):
        raise EmbeddingError("HTTP 410: Gone")
    monkeypatch.setattr(embeddings, "_post", _post)
    monkeypatch.setattr(embeddings, "_api_key", lambda: "k")
    with pytest.raises(EmbeddingError, match="410"):
        asyncio.run(embeddings.embed_texts(["x"], "query"))
    monkeypatch.setattr(embeddings, "_api_key", lambda: "")
    with pytest.raises(EmbeddingError, match="GEMINI_API_KEY"):
        asyncio.run(embeddings.embed_texts(["x"], "query"))
