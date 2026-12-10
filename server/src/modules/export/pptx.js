// Answer to slides (user request, 30 Nov 2026; Claude-style briefing layouts, Dec 2026): turns Markdown
// into a short PowerPoint deck. create_slides asks the model to write briefing-shaped Markdown; this
// route lays it out (no second model call).
//
// POST /api/modules/export/pptx { title, question, markdown, coverage?, theme? } -> .pptx
//
//   opening      dark slide with the Prism mark, the question, and the takeaway
//   agenda       "On this deck" when there are 3+ titled sections
//   key figures  big-number cards when clear stats are in the text
//   then         one slide per section — short bullets as a 2×2/3-col grid (Claude briefing style);
//                longer points stacked as cards; "(continued)" when needed
//   tables       each table on its own slide(s), up to 14 rows, header repeated
//   closing      dark slide: source, date, cross-check reminder
// The coverage strip, when the answer has one, is written under the key sentence and under every table,
// so a slide lifted out of the deck still says what its figures cover.
//
// Look and motion (user request the same day: "a little aesthetic with some animations"): Prism's own
// colours, the mark drawn from shapes, and on every slide a fade between slides plus entrances that play by
// themselves, one after another: the mark's bars rise, cards and tables fade in. pptxgenjs cannot write
// animations, so `animate()` adds them to the finished file: it opens the .pptx (a zip), and writes a
// <p:transition> and a <p:timing> into each slide for the shapes named while the slide was built.
import { Router } from 'express';
import { marked } from 'marked';
import JSZip from 'jszip';
import pptxgenModule from 'pptxgenjs';
import { planDeck, validatePlan, THEME_IDS } from './plan.js';
import { deckColors } from './colors.js';
import { cleanPictures } from './pictures.js';
import { keepDownload } from '../files/store.js';

const PptxGenJS = pptxgenModule.default || pptxgenModule; // the package is CommonJS underneath

const router = Router();

// Deck themes (user request, 30 Nov 2026: a theme selector, with the first look kept as the default). A theme is
// colours only; layout, fonts and motion are the same in all of them. Colours are as PowerPoint wants them: no
// leading #. The names and swatches are repeated in client/src/modules/export.jsx (DECK_THEMES); keep the two in step.
//   INK   opening/closing background, titles and body text      MUTED  footers and small print
//   ACCENT the numbered disc beside a title                     SOFT   the key-sentence card and the prism's glass
//   PALE  cards and alternate table rows                        LINE   card and table borders
//   MINT  the small "QUESTION" label on the dark slide          DIM, FAINT  footer and body text on the dark slides
//   BEAM  the light entering the prism                          BARS   the mark's four bars (also the dots on cards)
const THEMES = {
  // Prism's own colours (client/src/index.css and the Prism mark)
  prism: { INK: '3A3050', MUTED: '7D748C', ACCENT: 'FFD08A', SOFT: 'FFF3DC', PALE: 'FFF9EE', LINE: 'F3EADB', MINT: '8FDCD3', DIM: 'B9B0CC', FAINT: 'D9D2E8', BEAM: 'FFB84D', BARS: ['FF6B6B', 'FFD43B', '22B8CF', '845EF7'] },
  ocean: { INK: '12355B', MUTED: '5B6F86', ACCENT: 'BFE0F5', SOFT: 'E6F2FB', PALE: 'F4F9FD', LINE: 'D9E6F2', MINT: '8FD3E8', DIM: 'A9BDD3', FAINT: 'D3E0EE', BEAM: 'F4C95D', BARS: ['F4A261', 'E9C46A', '2A9D8F', '4EA8DE'] },
  forest: { INK: '1F3D2B', MUTED: '5F7366', ACCENT: 'CFE3B4', SOFT: 'EEF5E4', PALE: 'F7FAF2', LINE: 'E1EAD5', MINT: 'B7D9A8', DIM: 'A8BDAF', FAINT: 'D5E2D8', BEAM: 'F2CC8F', BARS: ['E07A5F', 'E9B44C', '81B29A', '3D9970'] },
  berry: { INK: '5A1F3D', MUTED: '80626F', ACCENT: 'F5C6D6', SOFT: 'FBE9EF', PALE: 'FDF5F8', LINE: 'F1DCE4', MINT: 'F2B5C8', DIM: 'CDA9B9', FAINT: 'EBD5DE', BEAM: 'F6BD60', BARS: ['F28482', 'F6BD60', '84A59D', 'B56576'] },
  slate: { INK: '2B2F36', MUTED: '6B7280', ACCENT: 'D9DEE7', SOFT: 'EEF1F5', PALE: 'F7F8FA', LINE: 'E3E6EB', MINT: 'A9C0D9', DIM: 'A6ACB6', FAINT: 'D5D9E0', BEAM: 'FBBF24', BARS: ['64748B', '94A3B8', '3B82F6', '0EA5E9'] },
};
const BAR_HEIGHTS = [34, 56, 44, 70]; // the mark's four bars, shortest to tallest as in the app
const WHITE = 'FFFFFF';
const FONT = 'Calibri';
const W = 13.33, H = 7.5, MX = 0.7; // 16:9 slide, inches
const ROWS_PER_SLIDE = 14; // a longer table is split into equal parts, so no slide is left with one or two rows
const BODY_TOP = 1.75, BODY_BOTTOM = 6.75, GAP = 0.2;
const MAX_SLIDES = 40;

const safeName = (s) => (String(s || 'slides').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'slides');
const squeeze = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// Inline Markdown tokens -> PowerPoint text runs (bold and italic kept; links and code as plain text).
function inline(tokens, style = {}) {
  const out = [];
  for (const t of tokens || []) {
    if (t.type === 'strong') out.push(...inline(t.tokens, { ...style, bold: true }));
    else if (t.type === 'em') out.push(...inline(t.tokens, { ...style, italic: true }));
    else if (t.type === 'br') out.push({ text: ' ', options: { ...style } });
    else if (t.tokens?.length) out.push(...inline(t.tokens, style));
    else if (t.text) out.push({ text: t.text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"), options: { ...style } });
  }
  return out;
}
const plain = (tokens) => squeeze(inline(tokens).map((r) => r.text).join(''));

// A paragraph that is nothing but bold text ("**What stands out**") is a section title, as Prism writes them.
const boldOnly = (t) => t.type === 'paragraph' && t.tokens?.length === 1 && t.tokens[0].type === 'strong';

// The answer as sections: { title, items: [{ kind: 'text'|'bullet'|'table', ... }] }
function sections(markdown) {
  const out = [{ title: '', items: [] }];
  const cur = () => out[out.length - 1];
  const walk = (tokens) => {
    for (const t of tokens || []) {
      if (t.type === 'heading' || boldOnly(t)) { out.push({ title: plain(t.tokens), items: [] }); continue; }
      if (t.type === 'paragraph' || t.type === 'text') {
        const text = plain(t.tokens || [{ type: 'text', text: t.text }]);
        // the note the app adds when a chat moves to another database is not part of the answer
        // (old wording "the X database", and since 8 Dec 2026 the friendly name: "Switched to Donor Relations Data")
        if (!text || /^Switched to (the .+ database|.+) for this question\.?$/i.test(text)) continue;
        // "**How this was worked out**" with the text on the next line, no blank line between: Markdown makes
        // that one paragraph, but it is a title and its text. Bold words inside a sentence are not a title.
        const next = t.tokens?.[1];
        const titled = t.tokens?.[0]?.type === 'strong' && next && (next.type === 'br' || /^\s*\n/.test(next.raw || next.text || ''));
        const lead = titled ? plain([t.tokens[0]]) : '';
        if (lead && lead.length <= 70) {
          out.push({ title: lead, items: [] });
          const rest = t.tokens.slice(1);
          if (plain(rest)) cur().items.push({ kind: 'text', runs: inline(rest), text: plain(rest) });
        } else cur().items.push({ kind: 'text', runs: inline(t.tokens || [{ type: 'text', text: t.text }]), text });
      } else if (t.type === 'list') {
        t.items.forEach((item, i) => {
          const first = item.tokens?.find((x) => x.type === 'text' || x.type === 'paragraph');
          const runs = inline(first?.tokens || [{ type: 'text', text: item.text }]);
          cur().items.push({ kind: 'bullet', runs, text: squeeze(runs.map((r) => r.text).join('')), number: t.ordered ? i + 1 : 0 });
        });
      } else if (t.type === 'table') {
        cur().items.push({ kind: 'table', header: t.header.map((c) => plain(c.tokens)), align: t.align || [], rows: t.rows.map((r) => r.map((c) => plain(c.tokens))) });
      } else if (t.type === 'blockquote') walk(t.tokens);
      // code blocks, rules and raw HTML are left out of slides
    }
  };
  walk(marked.lexer(markdown));
  return out.filter((s) => s.items.length);
}

// The first sentence or two of the answer: what a person should take away.
function keySentence(secs) {
  const first = secs.flatMap((s) => s.items).find((i) => i.kind === 'text' && i.text.length > 20) || secs.flatMap((s) => s.items).find((i) => i.kind !== 'table');
  if (!first) return '';
  // a sentence ends at . ! or ? followed by a space and a capital, so "91.7%" and "St. Mary" do not cut it short
  const parts = first.text.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/);
  let out = '';
  for (const p of parts) { if (out && (out + ' ' + p).length > 240) break; out += (out ? ' ' : '') + p; }
  return squeeze(out || first.text).slice(0, 320);
}

function coverageLine(c) {
  if (!c || !(Number(c.total) > 0)) return '';
  return squeeze(`Covers ${c.covered} of ${c.total} ${c.unit || 'schools'}${c.years ? ` · ${c.years}` : ''}${c.note ? `. ${c.note}` : ''}`).slice(0, 260);
}

// Big figures for a Claude-style "Key figures" slide (value + short label).
function extractKpis(secs, limit = 4) {
  const lines = secs.flatMap((s) => s.items).filter((i) => i.kind !== 'table').map((i) => i.text);
  const found = [];
  const seen = new Set();
  for (const line of lines) {
    // "**8,309** children" or "8,309 children matched" or "correlation of 0.17"
    const patterns = [
      /\*\*\s*(\d[\d,]*(?:\.\d+)?%?)\s*\*\*\s+([A-Za-z][A-Za-z0-9\s\-'%]{1,36})/,
      /\b(\d[\d,]*(?:\.\d+)?%)\s+([A-Za-z][A-Za-z0-9\s\-'%]{1,36})/,
      /\b(\d{1,3}(?:,\d{3})+|\d+\.\d+)\s+([A-Za-z][A-Za-z0-9\s\-'%]{1,36})/,
    ];
    for (const re of patterns) {
      const m = line.match(re);
      if (!m) continue;
      const value = m[1];
      const label = squeeze(m[2]).replace(/\s+(and|with|from|for|in|across|the|a|an)\s*$/i, '').slice(0, 36);
      const key = `${value}|${label.toLowerCase()}`;
      if (!label || seen.has(key)) continue;
      seen.add(key);
      found.push({ value, label });
      break;
    }
    if (found.length >= limit) break;
  }
  return found;
}

const PURPOSE_LABEL = { briefing: 'BRIEFING', comparison: 'COMPARISON', trend: 'TREND', status: 'STATUS', list: 'LIST' };

// A validated plan (plan.js) as the sections the layouts below already draw. Tables are the answer's own, by number;
// the first "figures" slide becomes the Key figures slide, any further one becomes bullets.
function planSections(plan, tables) {
  const asBullet = (text) => ({ kind: 'bullet', runs: [{ text, options: {} }], text, number: 0 });
  const out = [];
  let figures = null;
  for (const sl of plan.slides) {
    if (sl.layout === 'figures') {
      if (!figures) { figures = sl.figures; continue; }
      out.push({ title: sl.title, notes: sl.notes, icon: sl.icon, items: sl.figures.map((f) => asBullet(`${f.value} ${f.label}`)) });
    } else if (sl.layout === 'picture') {
      out.push({ title: sl.title, notes: sl.notes, icon: sl.icon, picture: sl.image, caption: sl.caption, items: [] });
    } else if (sl.layout === 'table') {
      const items = [];
      if (sl.says) items.push({ kind: 'text', runs: [{ text: sl.says, options: {} }], text: sl.says });
      items.push(tables[sl.table]);
      out.push({ title: sl.title, notes: sl.notes, icon: sl.icon, items });
    } else out.push({ title: sl.title, notes: sl.notes, icon: sl.icon, items: sl.bullets.map(asBullet) });
  }
  plan.figures = figures;
  return out;
}

// ---- Motion: written into the finished file ------------------------------------------------------------
// plan[i] is slide i+1's list of steps; a step is the shapes that enter together: { name, fx: 'fade'|'wipe', text?, bg? }.
const FX = {
  fade: { preset: 10, subtype: 0, filter: 'fade', dur: 450 },
  wipe: { preset: 22, subtype: 1, filter: 'wipe(up)', dur: 380 }, // rises from its base, as the mark's bars do in the app
};

function timingXml(steps) {
  let id = 2; // 1 is the root, 2 the main sequence
  const next = () => ++id;
  const outer = next();
  let at = 0;
  const groups = steps.map((step) => {
    const start = at;
    at += Math.max(...step.map((s) => FX[s.fx].dur)) + 120;
    const group = next();
    const effects = step.map((s, k) => {
      const fx = FX[s.fx];
      return `<p:par><p:cTn id="${next()}" presetID="${fx.preset}" presetClass="entr" presetSubtype="${fx.subtype}" fill="hold" grpId="0" nodeType="${k ? 'withEffect' : 'afterEffect'}"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>` +
        `<p:set><p:cBhvr><p:cTn id="${next()}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="${s.spid}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>` +
        `<p:animEffect transition="in" filter="${fx.filter}"><p:cBhvr><p:cTn id="${next()}" dur="${fx.dur}"/><p:tgtEl><p:spTgt spid="${s.spid}"/></p:tgtEl></p:cBhvr></p:animEffect>` +
        '</p:childTnLst></p:cTn></p:par>';
    }).join('');
    return `<p:par><p:cTn id="${group}" fill="hold"><p:stCondLst><p:cond delay="${start}"/></p:stCondLst><p:childTnLst>${effects}</p:childTnLst></p:cTn></p:par>`;
  }).join('');
  const built = steps.flat().filter((s) => s.text).map((s) => `<p:bldP spid="${s.spid}" grpId="0"${s.bg ? ' animBg="1"' : ''}/>`).join('');
  // The first group starts with the slide (no click): that is what the onBegin condition on the sequence says.
  return '<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>' +
    '<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>' +
    `<p:par><p:cTn id="${outer}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst><p:childTnLst>${groups}</p:childTnLst></p:cTn></p:par>` +
    '</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>' +
    `</p:childTnLst></p:cTn></p:par></p:tnLst>${built ? `<p:bldLst>${built}</p:bldLst>` : ''}</p:timing>`;
}

async function animate(buffer, plan) {
  const zip = await JSZip.loadAsync(buffer);
  for (let i = 0; i < plan.length; i++) {
    const file = zip.file(`ppt/slides/slide${i + 1}.xml`);
    if (!file) continue;
    let xml = await file.async('string');
    // transition and timing must be the slide's last children; a slide that already ends in an extension list is left alone
    if (!xml.endsWith('</p:sld>') || xml.endsWith('</p:extLst></p:sld>') || xml.includes('<p:timing')) continue;
    // a shape's id is found by the name it was given while the slide was built; one that is missing is skipped
    const steps = plan[i]
      .map((step) => step.map((s) => ({ ...s, spid: xml.match(new RegExp(`<p:cNvPr id="(\\d+)" name="${s.name}"`))?.[1] })).filter((s) => s.spid))
      .filter((step) => step.length);
    const extra = '<p:transition spd="med"><p:fade/></p:transition>' + (steps.length ? timingXml(steps) : '');
    xml = xml.slice(0, -'</p:sld>'.length) + extra + '</p:sld>';
    zip.file(`ppt/slides/slide${i + 1}.xml`, xml);
  }
  // pptxgenjs writes folder entries into the zip, and some cloud viewers refuse a .pptx that has them, so the
  // files are copied into a fresh zip without them (removing a folder entry in place would remove its files)
  const out = new JSZip();
  for (const [name, entry] of Object.entries(zip.files)) {
    if (!entry.dir) out.file(name, await entry.async('nodebuffer'), { createFolders: false });
  }
  return out.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

router.post('/pptx', async (req, res) => {
  const { title, question, markdown, coverage, theme, database, context, plan: givenPlan, preview, pictures: rawPictures } = req.body || {};
  const pictures = cleanPictures(rawPictures);
  if (typeof markdown !== 'string' || !markdown.trim()) return res.status(400).json({ error: 'markdown is required' });

  try {
    // Click -> read the answer in its context first (plan.js). No plan (switched off, failed, not trusted) = the
    // deck is cut from the answer's own headings, as before.
    const original = sections(markdown);
    const tables = original.flatMap((s) => s.items.filter((i) => i.kind === 'table'));
    // a plan changed in the Redesign chat comes back from the panel; it is checked against the answer again
    const plan = (givenPlan && validatePlan(givenPlan, { markdown, question, tables, pictures }))
      || await planDeck({ user: req.user, title, question, markdown, tables, coverage, database, context }).catch((err) => { console.warn('pptx plan:', err.message); return null; });
    const secs = plan ? planSections(plan, tables) : original;
    // an unknown or missing theme name gets the default look; the plan's pick beats the client's keyword guess
    const themeName = plan?.theme && THEME_IDS.includes(plan.theme) ? plan.theme : theme;
    const T = plan?.colors ? deckColors(plan.colors) : Object.hasOwn(THEMES, String(themeName)) ? THEMES[themeName] : THEMES.prism;
    const { INK, MUTED, ACCENT, SOFT, PALE, LINE, MINT, DIM, FAINT, BEAM } = T;
    const BARS = T.BARS.map((color, i) => [color, BAR_HEIGHTS[i]]); // colour, height
    const key = plan?.takeaway || keySentence(secs);
    const covers = coverageLine(coverage);
    const today = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
    const footer = `Prism · Akanksha Foundation · ${today}`;
    if (preview) {
      // what the panel draws: the same slides, as data (no file)
      const kpis = plan?.figures?.length ? plan.figures : extractKpis(secs, 4);
      const slides = [{ type: 'cover', label: plan ? (PURPOSE_LABEL[plan.purpose] || 'BRIEFING') : 'QUESTION', title: plan?.headline || squeeze(title || question || 'Prism answer').slice(0, 120), text: key, question: squeeze(question).slice(0, 300) }];
      if (kpis.length >= 2) slides.push({ type: 'figures', title: 'Key figures', figures: kpis.map((k) => ({ value: k.value, label: k.label, icon: k.icon || '' })) });
      for (const sec of secs) {
        if (sec.picture) { if (pictures.has(sec.picture)) slides.push({ type: 'picture', title: sec.title, image: sec.picture, caption: sec.caption || '', icon: sec.icon || '', notes: sec.notes || '' }); continue; }
        const table = sec.items.find((i) => i.kind === 'table');
        slides.push({
          type: 'section', title: sec.title || 'The figures', notes: sec.notes || '', icon: sec.icon || '',
          points: sec.items.filter((i) => i.kind !== 'table').map((i) => i.text).filter(Boolean).slice(0, 8),
          table: table ? { header: table.header, rows: table.rows.slice(0, ROWS_PER_SLIDE), total: table.rows.length } : null,
        });
      }
      slides.push({ type: 'end', title: 'Where these figures come from', text: `From the Akanksha Foundation's records as they stood on ${today}.${covers ? ` ${covers}.` : ''} Prism is AI-powered and can make mistakes: cross-check before you rely on them.` });
      return res.json({ plan, planned: !!plan, colors: { ink: INK, muted: MUTED, accent: ACCENT, soft: SOFT, mint: MINT, faint: FAINT, bars: T.BARS }, slides });
    }

    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_WIDE';
    pptx.author = 'Prism';
    pptx.company = 'Akanksha Foundation';
    pptx.title = squeeze(title || question || 'Prism answer').slice(0, 120);
    // The content layout: white, the mark's four bars small in the top right corner, footer and slide number.
    const corner = BARS.map(([color, h], i) => ({ rect: { x: W - MX - 0.62 + i * 0.17, y: 0.5 + (70 - h) * 0.0065, w: 0.12, h: h * 0.0065, fill: { color } } }));
    pptx.defineSlideMaster({
      title: 'PRISM',
      background: { color: WHITE },
      objects: [...corner, { text: { text: footer, options: { x: MX, y: H - 0.5, w: 8, h: 0.3, margin: 0, fontFace: FONT, fontSize: 10, color: MUTED } } }],
      slideNumber: { x: W - MX - 0.6, y: H - 0.5, w: 0.6, h: 0.3, fontFace: FONT, fontSize: 10, color: MUTED, align: 'right' },
    });

    const motion = []; // per slide: the steps of its entrance
    let names = 0;
    const named = (step, fx, more = {}) => { const name = `pz${++names}`; step.push({ name, fx, ...more }); return name; };
    let curNotes = ''; // speaker notes of the section being drawn (from the plan)
    const add = (opts) => { motion.push([]); const slide = pptx.addSlide(opts); if (curNotes) slide.addNotes(curNotes); return slide; };
    const steps = () => motion[motion.length - 1];
    const count = () => motion.length;

    // The Prism mark from shapes: a beam enters a glass prism and comes out as four bars. `s` is its height in inches.
    const mark = (slide, x, y, s) => {
      const u = s / 70;
      slide.addShape(pptx.ShapeType.line, { x, y: y + s * 0.62, w: s * 0.3, h: 0, line: { color: BEAM, width: 3 } });
      slide.addShape(pptx.ShapeType.triangle, { x: x + s * 0.22, y: y + s * 0.3, w: s * 0.62, h: s * 0.62, fill: { color: SOFT }, line: { color: WHITE, width: 2.25 } });
      BARS.forEach(([color, h], i) => {
        const step = [];
        slide.addShape(pptx.ShapeType.roundRect, { x: x + s * 0.98 + i * s * 0.2, y: y + (70 - h) * u, w: s * 0.15, h: h * u, rectRadius: 0.03, fill: { color }, line: { color, width: 0 }, objectName: named(step, 'wipe') });
        steps().push(step);
      });
    };

    // 1. Opening: the question and the takeaway, on Prism's dark plum.
    curNotes = plan && question ? `Question asked on Prism: ${squeeze(question).slice(0, 400)}` : '';
    const first = add();
    curNotes = '';
    first.background = { color: INK };
    mark(first, MX, 0.65, 1.25);
    first.addText(plan ? (PURPOSE_LABEL[plan.purpose] || 'BRIEFING') : 'QUESTION', { x: MX, y: 2.35, w: 4, h: 0.35, margin: 0, isTextBox: true, fontFace: FONT, fontSize: 13, bold: true, color: MINT, charSpacing: 3 });
    { const step = []; first.addText(squeeze((plan && plan.headline) || question || title || 'Prism answer').slice(0, 400), { x: MX, y: 2.75, w: W - 2 * MX, h: 1.95, margin: 0, isTextBox: true, fontFace: FONT, fontSize: 36, bold: true, color: WHITE, valign: 'top', fit: 'shrink', objectName: named(step, 'fade', { text: true }) }); steps().push(step); }
    if (key) {
      const step = [];
      const body = [{ text: key, options: { fontSize: 20, color: INK, breakLine: !!covers } }];
      if (covers) body.push({ text: covers, options: { fontSize: 13, color: MUTED } });
      first.addText(body, { shape: pptx.ShapeType.roundRect, rectRadius: 0.14, x: MX, y: 4.95, w: W - 2 * MX, h: 1.55, margin: 16, fill: { color: SOFT }, line: { color: SOFT, width: 0 }, fontFace: FONT, valign: 'middle', paraSpaceAfter: 6, fit: 'shrink', objectName: named(step, 'fade', { text: true, bg: true }) });
      steps().push(step);
    }
    first.addText(footer, { x: MX, y: H - 0.5, w: 8, h: 0.3, margin: 0, isTextBox: true, fontFace: FONT, fontSize: 10, color: DIM });

    // A content slide's title, with the section's number in an amber disc.
    let sectionNo = 0;
    // the round badge holds the slide's icon when the plan gave one, else its number
    const heading = (slide, text, number, icon = '') => {
      slide.addText(icon || String(number), { shape: pptx.ShapeType.ellipse, x: MX, y: 0.55, w: 0.72, h: 0.72, margin: 0, fill: { color: ACCENT }, line: { color: ACCENT, width: 0 }, fontFace: FONT, fontSize: icon ? 24 : 20, bold: true, color: INK, align: 'center', valign: 'middle' });
      slide.addText(squeeze(text) || 'Answer', { x: MX + 0.95, y: 0.45, w: W - 2 * MX - 2.0, h: 0.92, margin: 0, isTextBox: true, fontFace: FONT, fontSize: 34, bold: true, color: INK, valign: 'middle', fit: 'shrink' });
    };

    const titledSecs = secs.filter((s) => s.title);
    // 1b. Agenda — Claude-style overview when there are several titled sections
    if (titledSecs.length >= 3 && count() < MAX_SLIDES) {
      const slide = add({ masterName: 'PRISM' });
      heading(slide, 'On this deck', ++sectionNo);
      const cols = titledSecs.length > 6 ? 2 : 1;
      const cardW = cols === 1 ? W - 2 * MX : (W - 2 * MX - GAP) / 2;
      titledSecs.slice(0, 10).forEach((s, i) => {
        const col = cols === 1 ? 0 : i % 2;
        const row = cols === 1 ? i : Math.floor(i / 2);
        const x = MX + col * (cardW + GAP);
        const y = BODY_TOP + row * 0.72;
        if (y + 0.6 > BODY_BOTTOM) return;
        const step = [];
        slide.addText(String(i + 1), { shape: pptx.ShapeType.ellipse, x, y: y + 0.05, w: 0.42, h: 0.42, margin: 0, fill: { color: BARS[i % 4][0] }, line: { color: BARS[i % 4][0], width: 0 }, fontFace: FONT, fontSize: 12, bold: true, color: WHITE, align: 'center', valign: 'middle', objectName: named(step, 'fade', { text: true, bg: true }) });
        slide.addText(s.title.slice(0, 60), { x: x + 0.55, y, w: cardW - 0.55, h: 0.55, margin: 0, isTextBox: true, fontFace: FONT, fontSize: 18, bold: true, color: INK, valign: 'middle', fit: 'shrink', objectName: named(step, 'fade', { text: true }) });
        steps().push(step);
      });
    }

    // 1c. Key figures — big number cards when the answer has clear stats
    const kpis = plan?.figures?.length ? plan.figures : extractKpis(secs, 4);
    if (kpis.length >= 2 && count() < MAX_SLIDES) {
      const slide = add({ masterName: 'PRISM' });
      heading(slide, 'Key figures', ++sectionNo);
      const n = kpis.length;
      const cols = n === 3 ? 3 : 2;
      const rows = Math.ceil(n / cols);
      const cardW = (W - 2 * MX - GAP * (cols - 1)) / cols;
      const cardH = Math.min(2.4, (BODY_BOTTOM - BODY_TOP - GAP * (rows - 1)) / rows);
      kpis.forEach((k, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = MX + col * (cardW + GAP);
        const y = BODY_TOP + row * (cardH + GAP);
        const step = [];
        slide.addShape(pptx.ShapeType.roundRect, { x, y, w: cardW, h: cardH, rectRadius: 0.12, fill: { color: PALE }, line: { color: LINE, width: 0.75 }, objectName: named(step, 'fade', { bg: true }) });
        slide.addShape(pptx.ShapeType.rect, { x, y, w: 0.12, h: cardH, fill: { color: BARS[i % 4][0] }, line: { color: BARS[i % 4][0], width: 0 } });
        slide.addText(k.value, { x: x + 0.28, y: y + cardH * 0.18, w: cardW - 0.45, h: cardH * 0.42, margin: 0, isTextBox: true, fontFace: FONT, fontSize: n > 3 ? 32 : 40, bold: true, color: INK, valign: 'middle', fit: 'shrink', objectName: named(step, 'fade', { text: true }) });
        if (k.icon) slide.addText(k.icon, { x: x + cardW - 0.85, y: y + 0.15, w: 0.65, h: 0.6, margin: 0, isTextBox: true, fontSize: 26, align: 'right', valign: 'top' });
        slide.addText(k.label, { x: x + 0.28, y: y + cardH * 0.58, w: cardW - 0.45, h: cardH * 0.28, margin: 0, isTextBox: true, fontFace: FONT, fontSize: 16, color: MUTED, valign: 'top', fit: 'shrink' });
        steps().push(step);
      });
    }

    // 2. One slide per section: short bullets as a Claude-style card grid; longer points stacked; tables alone.
    for (const sec of secs) {
      curNotes = sec.notes || '';
      if (sec.picture) {
        // a photo the person added: as large as the slide allows, its shape kept, the caption under it
        const pic = pictures.get(sec.picture);
        if (!pic || count() >= MAX_SLIDES) continue;
        const slide = add({ masterName: 'PRISM' });
        heading(slide, sec.title, ++sectionNo, sec.icon);
        const boxH = BODY_BOTTOM - BODY_TOP - (sec.caption ? 0.45 : 0);
        const boxW = W - 2 * MX;
        const scale = Math.min(boxW / pic.w, boxH / pic.h);
        const w = pic.w * scale, h = pic.h * scale;
        const step = [];
        slide.addImage({ data: pic.data.replace(/^data:/, ''), x: MX + (boxW - w) / 2, y: BODY_TOP, w, h, altText: sec.caption || pic.caption || sec.title, objectName: named(step, 'fade') });
        steps().push(step);
        if (sec.caption) slide.addText(sec.caption, { x: MX, y: BODY_TOP + h + 0.1, w: boxW, h: 0.35, margin: 0, isTextBox: true, fontFace: FONT, fontSize: 14, color: MUTED, align: 'center', fit: 'shrink' });
        continue;
      }
      let pending = []; // text and bullets waiting for a slide
      let intro = ''; // the sentence just before a table
      let part = 0;
      let numbered = false;
      const number = () => { if (!numbered) { numbered = true; sectionNo++; } return sectionNo; };
      // how tall a card must be for its text: Calibri at 17 pt runs to about 95 characters a line across the
      // slide (88 beside a dot), each line 0.29 inches, plus the card's padding. Cautious, since nothing shrinks to fit.
      const need = (it) => Math.max(0.8, Math.ceil(it.text.length / (it.kind === 'bullet' ? 86 : 93)) * 0.29 + 0.48);
      const flush = () => {
        if (!pending.length) return;
        // skip a slide that would only repeat the takeaway already on the opening slide
        if (pending.length === 1 && pending[0].kind === 'text' && key.startsWith(pending[0].text.slice(0, 80)) && pending[0].text.length <= key.length + 5) { pending = []; return; }

        // Claude-style 2×2 (or 2-col) grid when every point is a short bullet
        const shortBullets = pending.length >= 2 && pending.length <= 6
          && pending.every((it) => it.kind === 'bullet' && it.text.length <= 110);
        if (shortBullets && count() < MAX_SLIDES) {
          const slide = add({ masterName: 'PRISM' });
          heading(slide, (sec.title || 'Answer') + (part ? ' (continued)' : ''), number(), sec.icon);
          part++;
          const cols = pending.length === 3 ? 3 : 2;
          const rows = Math.ceil(pending.length / cols);
          const cardW = (W - 2 * MX - GAP * (cols - 1)) / cols;
          const cardH = Math.min(2.2, (BODY_BOTTOM - BODY_TOP - GAP * (rows - 1)) / rows);
          pending.forEach((it, i) => {
            const col = i % cols;
            const row = Math.floor(i / cols);
            const x = MX + col * (cardW + GAP);
            const y = BODY_TOP + row * (cardH + GAP);
            const step = [];
            slide.addShape(pptx.ShapeType.roundRect, { x, y, w: cardW, h: cardH, rectRadius: 0.12, fill: { color: PALE }, line: { color: LINE, width: 0.75 }, objectName: named(step, 'fade', { bg: true }) });
            slide.addShape(pptx.ShapeType.ellipse, { x: x + 0.18, y: y + 0.22, w: 0.4, h: 0.4, fill: { color: BARS[i % 4][0] }, line: { color: BARS[i % 4][0], width: 0 } });
            slide.addText(it.number ? String(it.number) : String(i + 1), { x: x + 0.18, y: y + 0.22, w: 0.4, h: 0.4, margin: 0, isTextBox: true, fontFace: FONT, fontSize: 12, bold: true, color: WHITE, align: 'center', valign: 'middle' });
            const runs = (it.runs.length ? it.runs : [{ text: it.text, options: {} }]).map((r) => ({ text: r.text, options: { ...r.options } }));
            slide.addText(runs, { x: x + 0.7, y: y + 0.18, w: cardW - 0.9, h: cardH - 0.36, margin: 0, isTextBox: true, fontFace: FONT, fontSize: 16, color: INK, valign: 'middle', fit: 'shrink', objectName: named(step, 'fade', { text: true }) });
            steps().push(step);
          });
          pending = [];
          return;
        }

        let page = [], used = 0;
        const emit = () => {
          if (!page.length || count() >= MAX_SLIDES) { page = []; used = 0; return; }
          const slide = add({ masterName: 'PRISM' });
          heading(slide, (sec.title || 'Answer') + (part ? ' (continued)' : ''), number(), sec.icon);
          part++;
          let y = BODY_TOP;
          page.forEach((it, n) => {
            const h = Math.min(need(it), BODY_BOTTOM - y);
            const step = [];
            const dot = it.kind === 'bullet';
            if (dot) slide.addText(it.number ? String(it.number) : '', { shape: pptx.ShapeType.ellipse, x: MX + 0.13, y: y + h / 2 - 0.23, w: 0.46, h: 0.46, margin: 0, fill: { color: BARS[n % 4][0] }, line: { color: BARS[n % 4][0], width: 0 }, fontFace: FONT, fontSize: 13, bold: true, color: WHITE, align: 'center', valign: 'middle', objectName: named(step, 'fade', { text: true, bg: true }) });
            const runs = (it.runs.length ? it.runs : [{ text: it.text, options: {} }]).map((r) => ({ text: r.text, options: { ...r.options } }));
            slide.addText(runs, { shape: pptx.ShapeType.roundRect, rectRadius: 0.1, x: MX + (dot ? 0.85 : 0), y, w: W - 2 * MX - (dot ? 0.85 : 0), h, margin: 14, fill: { color: PALE }, line: { color: LINE, width: 0.75 }, fontFace: FONT, fontSize: 17, color: INK, valign: 'middle', fit: 'shrink', objectName: named(step, 'fade', { text: true, bg: true }) });
            steps().push(step);
            y += h + GAP;
          });
          page = []; used = 0;
        };
        for (const it of pending) {
          const h = need(it) + GAP;
          if (page.length && (used + h > BODY_BOTTOM - BODY_TOP + GAP || page.length >= 5)) emit();
          page.push(it); used += h;
        }
        emit();
        pending = [];
      };

      for (const it of sec.items) {
        if (it.kind !== 'table') { pending.push(it); if (it.kind === 'text') intro = it.text; continue; }
        // a sentence that only leads into the table goes on the table's slide, not on a slide of its own
        const lead = pending.length && pending[pending.length - 1].kind === 'text' ? pending.pop().text : '';
        flush();
        const says = (lead || intro || key).slice(0, 300);
        const cols = it.header.length;
        const pages = Math.max(1, Math.ceil(it.rows.length / ROWS_PER_SLIDE));
        const per = Math.ceil(it.rows.length / pages) || 1;
        const fontSize = Math.min(cols <= 4 ? 14 : cols <= 6 ? 12 : cols <= 9 ? 10 : 8, per > 10 ? 11 : 14);
        const rowH = per > 10 ? 0.27 : 0.34; // fixed, so the table's foot is known and the coverage line sits clear of it
        const numeric = it.header.map((_, c) => it.rows.length > 0 && it.rows.every((r) => r[c] === '' || /^[-+]?[\d,]*\.?\d+%?$/.test(r[c] || '')));
        const alignOf = (c) => (it.align[c] === 'right' || numeric[c] ? 'right' : it.align[c] === 'center' ? 'center' : 'left');
        // columns share the width by how long their text is, so a rank column is narrow and a name column wide
        const weight = it.header.map((h, c) => Math.min(40, Math.max(5, h.length, ...it.rows.map((r) => (r[c] || '').length))) + 2);
        const total = weight.reduce((a, b) => a + b, 0);
        for (let p = 0; p < pages && count() < MAX_SLIDES; p++) {
          const slide = add({ masterName: 'PRISM' });
          heading(slide, (sec.title || 'The figures') + (pages > 1 ? ` (${p + 1} of ${pages})` : ''), number(), sec.icon);
          if (says) { const step = []; slide.addText(says, { x: MX, y: 1.55, w: W - 2 * MX, h: 0.55, margin: 0, isTextBox: true, fontFace: FONT, fontSize: 16, color: INK, valign: 'top', fit: 'shrink', objectName: named(step, 'fade', { text: true }) }); steps().push(step); }
          const rows = [
            it.header.map((h, c) => ({ text: h, options: { bold: true, fill: { color: INK }, color: WHITE, align: alignOf(c) } })),
            ...it.rows.slice(p * per, (p + 1) * per).map((r, n) => it.header.map((_, c) => ({ text: r[c] ?? '', options: { color: INK, align: alignOf(c), fill: { color: n % 2 ? PALE : WHITE } } }))),
          ];
          const step = [];
          slide.addTable(rows, { x: MX, y: says ? 2.2 : 1.75, w: W - 2 * MX, rowH, colW: weight.map((x) => ((W - 2 * MX) * x) / total), fontFace: FONT, fontSize, border: { type: 'solid', pt: 0.75, color: LINE }, margin: [1, 8, 1, 8], valign: 'middle', autoPage: false, objectName: named(step, 'fade') });
          steps().push(step);
          if (covers) slide.addText(covers, { x: MX, y: H - 0.92, w: W - 2 * MX, h: 0.32, margin: 0, isTextBox: true, fontFace: FONT, fontSize: 11, italic: true, color: MUTED, valign: 'middle', fit: 'shrink' });
        }
        intro = '';
      }
      flush();
    }

    curNotes = '';
    // 3. Closing: where this came from, on the same dark plum as the opening.
    const last = add();
    last.background = { color: INK };
    mark(last, MX, 2.0, 1.25);
    { const step = []; last.addText('Asked on Prism', { x: MX, y: 3.6, w: W - 2 * MX, h: 0.9, margin: 0, isTextBox: true, fontFace: FONT, fontSize: 40, bold: true, color: WHITE, valign: 'middle', objectName: named(step, 'fade', { text: true }) }); steps().push(step); }
    last.addText(`These figures are from the Akanksha Foundation's records as they stood on ${today}.${covers ? ` ${covers}.` : ''} Prism is AI-powered and can make mistakes: cross-check before you rely on them.`, { x: MX, y: 4.55, w: W - 2 * MX - 2, h: 1.2, margin: 0, isTextBox: true, fontFace: FONT, fontSize: 16, color: FAINT, valign: 'top', fit: 'shrink' });

    const built = await pptx.write({ outputType: 'nodebuffer' });
    // If the motion cannot be added, the plain deck is still a good deck.
    const buffer = await animate(built, motion).catch((err) => { console.warn('pptx export: sent without animations:', err.message); return built; });
    await keepDownload(req, res, { format: 'pptx', variant: plan?.colors ? 'custom' : (Object.hasOwn(THEMES, String(themeName)) ? String(themeName) : 'prism'), title: safeName(title || question), buffer });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName(title || question)}.pptx"`);
    res.send(buffer);
  } catch (err) {
    console.error('pptx export error:', err);
    res.status(500).json({ error: 'Could not build the slides' });
  }
});

export default router;
