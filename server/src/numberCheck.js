// Grounding check (user request, 9 Dec 2026, from the accuracy review). Other names for the same idea:
//   - faithfulness or attribution check: does every claim trace back to a source?
//   - hallucination detection: catching figures the model made up;
//   - numeric fact verification: the same idea limited to numbers, which is what this check does.
// It is a deterministic output guardrail: fixed rules, run after the answer, no second model.
//
// After an answer is written, every figure
// in it is looked for in what Prism actually had in front of it — this turn's query results and tool inputs,
// the question, and the earlier turns of the chat. A figure found nowhere was made up, worked out by hand
// (the prompt forbids that) or misread, so it is flagged under the answer. No model call; pure functions.
//
// A figure matches a source value when it is that value rounded to the decimals the answer shows ("71" and
// "71.4" match 71.43), also as a percentage of a fraction (45% ↔ 0.45) and as a size (₹118 crore ↔
// 1,179,875,433). Thousands separators (1,210 and Indian 1,23,456) are read as one number.
//
// Not checked, because they are not figures from the data: years and academic years, dates and times,
// whole numbers up to 12 (grades, "top 5", "fewer than 5"), list numbering, code, and the tables the app
// prints itself under the answer (show_table), which are the query results.

// Thousands separators only in real groups: 1,234,567 or Indian 12,34,567. "5105,0.343" (two CSV cells) is two numbers.
const NUM_RE = /(?<![\w.,])-?(?:\d{1,3}(?:,\d{3})+(?!\d)|\d{1,2}(?:,\d{2})+,\d{3}(?!\d)|\d+)(?:\.\d+)?(?:\s*(crores?|cr\b|lakhs?|lacs?|million|mn\b|billion|bn\b))?/gi;
const SCALE = { crore: 1e7, crores: 1e7, cr: 1e7, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, million: 1e6, mn: 1e6, billion: 1e9, bn: 1e9 };

// Small numbers written as words ("Four tickets are open"), as Prism often writes them.
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const WORD_RE = new RegExp(`\\b(${WORDS.join('|')})\\b`, 'gi');

export function numbersIn(text) {
  const out = [];
  for (const m of String(text || '').matchAll(WORD_RE)) {
    out.push({ value: WORDS.indexOf(m[1].toLowerCase()), step: 1, text: m[0], index: m.index, plain: true, word: true });
  }
  for (const m of String(text || '').matchAll(NUM_RE)) {
    const raw = m[0].replace(/\s*[a-z]+$/i, '').replace(/,/g, '');
    const scale = m[1] ? SCALE[m[1].toLowerCase()] || 1 : 1;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    const decimals = raw.includes('.') ? raw.split('.')[1].length : 0;
    out.push({ value: value * scale, step: 10 ** -decimals * scale, text: m[0].trim(), index: m.index, plain: !m[1] && decimals === 0, ...(scale !== 1 ? { bare: { value, step: 10 ** -decimals } } : {}) });
  }
  return out;
}

export function numberMatches(found, expected, tolerance = 0) {
  return Math.abs(found.value - expected) <= Math.max(0.5 * found.step, tolerance) + 1e-9;
}

const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
// Text that holds numbers which are not figures: blanked out (same length, so positions stay) before reading.
const NOT_FIGURES = [
  /```[\s\S]*?```/g, // code blocks
  /`[^`\n]*`/g, // inline code
  /\b(?:19|20)\d{2}\s*[-–/]\s*(?:19|20)?\d{2}\b/g, // academic and financial years: 2026-2027, 2026-27
  /\bFY\s*'?\d{2,4}\b/gi,
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?[\\s-]+(?:${MONTHS})\\.?(?:[\\s,-]+\\d{2,4})?\\b`, 'gi'), // 9 Dec 2026, 05-Nov-2026
  new RegExp(`\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?:,?\\s+\\d{4})?`, 'gi'), // Dec 9, 2026
  /\b\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?\b/g, // ISO dates
  /\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b/g, // 09/12/2026
  /\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\b/gi, // times
  /^\s*(?:\d+[.)]|#+)\s/gm, // list numbering, headings
  /\b(?:Q[1-4]|H[12]|top|bottom|last|first|next|past)\s+\d+\b/gi, // "top 10", "last 30" (days), Q3
  /\b\d+\s*(?:days?|weeks?|months?|years?|hours?|minutes?|seconds?|s)\b(?=\s|[.,;:)]|$)/gi, // durations and windows
];

function blank(text) {
  let out = String(text || '');
  for (const re of NOT_FIGURES) out = out.replace(re, (m) => ' '.repeat(m.length));
  return out;
}

const isExempt = (n) => {
  if (n.plain && Math.abs(n.value) <= 12) return true; // grades, small counts, "fewer than 5"
  if (n.plain && n.value >= 1990 && n.value <= 2100) return true; // years
  return false;
};

// Sorted source values, so each figure is looked up in O(log n) rather than against every cell.
export function sourceValues(texts) {
  const vals = new Set();
  for (const t of texts) {
    // read once as prose and once with every comma as a cell break (CSV results, SQL lists)
    for (const n of [...numbersIn(t), ...numbersIn(String(t).replace(/,/g, ' '))]) {
      vals.add(n.value);
      vals.add(Math.abs(n.value));
      if (Math.abs(n.value) <= 1) vals.add(Math.abs(n.value) * 100); // a fraction shown as a percentage
    }
  }
  return Float64Array.from(vals).sort();
}

function found(sorted, n) {
  if (n.bare && found(sorted, n.bare)) return true; // "₹134.9 crore" when the query itself divided by a crore
  const half = 0.5 * n.step + 1e-9;
  for (const target of [n.value, Math.abs(n.value), n.value / 100]) {
    // first value ≥ target − half
    let lo = 0, hi = sorted.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < target - half) lo = mid + 1; else hi = mid; }
    if (lo < sorted.length && sorted[lo] <= target + half) return true;
  }
  return false;
}

// answer: the text to check (without the tables the app printed); sources: strings Prism had in front of it.
// Returns { checked, missing (distinct untraced figures), unmatched: [{ text, context }] }, at most `limit` listed.
export function checkNumbers(answer, sources, { limit = 8 } = {}) {
  const sorted = sourceValues(sources);
  const clean = blank(answer);
  const figures = numbersIn(clean).filter((n) => !isExempt(n) && !(n.word && n.value <= 1)); // "one of the schools"
  const unmatched = [];
  const seen = new Set();
  let missing = 0;
  for (const n of figures) {
    if (found(sorted, n)) continue;
    if (seen.has(n.text)) continue; // the same figure written twice is one figure to check
    seen.add(n.text);
    missing++;
    if (unmatched.length >= limit) continue;
    unmatched.push({ text: n.text, context: contextOf(answer, n) });
  }
  return { checked: figures.length, missing, unmatched };
}

// The words around a figure, one line, so the person can find it in the answer.
function contextOf(text, n) {
  const start = text.lastIndexOf('\n', n.index) + 1;
  let end = text.indexOf('\n', n.index);
  if (end < 0) end = text.length;
  let line = text.slice(start, end).replace(/[*_`#>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (line.length > 140) {
    const at = Math.max(0, line.indexOf(n.text) - 60);
    line = (at > 0 ? '…' : '') + line.slice(at, at + 130).trim() + '…';
  }
  return line;
}
