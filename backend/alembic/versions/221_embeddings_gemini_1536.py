"""Knowledge search moves from NVIDIA to Gemini: embeddings/transcripts vector columns 2048 -> 1536 dims.

NVIDIA retired nemotron-3-embed-1b (HTTP 410 Gone) in early November 2026, so every knowledge search failed
("embedding_unavailable") for every tenant, and the owner dropped NVIDIA (docs/ai/REMOVE_NVIDIA_SPEC.md). Embeddings now
come from Gemini gemini-embedding-001 at 1536 dims (see app/adapters/llm/embeddings.py).

Vectors from the old model live in a different space and are meaningless next to Gemini's, so they are dropped, not cast.
Every knowledge entry goes back to 'pending' with its retry counter reset, so the beat sweep (knowledge.sweep_all_tenants /
embed_knowledge.py) re-indexes it against Gemini. This migration makes no API call itself.

1536 is under pgvector's 2000-dim index cap, but no ANN index is added: search filters by tenant and namespace, and an HNSW
index applies those filters after picking candidates, which can drop a small tenant's matches. A plain scan is fast at the
current size (a few hundred rows).

Idempotent: production runs create_all at startup, and a second run must not wipe vectors the sweep has rebuilt, so the
resize and reset happen only while the column is not yet 1536 wide. PostgreSQL only (SQLite tests build tables from models).

Revision ID: 221
Revises: 220
"""
from alembic import op

revision = "221"
down_revision = "220"
branch_labels = None
depends_on = None


def _resize(dims: int, reset_entries: bool) -> None:
    reset = (
        "UPDATE knowledge_entries SET embedding_status = 'pending', embedded_at = NULL, "
        "embedding_error = NULL, embedding_attempts = 0;"
        if reset_entries else ""
    )
    op.execute(f"""
        DO $$
        BEGIN
            IF (SELECT atttypmod FROM pg_attribute
                WHERE attrelid = 'embeddings'::regclass AND attname = 'embedding') <> {dims} THEN
                DROP INDEX IF EXISTS ix_embeddings_vec;
                ALTER TABLE embeddings ALTER COLUMN embedding TYPE vector({dims}) USING NULL;
                DELETE FROM embeddings WHERE embedding IS NULL;
                {reset}
            END IF;
            IF (SELECT atttypmod FROM pg_attribute
                WHERE attrelid = 'transcripts'::regclass AND attname = 'embedding') <> {dims} THEN
                ALTER TABLE transcripts ALTER COLUMN embedding TYPE vector({dims}) USING NULL;
            END IF;
        END
        $$;
    """)


def upgrade():
    if op.get_bind().dialect.name != "postgresql":
        return
    _resize(1536, reset_entries=True)


def downgrade():
    if op.get_bind().dialect.name != "postgresql":
        return
    _resize(2048, reset_entries=True)
