"""Measure the live embedding model's similarity scores, so knowledge_service.MIN_SCORE and PHRASING_MIN_SIMILARITY sit
on evidence. Run it once whenever the embedding model changes (app/adapters/llm/embeddings.py).

It only reads: one embedding call for a fixed set of guest questions and answers (demo text, no tenant data), then prints
the score bands and the two thresholds the knowledge service uses today. Nothing is saved.

What to look at:
  * match       a question and the answer to it                         -> must be ABOVE MIN_SCORE
  * near miss   a question and an answer on the same topic, not it      -> should be above MIN_SCORE (the reply still helps)
  * off topic   a question and an unrelated answer                      -> must be BELOW MIN_SCORE
  * phrasing    another way to ask, against its own answer              -> must be ABOVE PHRASING_MIN_SIMILARITY
Set MIN_SCORE between the off-topic top and the near-miss bottom, PHRASING_MIN_SIMILARITY under the phrasing bottom and
above the off-topic top.

Usage (inside the API container, where GEMINI_API_KEY is set):
    docker compose -f docker-compose.prod.yml exec -T api python3 scripts/measure_kb_scores.py
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.adapters.llm.embeddings import EMBED_DIM, EMBED_MODEL, embed_texts_sync  # noqa: E402
from app.services.knowledge_service import MIN_SCORE, PHRASING_MIN_SIMILARITY  # noqa: E402

ANSWERS = {
    "cancel": "Cancel 30 days or more before your trip for a full refund; 15 to 30 days before, half is refunded.",
    "pets": "Pets are welcome on board if you tell us when booking; please bring their bedding.",
    "checkin": "Check-in is at 12 noon and check-out is at 11 am.",
    "wifi": "The Wi-Fi network and password are on the card next to the door.",
    "kits": "Add a Culinary, Wellness or Adventure kit to any trip: dining setup, aromatherapy, or camping gear.",
    "washroom": "Rathaa has a private washroom with a shower, cleaned before every trip.",
}
MATCH = [("Can I get my money back if I cancel?", "cancel"), ("Can we bring our dog?", "pets"),
         ("What time can we check in?", "checkin"), ("What's the wifi password?", "wifi"),
         ("What add-on experiences do you have?", "kits"), ("Is there a toilet inside?", "washroom")]
NEAR = [("Can I change my trip dates?", "cancel"), ("Can we arrive early in the morning?", "checkin"),
        ("Do you have a TV or speakers?", "kits")]
OFF = [("Can we bring our dog?", "wifi"), ("What time can we check in?", "kits"), ("Is there a toilet inside?", "cancel"),
       ("What's the wifi password?", "pets"), ("Can I get my money back if I cancel?", "washroom")]
PHRASING = [("If I cancel, do I get a refund?", "cancel"), ("Are dogs allowed?", "pets"), ("When is check in?", "checkin")]


def cos(a, b):
    return sum(x * y for x, y in zip(a, b)) / (math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b)))


def main():
    keys = list(ANSWERS)
    docs = dict(zip(keys, embed_texts_sync([ANSWERS[k] for k in keys], "passage")))
    questions = sorted({q for group in (MATCH, NEAR, OFF, PHRASING) for q, _ in group})
    qv = dict(zip(questions, embed_texts_sync(questions, "query")))
    # Stored phrasings are indexed as passages next to their answer (knowledge_service), so they are compared passage to passage.
    pv = dict(zip([q for q, _ in PHRASING], embed_texts_sync([q for q, _ in PHRASING], "passage")))
    print(f"model {EMBED_MODEL}, {EMBED_DIM} dims")
    for name, group, vecs in (("match", MATCH, qv), ("near miss", NEAR, qv), ("off topic", OFF, qv), ("phrasing", PHRASING, pv)):
        scores = [round(cos(vecs[q], docs[k]), 3) for q, k in group]
        print(f"{name:10} min {min(scores):.3f}  max {max(scores):.3f}  {scores}")
    print(f"today: MIN_SCORE {MIN_SCORE}, PHRASING_MIN_SIMILARITY {PHRASING_MIN_SIMILARITY}")


if __name__ == "__main__":
    main()
