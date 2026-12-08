// Export module: generators for Word/Docs, Excel/Sheets, slides, and PDF, plus mid-chat creation
// tools (user request, Dec 2026). Cost rule: pick ONE format that fits the ask, run only that tool.
// Hard rule: if they name PPT/slides/Excel/PDF/Word, the wrong create_* tool is refused so the model
// must call the matching one (avoids "I mistakenly made a Word file" after a PPT ask).
// Switch off with module.export.enabled = 0.
import { Router } from 'express';
import docx from './docx.js';
import pptx from './pptx.js';
import xlsx from './xlsx.js';
import pdf from './pdf.js';

const router = Router();
router.use(docx);
router.use(pptx);
router.use(xlsx);
router.use(pdf);

const FORMAT_LABEL = {
  docx: 'Word / Google Docs',
  pptx: 'slides / Google Slides (PowerPoint)',
  xlsx: 'Excel / Google Sheets',
  pdf: 'PDF',
};

const TOOL_FOR = {
  docx: 'create_docs',
  pptx: 'create_slides',
  xlsx: 'create_excel',
  pdf: 'create_pdf',
};

// Lean caps: Excel is almost only a table; slides are short bullets; Docs/PDF allow a fuller write-up.
const MAX_BY_FORMAT = { xlsx: 40_000, pptx: 30_000, docx: 80_000, pdf: 80_000 };

const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Formats the person named in the question (may be more than one). */
export function askedFormats(question) {
  const s = String(question || '').toLowerCase();
  const hits = [];
  // Hard signals — order matters only for ties elsewhere; all that match are kept.
  if (/\b(excel|spreadsheet|workbooks?|google\s*sheets?|xlsx|csv)\b|\.xlsx\b/.test(s)) hits.push('xlsx');
  // pptx/ppt must be listed: \bppt\b does not match "pptx" (x continues the word).
  if (/\b(slides?|slide\s*deck|power\s*points?|pptx|ppt|pp\.?t\.?x?|google\s*slides?|as\s+slides|as\s+a\s+(ppt|pptx|deck|presentation)|presentation)\b|\.pptx\b/.test(s)) {
    hits.push('pptx');
  }
  if (/\b(pdf)\b|\.pdf\b/.test(s)) hits.push('pdf');
  if (/\b(word|google\s*docs?|docx|ms\s*word|as\s+a\s+doc(ument)?)\b|\.docx\b/.test(s)) hits.push('docx');
  // Soft "document/report" only when no hard format was named (never override PPT/Excel/PDF).
  if (!hits.length && /\b(document|write-?up|report)\b/.test(s)) hits.push('docx');
  return [...new Set(hits)];
}

export function wantsMultipleFormats(question) {
  const hits = askedFormats(question);
  if (hits.length >= 2) return true;
  const s = String(question || '');
  return /\b(both|all (four|formats|of them)|each (as|in|format)|as well as|plus a |and a (pdf|word|excel|slide|ppt))\b/i.test(s);
}

/** Single best format when the person did not name one (or named several — returns null). */
export function suggestFormat(question) {
  const hits = askedFormats(question);
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) return null;
  const s = String(question || '').toLowerCase();
  if (/\b(list|roster|all schools|names of|table of|export (the|all)|give me (all|every))\b/.test(s)) return 'xlsx';
  if (/\b(present|briefing|for (the |our )?meeting|pitch|deck)\b/.test(s)) return 'pptx';
  if (/\b(print|archive|attach(ment)?|email as|fixed layout)\b/.test(s)) return 'pdf';
  return 'docx';
}

/** Latest user text, plus recent user turns so short follow-ups ("as PPT") still see format words. */
function formatIntentText(ctx) {
  const primary = ctx.formatQuestion || ctx.question || '';
  return primary;
}

function reasonFor(format, question, remapped) {
  if (remapped) return `Chose ${FORMAT_LABEL[format]} to match what you asked.`;
  const hits = askedFormats(question);
  if (hits[0] === format) return `Matched your request for ${FORMAT_LABEL[format]}.`;
  if (format === 'xlsx') return 'Chose Excel / Sheets — best for a list or table.';
  if (format === 'pptx') return 'Chose slides — best for a short briefing.';
  if (format === 'pdf') return 'Chose PDF — best for print or a fixed shareable copy.';
  return 'Chose Word / Docs — best for a written report.';
}

function packageFile(input, ctx, toolFormat) {
  const question = formatIntentText(ctx);
  const extras = (ctx.extras ||= {});
  const list = Array.isArray(extras.reports) ? extras.reports : (extras.report ? [extras.report] : []);

  // Cost guard: one file per turn unless they clearly asked for more than one format.
  if (list.length >= 1 && !wantsMultipleFormats(question)) {
    return {
      content:
        'A downloadable file was already prepared this turn. Do not call another create_* tool. ' +
        'Tell the person the file is ready; they can use the under-answer buttons if they want a different format of the on-screen answer.',
      isError: true,
      ui: { reports: list, report: extras.report },
    };
  }

  const explicit = askedFormats(question);
  const suggested = suggestFormat(question);

  // Hard refuse: they named a format and this is the wrong tool. Do not silently save as Word when they asked for PPT —
  // force create_slides (etc.) so the markdown is shaped for that file.
  if (explicit.length === 1 && explicit[0] !== toolFormat) {
    const want = explicit[0];
    return {
      content:
        `Wrong tool. The person asked for ${FORMAT_LABEL[want]}, not ${FORMAT_LABEL[toolFormat]}. ` +
        `Call ${TOOL_FOR[want]} now with content shaped for that format. Do not call ${TOOL_FOR[toolFormat]}. ` +
        'Do not apologise about a system fault — just call the correct tool.',
      isError: true,
      ui: {},
    };
  }
  if (explicit.length > 1 && !explicit.includes(toolFormat)) {
    return {
      content:
        `Wrong tool. The person asked for ${explicit.map((f) => FORMAT_LABEL[f]).join(' and ')}. ` +
        `Call ${TOOL_FOR[explicit[0]]} (and the other matching create_* only if they want more than one). Do not call ${TOOL_FOR[toolFormat]}.`,
      isError: true,
      ui: {},
    };
  }

  // Soft remap only when they did not name a format (e.g. "list of schools" → Excel).
  let format = toolFormat;
  let remapped = false;
  if (!explicit.length && suggested && suggested !== toolFormat) {
    format = suggested;
    remapped = true;
  }

  const title = clean(input?.title, 160);
  const markdown = typeof input?.markdown === 'string' ? input.markdown.trim() : '';
  if (!title) throw new Error('title is required');
  if (!markdown) throw new Error('markdown is required');
  const maxMd = MAX_BY_FORMAT[format] || 80_000;
  if (markdown.length > maxMd) {
    throw new Error(`markdown is too long for ${FORMAT_LABEL[format]} (max ${maxMd} characters). Shorten it: Excel = table only; slides = short bullets; Docs/PDF = brief sections.`);
  }

  const autoNote = reasonFor(format, question, remapped);
  const note = clean(input?.note, 200) || autoNote;
  const report = {
    title,
    format,
    markdown,
    note,
    suggested: format,
    id: `${format}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  };
  list.push(report);
  extras.reports = list;
  extras.report = report;

  const remapLine = remapped
    ? ` Used ${FORMAT_LABEL[format]} instead of ${FORMAT_LABEL[toolFormat]} because that fits an unnamed ask better.`
    : '';
  return {
    content:
      `File ready as ${FORMAT_LABEL[format]}: "${title}".${remapLine} ` +
      'Say in one short sentence that it is ready and which format. Do not call another create_* tool this turn. Do not paste the full file body into the chat.',
    ui: { report, reports: list },
  };
}

const bodyProps = {
  title: { type: 'string', description: 'Short title, plain words, no file extension.' },
  markdown: {
    type: 'string',
    description:
      'Body in Markdown. Excel: one Markdown table of the rows only. Slides: short ## sections and bullets. Docs/PDF: brief headings and tables. Do not pad with long prose the person did not ask for.',
  },
  note: { type: 'string', description: 'Optional one-line note on the download card (why this format). Plain words.' },
};

function makeTool(name, format, description) {
  return {
    definition: {
      name,
      description,
      input_schema: {
        type: 'object',
        properties: bodyProps,
        required: ['title', 'markdown'],
        additionalProperties: false,
      },
      strict: true,
    },
    describe: () => ({}),
    async execute(input, ctx) {
      return packageFile(input, ctx, format);
    },
  };
}

export default {
  name: 'export',
  order: 25,

  hooks: {
    // Own copy of the question so format checks do not depend on the learned module, and short
    // follow-ups ("create it as PPT") still see format words from the last few user turns.
    beforeRequest(ctx, { messages }) {
      const users = (messages || [])
        .filter((m) => m.role === 'user')
        .map((m) => (typeof m.content === 'string' ? m.content : ''))
        .filter(Boolean);
      const last = users[users.length - 1] || '';
      ctx.question = last;
      ctx.formatQuestion = users.slice(-3).join('\n');
    },
  },

  prompt: () => [{
    text:
      'File creation (cost-saving). When the person asks for a downloadable file, choose ONE format and call exactly one tool after you have the figures. Never create two files unless they clearly asked for more than one format (e.g. "Excel and PDF").\n' +
      'Hard format words — never ignore these:\n' +
      '- PPT, PPTX, PowerPoint, slides, slide deck, presentation, Google Slides → ONLY create_slides (never create_docs).\n' +
      '- Excel, spreadsheet, Google Sheets, CSV → ONLY create_excel.\n' +
      '- PDF → ONLY create_pdf.\n' +
      '- Word, Google Docs, .docx → ONLY create_docs.\n' +
      'If a follow-up says "create it as slides" / "as PPT" / "make the PPT", that overrides any earlier file: call create_slides.\n' +
      'If you call the wrong tool, the server refuses it — call the correct one immediately; do not blame the system or invent a Word file when they asked for slides.\n' +
      'When they do not name a format: a list/roster/table → create_excel; a briefing/meeting deck → create_slides; print/archive → create_pdf; a written report → create_docs. Prefer Excel over Docs when the answer is mainly rows.\n' +
      'For create_slides, write like a Claude briefing deck: takeaway first; ## sections; 3–5 one-line bullets; key numbers as **N** label; at most one small table per section; aim for 5–10 content slides.\n' +
      'Markdown must stay lean. Keep the chat reply to one or two sentences. Do not paste the file into the chat. Do not call create_* for ordinary on-screen answers. Follow the data rules (including RAZ cut-offs).',
  }],

  tools: [
    makeTool(
      'create_excel',
      'xlsx',
      'Create ONE Excel file (.xlsx / Google Sheets). Use only for Excel/Sheets/spreadsheet/list asks. Refused if they asked for PPT/slides/Word/PDF.',
    ),
    makeTool(
      'create_docs',
      'docx',
      'Create ONE Word file (.docx / Google Docs). NEVER use when they asked for PPT, slides, PowerPoint, Excel, or PDF — call create_slides / create_excel / create_pdf instead.',
    ),
    makeTool(
      'create_slides',
      'pptx',
      'Create ONE PowerPoint / Google Slides deck. REQUIRED when they say PPT, PPTX, slides, PowerPoint, presentation, or slide deck. Claude-style briefing markdown. Never substitute create_docs.',
    ),
    makeTool(
      'create_pdf',
      'pdf',
      'Create ONE PDF. Use only when they ask for PDF. Refused if they asked for PPT/slides/Excel/Word instead.',
    ),
  ],

  routes: router,
};
