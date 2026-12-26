"""Escalation policy — messages the AI must never answer on its own.

Some guest messages are commercial or reputational commitments in disguise.
"I want a refund", "I'll be taking this further legally", "put me through to
a manager" -- an autonomous reply to any of those can cost far more than the
feature is worth, and `complaint` was previously a recognised intent that
received no special handling whatsoever.

A match here does three things (in concierge_draft):
  - forces the draft to human review, so it can never auto-send
  - alerts the team, because these are time-sensitive
  - is recorded on the draft's log line for later audit

Deliberately keyword-based rather than model-based: this is the backstop
that has to hold when the model misjudges tone, so it must not depend on
the same model's judgement. False positives here are cheap (an agent reads
one extra message); false negatives are expensive.
"""

from __future__ import annotations

import re
from typing import Iterable, Optional

# Grouped for readability and so the log line can say *why* it escalated.
DEFAULT_ESCALATION_KEYWORDS: dict[str, tuple[str, ...]] = {
    "refund_billing": (
        "refund", "money back", "chargeback", "charge back", "overcharged",
        "double charged", "wrong amount", "billing error", "dispute the charge",
        "unauthorised charge", "unauthorized charge",
    ),
    "legal": (
        "legal action", "lawyer", "advocate", "sue", "court", "consumer forum",
        "consumer court", "police", "fir", "defamation", "notice",
    ),
    "cancellation": (
        "cancel my booking", "cancel the booking", "cancel my stay",
        "cancel my reservation", "want to cancel", "need to cancel",
        "cancelling", "canceling",
    ),
    "complaint": (
        "unacceptable", "disgusting", "filthy", "worst experience", "terrible experience",
        "very disappointed", "extremely disappointed", "horrible", "pathetic",
        "cheated", "scam", "fraud", "misleading", "false advertising",
        "never coming back", "ruined our", "spoiled our",
    ),
    # NOTE: bare "manager"/"supervisor"/"owner" are handled by
    # _REQUEST_PATTERNS below, not here -- as plain keywords they fired on
    # ordinary questions like "do you have a manager on site 24/7?".
    "human_request": (
        "speak to a human", "talk to a human", "real person", "speak to someone",
        "escalate", "complaint number", "customer care", "who am i speaking",
    ),
    "safety_medical": (
        "ambulance", "hospital", "injured", "injury", "accident", "emergency",
        "fire", "theft", "stolen", "harassment", "unsafe", "assault",
    ),
    "review_threat": (
        "google review", "tripadvisor", "social media", "post about this",
        "expose", "viral", "twitter", "instagram post about",
    ),
}

# Words whose plain meaning is fine in this business and which would
# otherwise fire constantly. Checked as whole phrases before escalating.
_BENIGN_CONTEXTS = (
    "cancellation policy",   # asking about the policy is a normal FAQ
    "free cancellation",
    "cancel anytime",
    "no cancellation",
)


def _compile(keywords: Iterable[str]) -> list[tuple[str, re.Pattern]]:
    out = []
    for kw in keywords:
        kw = (kw or "").strip().lower()
        if not kw:
            continue
        # Word-boundary match so "fir" doesn't fire inside "first" and
        # "sue" doesn't fire inside "issue".
        out.append((kw, re.compile(rf"(?<!\w){re.escape(kw)}(?!\w)", re.IGNORECASE)))
    return out


_DEFAULT_COMPILED: list[tuple[str, str, re.Pattern]] = [
    (category, kw, pat)
    for category, kws in DEFAULT_ESCALATION_KEYWORDS.items()
    for kw, pat in _compile(kws)
]

# Cases where the escalating signal is the *request*, not the noun. Asking
# whether a manager exists on site is a normal pre-booking question; asking
# to be put through to one is not.
_REQUEST_PATTERNS: list[tuple[str, str, re.Pattern]] = [
    ("human_request", "ask for manager", re.compile(
        r"\b(?:speak|talk|connect|put me through|transfer|refer|get me|need|want|call)\b"
        r"[^.?!]{0,40}?\b(?:manager|supervisor|owner|senior|higher authority)\b",
        re.IGNORECASE,
    )),
    ("human_request", "ask for manager (imperative)", re.compile(
        r"\b(?:your|the)\s+(?:manager|supervisor)\b\s*(?:please|now|asap)\b"
        r"|\b(?:manager|supervisor)\s+please\b",
        re.IGNORECASE,
    )),
]


def detect_escalation(text: str, extra_keywords: Optional[Iterable[str]] = None) -> Optional[dict]:
    """Return {category, keyword} for the first escalation trigger, else None."""
    if not text or not text.strip():
        return None

    lowered = text.lower()

    # Strip benign phrases first so "what's your cancellation policy?" is not
    # treated as a cancellation request.
    scrubbed = lowered
    for phrase in _BENIGN_CONTEXTS:
        scrubbed = scrubbed.replace(phrase, " ")

    for category, keyword, pattern in _DEFAULT_COMPILED:
        if pattern.search(scrubbed):
            return {"category": category, "keyword": keyword}

    for category, keyword, pattern in _REQUEST_PATTERNS:
        if pattern.search(scrubbed):
            return {"category": category, "keyword": keyword}

    for keyword, pattern in _compile(extra_keywords or []):
        if pattern.search(scrubbed):
            return {"category": "tenant_custom", "keyword": keyword}

    return None


# ── Safety words (services/safety_watch.py) ──────────────────────────────────
# A SEPARATE list from DEFAULT_ESCALATION_KEYWORDS, on purpose: that one also holds the AI's reply, and "is smoke allowed?"
# must still be answered. Words here ring people, so each is matched whole, after the harmless uses are taken out.
_SAFETY_HARMLESS = re.compile(
    r"\b(?:bon|camp) ?fires?\b"
    r"|\bfire ?(?:pits?|places?|side|wood|works?|fly|flies|crackers?|extinguishers?|safety|exits?|tv|sticks?|shows?|dance)\b"
    r"|\b(?:light|lit|start|arrange|make|set up)(?: up)?(?: the| a)? fire\b|\bfire (?:be )?arrange(?:d|ment)\b"
    r"|\b(?:that'?s|this is|pure|straight|looks?|absolute) fire\b|\bfire (?:reels?|videos?|content|posts?|pics?|edit)\b"
    r"|\bemergency (?:contacts?|numbers?|phone|exits?|kits?|lights?|bookings?|trips?|travel|leave|work)\b"
    r"|\bin case of (?:an? |any )?emergenc(?:y|ies)\b|\bfor emergencies\b"
    r"|\b(?:can|could|may|shall|want to|like to|love to|possible to) (?:(?:we|i|you) )?(?:also )?(?:have|do|make|enjoy|get|sit by) (?:an? |the |some )?(?:small )?fire\b"
    r"|\b(?:keys?|phone|bags?|luggage|wallet|laptop)(?: \w+){0,2} locked (?:in|inside)\b"
    r"|\bshock(?:ed)? (?:to (?:see|hear|know)|(?:at|seeing|after seeing|by) (?:the |your )?(?:price|cost|rate|bill|amount|quote)s?)\b|\b(?:had|have|having|be|(?:it|trip|stay|party|this|that) (?:was|is)) (?:an? )?(?:total |real |absolute )?blast\b(?! (?:in|near|at|inside))"
    r"|\b(?:driver|your (?:person|man|guy|team|staff|manager)) (?:is )?not (?:responding|moving)\b"
    r"|\b(?:battery|phone|mobile|laptop|car|tv|remote|wifi|engine|charger) (?:has |just |is )?died\b"
    r"|\bsmoke in (?:delhi|(?:the |our )?city)\b"
    r"|\baccident free\b|\bfits of\b|\bsuicide point\b|\bblast cool\w*|\bburning hot\b|\bleak ?proof\b"
    r"|\b(?:phone|mobile|laptop|bag|keys?|ring|watch|specs|glasses|ball|towel|camera|drone) (?:has |just )?fell (?:in|into)\b"
    r"|\baccident(?:al)? (?:insurance|cover|policy)\b|\bsnake ?bite kits?\b|\bsnake (?:boat|plant|park|farm|temple|charmer|gourd)s?\b"
    r"|\b(?:can|may|could|(?<!due )to|i|we|you|he|she|they|people|guests?|no|hookah|for a|have a) smoke\b"
    r"|\bsmoke (?:free|allowed|permitted|rooms?|zones?|areas?|effects?|machines?|bombs?|for (?:the |our |my )?(?:entry|entries|photo\w*|event|party|shoot|stage|decor\w*|couple)|from (?:the )?(?:bbq|barbecue|barbeque|hookah))\b",
    re.IGNORECASE,
)
SAFETY_WORDS = (
    *DEFAULT_ESCALATION_KEYWORDS["safety_medical"],
    "smoke", "burning", "spark", "sparks", "sparking", "short circuit", "explosion", "bleeding", "fainted", "collapsed",
    "seizure", "breathless", "blood", "poison", "vomiting", "stroke", "poisoning", "hurt", "injured", "swallowed", "suffocated",
    "shock", "blast", "flames", "drunk", "fell sick", "fell ill", "suffocating", "suffocation", "tyre burst", "tyre has burst", "tyre got burst", "tyre is burst", "high fever",
    "severe pain", "severe stomach pain", "giddy", "dizzy", "dizziness", "poisonous", "died", "robber", "robbers", "carbon monoxide",
    "too much alcohol", "breathing issue", "breathing issues", "cobra", "snake", "snakes", "scorpion", "robbery", "robbed", "thief", "thieves", "intruder",
)
# Clear enough to ring somebody at night even when the sender has no booking.
_THERE = r"there(?:'?s| is| are| was| were| has been)"
_PEOPLE = (
    r"(?:he|she|they|father|mother|dad|daddy|papa|appa|mom|mum|mummy|amma|wife|husband|son|daughter|baby|child|children|kids?|boys?|girls?|friend"
    r"|brother|sister|uncle|aunty?|grand\w+|man|woman|lady|person|guest|driver|years? old)"
)
_WILD = r"(?:cobra|python|viper|elephant|leopard|tiger|bear)s?"
_VEHICLE = r"(?:caravan|van|vehicle|car|camper|bus|trailer)"
_PLACE = (
    rf"(?:{_VEHICLE}|villa|house|home|rooms?|bedroom|bathroom|washroom|toilet|kitchen|tent|cottage|cabin|hall|building|balcony"
    r"|garden|pool|engine|generator)"
)
_WATER = r"(?:pool|well|water|lake|river|sea|pond|canal)"
# A fire that got away is an emergency whatever kind of fire it was: looked for before the harmless uses are taken out.
_FIRE_SPREADING = re.compile(
    r"\b(?:bon ?|camp ?)?fire (?:has |have |is |was |just )?(?:spread(?:ing)?|caught|catching|out of control)\b"
    r"|\b(?:send|bring|needs?|get|want)(?: us| me)?(?: the| an?| some)? fire ?extinguishers? (?:please |here )?(?:fast|urgent\w*|now|immediately|asap|quick\w*|soon)\b",
    re.IGNORECASE,
)
_SAFETY_STRONG = [re.compile(p, re.IGNORECASE) for p in (
    rf"\b{_THERE} (?:an? )?(?:big |huge |small )?fire\b",
    r"\b(?:caught|catching) fire\b|\bfire (?:broke out|(?:has )?started(?! late))\b",
    rf"\bfire in(?:side)? (?:the |my |our |your )?{_PLACE}\b|\b(?:kitchen|room|villa|house|tent|engine|electric(?:al)?) fire\b(?! alarm)",
    r"^(?:(?:help|please|sir|there) )*fire\b(?:[ !,.]*(?:fire|help|please|sir|fast|hurry)\b)*[ !.]*$",
    rf"\b(?:{_VEHICLE}|engine|generator|villa|house|room|kitchen|tent|bed|curtains?|roof|building|ac|battery)"
    r"(?:'s| is| are)? (?:on fire|burning)\b",
    r"\bsmokes? (?:is |are )?(?:coming|filling|in|inside|from|everywhere|all over)\b|\bsmoke ?!",
    rf"\b(?:lots? of|full of|filled with|heavy|thick|black|see|seeing|smell|smelling|smell of|{_THERE})"
    r"(?: some| a lot of)? smoke\b",
    rf"\b(?:{_VEHICLE}|engine|generator|ac|battery|geyser|heater|fridge|switch|plug)(?:'s| is| are| has started| started) smoking\b"
    r"(?! (?:or|free|friendly|allowed|zone|area))",
    r"\bburn(?:ing|t) smell\b|\bsmell(?:s|ing)?(?: of| like)?(?: something)? burning\b",
    r"\b(?:gas|lpg)(?: cylinder| pipe| stove| line)? (?:is |has )?(?:leak(?:ing|age|ed|s)?|smell(?:s|ing)?)\b"
    r"|\b(?:petrol|diesel|fuel)(?: tank| pipe)? (?:is |has )?(?:leak(?:ing|age|ed|s)?|smell(?:s|ing)?)\b|\bleaking (?:gas|petrol|diesel|fuel)\b"
    r"|\b(?:gas|smoke|fire|co) (?:detector|alarm|sensor) (?:is |keeps )?(?:beeping|ringing|going off)\b"
    r"|\bcylinder (?:is |has )?leak\w*\b|\bsmell(?:s|ing)?(?: of| like)? gas\b",
    r"\b(?:cylinder|gas|lpg|generator|battery|geyser|ac|transformer) (?:has |is |just )?(?:blast(?:ed)?|explod\w+|burst)\b",
    r"\b(?:electric(?:al)?|current) shock\b|\belectrocuted\b"
    r"|\b(?:got|getting|gives?|giving) (?:an? )?(?:electric )?(?:shocked by|shocks?|current) (?:from )?(?:the |a )?"
    r"(?:geyser|tap|switch|plug|wire|socket|heater|shower|fridge|ac)\b"
    r"|\b(?:shocks?|current) (?:when|while|if|on|by) (?:(?:i|we|he|she|you|they) )?(?:touch|us(?:e|ing)|open|switch)\w*"
    r"|\bshock from (?:the |a )?(?:geyser|tap|switch|plug|wire|socket|heater|shower|fridge|ac)\b",
    r"\b(?:not|isn'?t|stopped|can'?t|cannot|unable to|able to|trouble|difficulty(?: in)?) breath(?:e|ing)?\b"
    r"|\bbreathing (?:difficulty|problems?|trouble)\b",
    rf"\b{_PEOPLE}(?:'s| is| are)? (?:not|isn'?t) (?:responding(?! (?:to|via|on (?:whatsapp|phone|call|chat|mail|insta\w*)))|waking up(?! early)"
    r"|getting up|moving)\b",
    rf"\b{_PEOPLE}(?:'s| is| are) (?:dead(?! (?:tired|sure|serious|set|beat|line))|choking|turning blue)\b|\bchoking\b|\basthma attack\b|\boverdose\b",
    r"\btoo many (?:sleeping )?(?:tablets|pills)\b|\bface (?:is )?(?:swelling|swollen)\b|\bsos\b(?![ !,.]*(?:need (?:a |the )?)?(?:villa|room|caravan|booking|stay))",
    r"^(?:(?:please|pls|sir) )*(?:help|save) us(?: (?:please|pls|sir|fast|quick(?:ly)?|now|urgent(?:ly)?))* ?[!.]*$",
    r"^(?:(?:please|pls|sir|help) )*help(?: me)?(?: (?:please|pls|sir))* ?!+$|^help(?: me)?,? help\b",
    r"\b(?:broke|broken|fractured) (?:his|her|my|a) (?:leg|arm|hand|hip|ankle|wrist|neck|back|foot)\b",
    r"\b(?:dogs?|monkeys?|bees?|wasps?|scorpion|snake) (?:has |have |just |is |are )?(?:bit|bitten|bite|attack(?:ed|ing)?|stung)\b(?! kits?)",
    r"\b(?:needs?|want) (?:some |your |immediate |urgent )?help,? (?:please )?(?:urgent\w*|now|immediately|asap|fast|quick\w*)\b(?! (?:(?:with|to|for|regarding|about)\b|in (?!(?:the |our |my )?(?:villa|house|home|rooms?|bathroom|toilet|kitchen|caravan|van|tent|cottage|cabin|pool|lift)\b(?! (?:booking|selection|rates?|price|availability)))))(?![^?]{0,60}\b(?:payment|paid|refund|deduct\w*|transaction|upi|otp|invoice|price|quote)\b)"
    r"|\burgent\w* needs? help\b(?! (?:(?:with|to|for|regarding|about)\b|in (?!(?:the |our |my )?(?:villa|house|home|rooms?|bathroom|toilet|kitchen|caravan|van|tent|cottage|cabin|pool|lift)\b(?! (?:booking|selection|rates?|price|availability)))))|\blabou?r pains?\b",
    r"\buncons?c?ious\b|\blost consciousness\b|\bheart ?at+a?c*k\b|\bchest pains?\b|\bpain in (?:the |my |his |her )?chest\b",
    r"\b(?:having|got|getting) (?:fits|a fit|seizures?|a seizure)\b|(?:\b(?:is|are)|'s) dying\b(?! to)",
    r"\b(?:consumed|drank|swallowed|ate|taken|took) (?:some )?poison\b|\bkill (?:myself|himself|herself)\b|\bsuicid(?:e|al)\b|\bwants? to die\b(?! (?:eating|for|laughing|of))",
    r"\b(?:needs?|call|get|send|wants?|arrange) (?:a |the |some )?doctor\b(?!'s| (?:certificate|note|letter|prescription|consultation))",
    r"\b(?:fell|fallen) (?:down |down from |from |off )(?:the |a )?(?:stairs|steps|roof|balcony|terrace|caravan|ladder|tree|bed|cot|bunk)\b",
    rf"\b{_PEOPLE} (?:has |just )?slipped (?:and fell|in|on|from)\b|\b(?:can'?t|cannot|not able to|unable to) get up\b(?! (?:early|the|to|there)\b)",
    r"\bbleeding (?:heavily|badly|a lot)\b|\b(?:lots? of|losing(?: a lot of)?) blood\b|\bblood everywhere\b|\b(?:heavily|badly) bleeding\b",
    rf"\bdrown(?:ing|ed)\b(?! in (?:work|debt|meetings|emails|calls))|\bfell (?:down )?(?:in|into)(?: the| a| your| our)?(?: \w+)? {_WATER}\b",
    rf"\bsnake ?bites?\b(?! kits?)|\bbitten by\b(?! (?:an? |the |some |many |lots of )?(?:mosquito\w*|ants?|bugs?|insects?)\b)|\b{_THERE} (?:an? |some )?snakes?\b|\bsnakes? (?:in|inside)\b",
    rf"\b{_PEOPLE}(?:'s| is| are)? missing(?= ?(?:$|[.!?,])| (?:since|from|for|near|in|at|and|please|help|now|we|i|sir|room|on)\b| \d)"
    r"(?! (?:in|from) (?:the |my |our )?(?:guest )?(?:list|booking|form|invoice|bill|count))",
    r"\b(?:can'?t|cannot|not able to|unable to) find (?:my|our|the) "
    r"(?:son|daughter|baby|child|children|kids?|boy|girl|wife|husband|father|mother)\b(?!')",
    r"\b(?:child|children|kids?|baby|son|daughter|boy|girl) (?:(?:is |are |got )(?:lost|not found)|(?:went|has gone|gone) missing)\b",
    r"\b(?:child|children|kids?|baby|son|daughter) (?:is |are |got |has )?(?:locked|stuck|trapped) (?:in|inside)\b",
    r"\b(?:no brakes?|br(?:ake|eak)s? (?:have |has |are |is )?(?:fail\w*|not working|stopped working|gone))\b",
    rf"\b{_VEHICLE} (?:has |have |is |just )?(?:toppled|overturned|turned over|rolled over|crashed|sinking)\b",
    r"\b(?:fell|went|slid) (?:in|into|off) (?:a |the )?(?:ditch|valley|gorge|cliff|drain|road)\b|\bcrashed into\b"
    r"|\bhit (?:a |the |another )?(?:truck|lorry|tree|bus|car|bike|wall|divider|pole|person|man)\b|\bdriver is drunk\b",
    r"\bflood ?water\b|\bwater (?:is |has |have )?enter(?:ing|ed)\b|\btrapped in\b(?! (?:the |a )?(?:traffic|jam|meeting|work|office))|\bstuck in (?:the |a )?lift\b",
    r"\b(?:ceiling|roof|wall|tree|branch) (?:has |just )?(?:fell|fallen|collapsed) on\b",
    rf"\b{_WILD} (?:(?:is|are|has|have|came|come|coming|just) )*(?:in|inside|near|outside|at|into|entered)(?: (?:the|our|my|your))? {_PLACE}\b",
    rf"\b{_THERE} (?:an? |some )?(?:\w+ )?{_WILD} (?:in|inside|near|outside|at)\b",
    r"\b(?:had|met with|been in) (?:an? )?(?:bad |small |serious |major )?accident\b",
    rf"\b{_THERE} (?:an? )?(?:bad |small |serious |major )?accident\b(?![^.!?]*\b(?:traffic|late|delay\w*|jam)\b)",
    r"\baccident (?:has )?(?:happened|occurred)\b(?![^.!?]*\btraffic\b)",
    r"\b(?:call|needs?|send|get) (?:an? |the )?(?:ambulance|fire brigade)\b|\b(?:call|send|need) (?:the )?police\b(?! (?:verification|clearance|form|certificate|permission|station|noc))",
    r"\bmedical emergency\b|\b(?:this|it)(?:'?s| is) an emergency\b",
    r"\b(?:somebody|someone|people|they|he|man|men) (?:is |are )(?:attacking|hitting|beating|threatening|following)\b"
    r"(?! (?:your|the (?:page|link|route|map|guide|steps?)|up\b|on\b|you on))"
    r"|\b(?:somebody|someone|stranger|man|men|people) (?:has |have |is |are )?(?:entered|entering|trying to (?:enter|open|(?:come|get) in(?! touch)))\b"
    r"(?! (?:the |a |an |my )?(?:tomorrow|next|wrong|date|dates|name|number|details|email|phone|amount|otp|link|booking|form|payment|website|page))"
    r"|\bharass(?:ing|ed) (?:my|us|me|our)\b|\btouch(?:ed|ing) my (?:daughter|son|wife|sister|child)\b"
    r"|\bmolest\w*|\braped?\b",
    rf"\b(?:somebody|someone) (?:is|are) (?:in|inside) (?:our|my|the) {_PLACE}\b|\b(?:strangers?|unknown (?:man|men|person|people)) (?:is |are |has |have )?(?:in|inside|entered|came in)\b",
    rf"\b{_PEOPLE} (?:is|are) (?:hitting|beating|attacking|threatening) (?:me|us|my|our|him|her)\b",
    rf"\b(?:locked|stuck) (?:in|inside)(?: the| our| my| a)? (?:{_PLACE}|lift|elevator)\b|\btrapped inside\b|\b(?:is|are|am|got|'re|'m) trapped\b(?! in (?:the |a )?(?:traffic|jam|meeting|work|office))",
    rf"\b{_VEHICLE} is rolling\b|\bcapsized\b|\bdriver (?:(?:fell|has fallen) asleep|is (?:asleep|sleeping) (?:while|when|at the wheel))\b|\bgiving (?:electric )?(?:shocks?|current)\b",
    rf"\b(?:i|{_PEOPLE}) (?:has |have |just )?(?:fell|fallen)(?: down\b(?! (?:the |a )?(?:list|ill|sick))| (?:in|inside) (?:the |our |my )?{_PLACE}\b| and\b|(?= ?(?:$|[.!,]|please\b)))",
    rf"\b{_PEOPLE} (?:has |is |are |got |just |badly )*(?:burnt|burned|scalded)\b|\b(?:burnt|burned) (?:his|her|my) \w+",
    r"\b(?:badly|seriously|severely) (?:hurt|injured|bleeding)\b|\ballergic reaction\b|\bswallowed (?:an? |the |some )?(?:battery|coin|button|pills?|tablets?|poison|acid)\b",
    rf"\b(?:{_PEOPLE}|someone|somebody) (?:has|have|with|is holding|holding) (?:an? )?(?:knife|gun|weapon)\b|\bbanging (?:on )?(?:the |our |my )?(?:door|gate|window)s?\b",
    rf"\b(?:we|i|{_PEOPLE})(?:'re|'m| are| am| is| got| were)? locked (?:himself |herself |themselves )?(?:inside\b|in\b(?! (?:for|on|with|the (?:dates?|price|booking|deal|rate))\b))"
    r"|\b(?:doctor|ambulance|police) (?:is )?(?:needed|required|please)\b|\blift (?:is |got )?stuck\b",
    rf"\b{_PEOPLE} (?:has |is |just |about to |suddenly )*(?:faint(?:ed|ing)?|collapsed|passed out|unresponsive|not conscious)\b|\bhit (?:his|her|my) head\b",
    r"\b(?:truck|lorry|bus|car|bike) (?:has |just )?hit (?:us|me|our|my)\b|\bwe (?:got|were|are) hit by\b|\bwe (?:have |just )?crashed\b(?! (?:at|in|on|for))",
    r"\bcurrent (?:is )?(?:coming|leaking|passing) (?:from|in|through) (?:the |our |my )?(?:tap|geyser|switch|wall|water|shower|pipe|fridge|metal|body)\b",
    r"\bin danger\b(?! of)|\bwe(?:'re| are) being followed\b|^(?:someone|somebody|anyone),? (?:please )?help(?: us| me)?(?: please)?[ !.]*$|\bsave (?:me|us)\b(?! (?:a|an|the|some|one|money|time|from|with)\b)|\bhidden cameras?\b|\bneeds? first aid\b(?! (?:kit|box))",
    r"\bhelp(?: us| me)? urgent(?:ly)?\b(?! (?:(?:with|to|for|regarding|about)\b|in (?!(?:the |our |my )?(?:villa|house|home|rooms?|bathroom|toilet|kitchen|caravan|van|tent|cottage|cabin|pool|lift)\b(?! (?:booking|selection|rates?|price|availability)))))(?![^?]{0,60}\b(?:payment|paid|refund|deduct\w*|transaction|upi|otp|invoice|price|quote)\b)",
    r"\battack(?:ed|ing) (?:my|us|me|our)\b|\b(?:is|are) (?:beating|hitting|attacking) (?:my|me|us|our)\b",
    r"\b(?:can'?t|cannot|not able to|unable to) (?:come|get) out\b(?! (?:of (?:the |our |my )?(?:office|work|meetings?|town|city)|before|after|until|till|this|that|next|tomorrow|today|tonight|on|by|with)\b)|\bstuck inside\b|\bstuck in (?:the )?(?:water|flood|mud|river)\b",
    r"\bchest (?:is )?pain(?:ing|s)?\b|\bnot opening (?:his|her) eyes\b|\bwaters? (?:has |just )?broke\b",
    r"\b(?:drank|swallowed|ate) (?:some |the )?(?:phenyl|acid|petrol|diesel|harpic|kerosene|cleaner|detergent)\b|\bengine smoking\b",
    r"\b(?:heater|power ?bank|charger|stove|cooker) (?:has |just |is )?(?:exploded|blast(?:ed)?|burst)\b",
    r"\bsend (?:some |us )?help\b(?! (?:(?:with|to|for|regarding|about|desk|line|number)\b|in (?!(?:the |our |my )?(?:villa|house|home|rooms?|bathroom|toilet|kitchen|caravan|van|tent|cottage|cabin|pool|lift)\b(?! (?:booking|selection|rates?|price|availability)))))(?![^?]{0,60}\b(?:payment|paid|refund|deduct\w*|transaction|upi|otp|invoice|price|quote)\b)",
    r"^(?:(?:please|sir|hello) )*(?:send (?:someone|somebody|your (?:team|staff|manager))|come)(?: here)? (?:fast|quick(?:ly)?|now|immediately|asap|urgent(?:ly)?)(?: please| sir)*[ !.]*$",
    rf"\b{_PEOPLE} (?:is |has gone |went )?(?:in|into) labou?r\b",
    rf"\bthere(?:'?s| is) (?:somebody|someone|an? (?:man|stranger|person)) (?:in|inside|outside) (?:our|my|the) {_PLACE}\b(?! (?:to|who|for|we|you)\b)",
    r"\bput out the fire\b(?! (?:before|after|at|when)\b)",
    r"\bmisbehav\w* with (?:my|me|us|our)\b",
    r"\b(?:needs?|want|send|require) (?:some |urgent )?medical (?:help|attention|assistance|aid)\b|\bfell on (?:my|his|her|our|me|us)\b|\bdrunk driver\b",
    rf"\b{_VEHICLE} (?:has |have |is |was |been |got )*hit by\b",
    r"\b(?:urgent|immediate) help\b(?! (?:(?:with|to|for|regarding|about)\b|in (?!(?:the |our |my )?(?:villa|house|home|rooms?|bathroom|toilet|kitchen|caravan|van|tent|cottage|cabin|pool|lift)\b(?! (?:booking|selection|rates?|price|availability)))))(?! (?:needed|required) (?:for|with) (?:the |a |my |our )?(?:booking|villa|room|caravan|trip|dates?|stay|reservation))(?![^?]{0,60}\b(?:payment|paid|refund|deduct\w*|transaction|upi|otp|invoice|price|quote)\b)",
    r"\bbeing (?:attacked|assaulted|harassed)\b|\bbroke(?:n)? into\b"
    r"|\b(?:somebody|someone|people|they) (?:has |have |is )?(?:broke|broken|breaking|trying to break) in\b"
    r"|\b(?:thief|thieves|intruders?|burglars?) (?:is |are )?(?:in|inside|outside|at)\b",
)]
# The same words asked about, or about the past ("is there any snake", "had an accident last month"): counted as a word, not a
# call for help. Never when they ask somebody to come ("fell in the pool 5 minutes ago", "cancel everything and come").
_ASKED_BEFORE = re.compile(
    r"(?:\b(?:is|are|was|were) there (?:any |an? )?(?:\w+ )?|\bany |\balmost (?:had (?:an? )?)?|^(?:do(?:es)?|will) (?:any |the |wild )?|\bwill there be (?:any )?|\bdo you (?:also )?|\bcan (?:we|i) (?:see|spot) [^.?!]*"
    r"|\blast time\b[^.?!]*|\bwheel ?chair\b[^.!]{0,30}"
    r"|\b(?:if|in case|has any(?:one|body)|did any(?:one|body))\b[^.?!,]*|\bone (?:evening|night|day|morning)\b[^.?!]*|\bduring (?:our|my|the) (?:stay|trip)\b[^.?!]*|\b(?:cancel|postpone|reschedul)\w*\b[^.?!]*)$",
    re.IGNORECASE,
)
# "Have your caravans had an accident?" but never "Do something, he is not breathing": only with the question mark.
_QUESTION_START = re.compile(r"(?:^|[.?!] ?)(?:is|are|have|has|did|do|does)\b[^.?!]*$", re.IGNORECASE)
_QUESTION_END = re.compile(r"^[^.!?]*\?")
_ASKED_AFTER = re.compile(
    r"^ history\b"
    # "he is unconscious, he had a stroke 2 years ago": the past belongs to the second part, the danger is now.
    r"|^(?:(?!(?<!and )\b(?:he|she|it|they|we|i|who) (?:had|has|have|was|were)\b)[^.?!])*\b(?:last (?:week|month|year)|(?:days?|weeks?|months?|years?) (?:ago|back)|in (?:19|20)\d\d)\b"
    r"|^[^.?!]*\b(?:need|want|give|prefer|send|get|only) (?:us |me |a |the |only )*ground floor\b|^[^.?!]*(?<!in )(?<!the )\bground floor (?:(?:bed)?rooms?|villas?|only|please|available|possible|preferred)\b(?! bathroom)"
    r"|^[^.?!]*(?:\b(?:cancel\w*|postpone\w*"
    r"|so no (?:ac|smok\w+|stairs|pets?)|so (?:we |i )?(?:can'?t|cannot|won'?t|not able to) (?:travel|come next)|(?:last|previous|earlier) (?:stay|trip|visit)|in (?:the )?(?:monsoon|rainy|rains?)|if (?:needed|required|necessary)|in (?:your|the) (?:photos?|pics?|pictures?|videos?|reels?|website|page|insta\w*)|reschedul\w*|allowed|altitude|wheel ?chair|need (?:a |the )?(?:non ?smoking |ground floor )?(?:villa|room|caravan|booking|stay))\b|\b(?:ok|okay) ?\?)",
    re.IGNORECASE,
)
_CALLS_FOR_HELP = re.compile(
    r"\b(?:please|pls|and) come\b(?! (?:to know|across|back|with|in (?:19|20)|next|on))|\bcome (?:fast|soon|quick(?:ly)?|now|immediately|here|asap)\b"
    r"|\b(?:send|get) (?:someone|somebody|help|a doctor|doctor|an ambulance|ambulance|people|your (?:team|staff|manager)|staff)\b"
    r"|\bneed help\b(?! (?:with|in|to|for|regarding|about|plan|choos|book))|\bplease help\b(?= ?(?:$|[.!,]))"
    r"|\bhelp (?:him|her|them|fast|now)\b|\bhelp(?: us| me)? ?(?:$|!)|\bhurry\b",
    re.IGNORECASE,
)
_SAFETY_WORDS = _compile(SAFETY_WORDS)
# "Help" and nothing else, or "we need help": also what people type to a chat bot, so only a guest with a booking rings somebody now.
_ONLY_HELP = re.compile(
    r"^(?:(?:please|pls|sir) )*help(?: me)?(?: (?:please|pls|sir))* ?\.*$|\bneeds? (?:some |your )?help(?: please)?(?= ?(?:$|[!.]))",
    re.IGNORECASE,
)


def find_safety(text: str | None) -> dict | None:
    """{"keyword", "strong"} when a message may be an emergency, else None. ``strong`` = a clear phrase ("there is a
    fire"), not just a word ("hospital")."""
    plain = re.sub(r"[\s-]+", " ", (text or "").replace("\u2019", "'")).strip()
    plain = re.sub(r"\bpl(?:z+|s+|ease+)\b", "please", plain, flags=re.IGNORECASE)
    spreading = _FIRE_SPREADING.search(plain)
    if spreading:
        return {"keyword": spreading.group(0).lower(), "strong": True, "kind": -1}
    plain = _SAFETY_HARMLESS.sub(" ", plain)
    urgent = _CALLS_FOR_HELP.search(plain)
    weak = None
    for kind, pattern in enumerate(_SAFETY_STRONG):
        for m in pattern.finditer(plain):
            found = {"keyword": m.group(0).lower(), "strong": True, "kind": kind}
            before, after = plain[: m.start()], plain[m.end() :]
            asked = (
                _ASKED_BEFORE.search(before)
                or _ASKED_AFTER.search(after)
                or (_QUESTION_START.search(before) and _QUESTION_END.search(after))
            )
            if urgent or not asked:
                return found
            weak = weak or {**found, "strong": False}
    if weak:
        return weak
    for word, pattern in _SAFETY_WORDS:
        if pattern.search(plain):
            return {"keyword": word, "strong": False}
    if _ONLY_HELP.search(plain):
        return {"keyword": "help", "strong": False}
    return None


def tenant_keywords(tenant) -> list[str]:
    """Tenant's additional keywords, defensively normalised."""
    raw = getattr(tenant, "ai_escalation_keywords", None) or []
    if not isinstance(raw, (list, tuple)):
        return []
    return [str(k).strip() for k in raw if str(k or "").strip()]


# Intents that are never safe to answer autonomously, independent of any
# keyword match. `complaint` previously fell through to the ordinary reply
# path with no special routing at all.
NEVER_AUTONOMOUS_INTENTS = frozenset({"complaint"})


def should_escalate(text: str, intent: Optional[str], tenant) -> Optional[dict]:
    """Single entry point: keyword match OR an intent that always needs a human."""
    hit = detect_escalation(text, tenant_keywords(tenant))
    if hit:
        return hit
    safety = find_safety(text)
    if safety and safety["strong"]:  # "he is not breathing" is never left to the AI either
        return {"category": "safety_medical", "keyword": safety["keyword"]}
    if intent in NEVER_AUTONOMOUS_INTENTS:
        return {"category": "intent", "keyword": intent}
    return None
