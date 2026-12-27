// Real-time banned-cliché scanner & scrubber mirroring backend/app/services/marketing_lint.py STOCK phrases.
// Deterministic, instant, zero network calls — runs inline inside the Visual Creative Desk caption editor.

export const BANNED_CLICHES: readonly string[] = [
  "hidden gem",
  "nestled in",
  "nestled amidst",
  "nestled",
  "unforgettable getaway",
  "unforgettable experience",
  "look no further",
  "hustle and bustle",
  "escape the hustle",
  "a perfect blend",
  "whether you're",
  "whether you’re",
  "embark on",
  "elevate your",
  "unwind and rejuvenate",
  "rejuvenate your",
  "a haven of",
  "tapestry",
  "delve into",
  "game-changer",
  "fast-paced world",
  "something for everyone",
  "awaits you",
  "experience the magic",
  "picture this",
  "imagine waking up",
  "in the heart of",
  "a symphony of",
];

// Gentle plain-English replacements used by the 1-click "Scrub clichés" action.
const REPLACEMENTS: Record<string, string> = {
  "hidden gem": "quiet stay",
  "nestled in": "set in",
  "nestled amidst": "surrounded by",
  nestled: "set",
  "unforgettable getaway": "memorable trip",
  "unforgettable experience": "stay worth remembering",
  "look no further": "",
  "hustle and bustle": "city noise",
  "escape the hustle": "step away from the city",
  "a perfect blend": "a balance",
  "embark on": "start",
  "elevate your": "upgrade your",
  "unwind and rejuvenate": "rest",
  "rejuvenate your": "refresh your",
  "a haven of": "a quiet place for",
  "delve into": "explore",
  "game-changer": "real shift",
  "fast-paced world": "busy week",
  "something for everyone": "options for every guest",
  "awaits you": "is ready",
  "experience the magic": "spend time here",
  "picture this": "",
  "imagine waking up": "wake up",
  "in the heart of": "right in",
  "a symphony of": "a mix of",
  tapestry: "mix",
};

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Return unique banned cliché phrases found in `text`, longest-first order preserved. */
export function findCliches(text: string): string[] {
  if (!text.trim()) return [];
  const lower = text.toLowerCase();
  const matched: string[] = [];
  let masked = lower;
  for (const phrase of BANNED_CLICHES) {
    const re = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "i");
    if (re.test(masked)) {
      matched.push(phrase);
      masked = masked.replace(new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "gi"), " ".repeat(phrase.length));
    }
  }
  return matched;
}

/** Replace banned clichés with plain, grounded phrasing and tidy whitespace/punctuation. */
export function scrubCliches(text: string): string {
  let out = text;
  for (const phrase of BANNED_CLICHES) {
    const replacement = REPLACEMENTS[phrase] ?? "";
    const re = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "gi");
    out = out.replace(re, replacement);
  }
  return out
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.;!?])/g, "$1")
    .replace(/^[,.;:\s]+/gm, "")
    .trim();
}
