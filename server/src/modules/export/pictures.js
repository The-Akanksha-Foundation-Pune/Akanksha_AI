// Pictures (user request, 9 Dec 2026: "upload our own photos"). In the Redesign panel a person adds photos from
// their computer; the browser shrinks each one to at most 1400 px and re-encodes it as JPEG (which also drops the
// camera's EXIF data, GPS position included) before anything is sent. The model never sees a photo: it gets each
// picture's id, the person's caption and its shape, and places it by id in a "picture" section or slide. The
// photo itself goes into the page as a data: image (the page's CSP allows only those) or into the deck as an image.
const squeeze = (s) => String(s || '').replace(/\s+/g, ' ').trim();

export const MAX_PICTURES = 6;
const MAX_DATA = 1_600_000; // characters of base64 per picture (about 1.2 MB)
const DATA_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

/** The pictures sent by the panel, checked. Returns a Map id -> { id, caption, data, w, h }. */
export function cleanPictures(raw) {
  const out = new Map();
  for (const p of Array.isArray(raw) ? raw.slice(0, MAX_PICTURES) : []) {
    const id = String(p?.id || '');
    const w = Number(p?.w), h = Number(p?.h);
    if (!/^p\d{1,2}$/.test(id) || out.has(id)) continue;
    if (typeof p.data !== 'string' || p.data.length > MAX_DATA || !DATA_RE.test(p.data)) continue;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > 4000 || h > 4000) continue;
    out.set(id, { id, caption: squeeze(p.caption).slice(0, 120), data: p.data, w, h });
  }
  return out;
}

const shape = (p) => (p.w > p.h * 1.2 ? 'landscape' : p.h > p.w * 1.2 ? 'portrait' : 'square');

/** One line per picture for the model (no image data). */
export function describePictures(pictures) {
  if (!pictures?.size) return '';
  return `Pictures the person added (place them by id):\n${[...pictures.values()].map((p) => `- ${p.id}: "${p.caption || 'no caption'}" (${shape(p)})`).join('\n')}\n`;
}

/** The person's captions, which may hold numbers the answer does not ("Class 5"). */
export const captionText = (pictures) => [...(pictures?.values() || [])].map((p) => p.caption).join('\n');

export const PICTURES_RULE =
  '- When pictures are listed, you may place each one by its id; a picture is shown once. "caption" is optional (at most 120 characters): ' +
  'use the person\'s caption or a short line from the answer. Never describe what a picture shows beyond its caption: you cannot see it.\n';
