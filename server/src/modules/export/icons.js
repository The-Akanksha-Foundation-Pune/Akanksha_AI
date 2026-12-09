// Icons (user request, 9 Dec 2026: "add icons", then "don't use a fixed icon set, keep it flexible"). An icon is any
// one emoji the model picks for a section, slide or figure. Emoji need no drawing code and no image files, show the
// same in the page, PowerPoint and Google Slides, and cannot carry markup. Anything that is not an emoji is dropped.

const EMOJI_PART = /^[\p{Extended_Pictographic}\p{Emoji_Component}‍️⃣]+$/u;

/** One emoji (a flag, a skin tone or a joined emoji counts as one), or ''. */
export function cleanIcon(raw) {
  const s = String(raw ?? '').trim();
  if (!s || s.length > 16 || !EMOJI_PART.test(s) || /^[0-9#*\s]+$/.test(s)) return '';
  const seg = [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s)];
  return seg.length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(s) ? s : '';
}

/** The line added to the plan prompts. */
export const ICONS_RULE =
  '- "icon" is optional on sections, slides and figures: ONE emoji that fits what it is about (any emoji you think fits, ' +
  'for example a school, a book, a laptop, a calendar, a warning sign, a rising chart). Use icons where they help a reader scan, ' +
  'and on every item when the person asks for icons. Never put an emoji inside the text itself.\n';
