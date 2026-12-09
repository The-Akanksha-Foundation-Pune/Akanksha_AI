// Readings of stored files for the My Files preview (user request, 9 Dec 2026: "as per the doc type use the
// correct viewer"). Excel becomes sheets of cells, PowerPoint becomes slides of positioned shapes the browser draws
// to scale. Word is drawn in the browser from the file itself (docx-preview), PDF by the browser's own viewer.
// Only files Prism built are stored, but every value read here is still treated as text, never as markup.
import ExcelJS from 'exceljs';
import JSZip from 'jszip';

const MAX_ROWS = 500;
const MAX_COLS = 40;
const MAX_SLIDES = 60;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024; // all pictures of one deck together

// ---------- Excel ----------

const argb = (c) => (typeof c?.argb === 'string' && /^[0-9a-f]{8}$/i.test(c.argb) ? `#${c.argb.slice(2)}` : null);

export async function readWorkbook(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const sheets = [];
  wb.eachSheet((ws) => {
    const total = ws.actualRowCount || ws.rowCount || 0;
    const colCount = Math.min(ws.actualColumnCount || ws.columnCount || 0, MAX_COLS);
    const cols = [];
    for (let c = 1; c <= colCount; c++) cols.push(Math.round(Math.min(Math.max(Number(ws.getColumn(c).width) || 10, 4), 60) * 7.5)); // Excel width units → px
    const rows = [];
    for (let r = 1; r <= Math.min(ws.rowCount, MAX_ROWS); r++) {
      const row = ws.getRow(r);
      const cells = [];
      for (let c = 1; c <= colCount; c++) {
        const cell = row.getCell(c);
        const raw = cell.value;
        const text = raw == null ? '' : String(cell.text ?? '').slice(0, 500);
        const isNumber = typeof raw === 'number' || (raw && typeof raw === 'object' && typeof raw.result === 'number');
        const fill = cell.fill?.type === 'pattern' && cell.fill.pattern === 'solid' ? argb(cell.fill.fgColor) : null;
        cells.push({
          v: text,
          ...(cell.font?.bold ? { b: 1 } : {}),
          ...(cell.font?.italic ? { i: 1 } : {}),
          ...(argb(cell.font?.color) && argb(cell.font.color) !== '#000000' ? { c: argb(cell.font.color) } : {}),
          ...(fill ? { f: fill } : {}),
          ...((cell.alignment?.horizontal || (isNumber ? 'right' : '')) ? { a: cell.alignment?.horizontal || 'right' } : {}),
        });
      }
      rows.push(cells);
    }
    while (rows.length && rows[rows.length - 1].every((c) => !c.v)) rows.pop(); // trailing empty rows
    sheets.push({ name: ws.name, cols, rows, total, cut: total > rows.length, colsCut: (ws.actualColumnCount || 0) > MAX_COLS });
  });
  return { sheets };
}

// ---------- PowerPoint ----------

// A small XML reader: enough for the well-formed OOXML parts PowerPoint and pptxgenjs write.
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m));
function parseXml(xml) {
  const root = { name: '#root', attrs: {}, kids: [] };
  const stack = [root];
  const re = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|([^<]+)/g;
  let m;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[2]) {
      if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
      const attrs = {};
      for (const a of m[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = unescape(a[2] ?? a[3]);
      const node = { name: m[2], attrs, kids: [] };
      top.kids.push(node);
      if (!m[4]) stack.push(node);
    } else if (m[5] != null || m[6] != null) {
      const text = m[5] ?? unescape(m[6]);
      if (text.trim() || top.name === 'a:t') top.kids.push({ name: '#text', text });
    }
  }
  return root;
}
const kid = (n, name) => n?.kids?.find((k) => k.name === name);
const kidsOf = (n, name) => (n?.kids || []).filter((k) => k.name === name);
const path = (n, ...names) => names.reduce((cur, nm) => kid(cur, nm), n);
const textOf = (n) => (n?.kids || []).map((k) => (k.name === '#text' ? k.text : '')).join('');
const num = (v, d = 0) => (v == null || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

// colour of a fill node (solidFill), with its transparency; theme colours fall back to a neutral grey
function colorOf(fill) {
  const c = kid(fill, 'a:srgbClr') || kid(fill, 'a:schemeClr') || kid(fill, 'a:sysClr') || kid(fill, 'a:prstClr');
  if (!c) return null;
  let hex = c.name === 'a:srgbClr' ? c.attrs.val : c.name === 'a:sysClr' ? c.attrs.lastClr : null;
  if (c.name === 'a:schemeClr') hex = { bg1: 'FFFFFF', lt1: 'FFFFFF', tx1: '000000', dk1: '000000', bg2: 'E7E6E6', tx2: '44546A', accent1: '4472C4', accent2: 'ED7D31' }[c.attrs.val] || '7F7F7F';
  if (c.name === 'a:prstClr') hex = { black: '000000', white: 'FFFFFF' }[c.attrs.val] || '7F7F7F';
  if (!/^[0-9a-f]{6}$/i.test(hex || '')) return null;
  const alpha = kid(c, 'a:alpha') ? num(kid(c, 'a:alpha').attrs.val, 100000) / 100000 : 1;
  return alpha >= 1 ? `#${hex}` : `rgba(${parseInt(hex.slice(0, 2), 16)},${parseInt(hex.slice(2, 4), 16)},${parseInt(hex.slice(4, 6), 16)},${alpha.toFixed(3)})`;
}
const fillOf = (props) => (kid(props, 'a:noFill') ? null : kid(props, 'a:solidFill') ? colorOf(kid(props, 'a:solidFill')) : null);
function lineOf(ln) {
  if (!ln || kid(ln, 'a:noFill') || !kid(ln, 'a:solidFill')) return null;
  const color = colorOf(kid(ln, 'a:solidFill'));
  return color ? { color, w: num(ln.attrs.w, 12700) } : null;
}

function readText(body) {
  if (!body) return null;
  const pr = kid(body, 'a:bodyPr') || { attrs: {} };
  const fit = kid(pr, 'a:normAutofit');
  const scale = fit ? num(fit.attrs.fontScale, 100000) / 100000 : 1;
  const paras = kidsOf(body, 'a:p').map((p) => {
    const ppr = kid(p, 'a:pPr') || { attrs: {}, kids: [] };
    const bu = kid(ppr, 'a:buChar') ? kid(ppr, 'a:buChar').attrs.char || '•' : kid(ppr, 'a:buAutoNum') ? '#' : null;
    const runs = [];
    for (const r of p.kids) {
      if (r.name === 'a:br') { runs.push({ t: '\n' }); continue; }
      if (r.name !== 'a:r' && r.name !== 'a:fld') continue;
      const rpr = kid(r, 'a:rPr') || { attrs: {}, kids: [] };
      runs.push({
        t: textOf(kid(r, 'a:t')),
        ...(rpr.attrs.sz ? { s: (num(rpr.attrs.sz) / 100) * scale } : {}),
        ...(rpr.attrs.b === '1' ? { b: 1 } : {}),
        ...(rpr.attrs.i === '1' ? { i: 1 } : {}),
        ...(rpr.attrs.u && rpr.attrs.u !== 'none' ? { u: 1 } : {}),
        ...(fillOf(rpr) ? { c: fillOf(rpr) } : {}),
        ...(kid(rpr, 'a:latin')?.attrs.typeface ? { f: kid(rpr, 'a:latin').attrs.typeface } : {}),
      });
    }
    const end = kid(p, 'a:endParaRPr');
    const spc = (n) => (kid(n, 'a:spcPts') ? num(kid(n, 'a:spcPts').attrs.val) / 100 : 0);
    return {
      a: { ctr: 'center', r: 'right', just: 'justify' }[ppr.attrs.algn] || 'left',
      ...(bu && !kid(ppr, 'a:buNone') ? { bu } : {}),
      ml: num(ppr.attrs.marL), ind: num(ppr.attrs.indent),
      ...(kid(ppr, 'a:lnSpc') && kid(kid(ppr, 'a:lnSpc'), 'a:spcPct') ? { lh: num(kid(kid(ppr, 'a:lnSpc'), 'a:spcPct').attrs.val) / 100000 } : {}),
      sb: spc(kid(ppr, 'a:spcBef')), sa: spc(kid(ppr, 'a:spcAft')),
      s: end?.attrs.sz ? (num(end.attrs.sz) / 100) * scale : null,
      runs,
    };
  });
  if (!paras.some((p) => p.runs.some((r) => r.t.trim()))) return null;
  return {
    anchor: { ctr: 'center', b: 'bottom' }[pr.attrs.anchor] || 'top',
    ins: [num(pr.attrs.tIns, 45720), num(pr.attrs.rIns, 91440), num(pr.attrs.bIns, 45720), num(pr.attrs.lIns, 91440)],
    wrap: pr.attrs.wrap !== 'none',
    vert: pr.attrs.vert && pr.attrs.vert !== 'horz' ? pr.attrs.vert : null,
    paras,
  };
}

function box(xfrm, map) {
  const off = kid(xfrm, 'a:off'); const ext = kid(xfrm, 'a:ext');
  if (!off || !ext) return null;
  const [x, y] = map(num(off.attrs.x), num(off.attrs.y));
  const [x2, y2] = map(num(off.attrs.x) + num(ext.attrs.cx), num(off.attrs.y) + num(ext.attrs.cy));
  return { x, y, w: x2 - x, h: y2 - y, rot: num(xfrm.attrs.rot) / 60000, fh: xfrm.attrs.flipH === '1', fv: xfrm.attrs.flipV === '1' };
}

async function readSlide(zip, name, budget) {
  const xml = await zip.file(name)?.async('string');
  if (!xml) return null;
  const relsXml = await zip.file(name.replace(/slides\/(slide\d+\.xml)$/, 'slides/_rels/$1.rels'))?.async('string');
  const rels = {};
  if (relsXml) for (const r of kidsOf(kid(parseXml(relsXml), 'Relationships'), 'Relationship')) rels[r.attrs.Id] = r.attrs.Target;
  const doc = parseXml(xml);
  const cSld = path(doc, 'p:sld', 'p:cSld');
  let bg = fillOf(path(cSld, 'p:bg', 'p:bgPr')) || null;
  if (!bg) { // a slide without its own background shows its layout's
    const layout = Object.values(rels).find((t) => /slideLayouts\/slideLayout\d+\.xml$/.test(t));
    const lx = layout && await zip.file(`ppt/slideLayouts/${layout.split('/').pop()}`)?.async('string');
    if (lx) bg = fillOf(path(parseXml(lx), 'p:sldLayout', 'p:cSld', 'p:bg', 'p:bgPr')) || null;
  }
  const items = [];

  const picture = async (embed) => {
    const target = rels[embed];
    if (!target) return null;
    const file = zip.file(`ppt/slides/${target}`.replace(/[^/]+\/\.\.\//g, ''));
    const ext = (target.match(/\.(\w+)$/) || [])[1]?.toLowerCase();
    const mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' }[ext];
    if (!file || !mime) return null;
    const bytes = await file.async('nodebuffer');
    if (bytes.length > budget.left) return null;
    budget.left -= bytes.length;
    return `data:${mime};base64,${bytes.toString('base64')}`;
  };

  const walk = async (tree, map) => {
    for (const n of tree.kids) {
      if (n.name === 'p:sp' || n.name === 'p:cxnSp') {
        const sp = kid(n, 'p:spPr');
        const b = box(kid(sp, 'a:xfrm'), map);
        if (!b) continue;
        const geom = kid(sp, 'a:prstGeom')?.attrs.prst || 'rect';
        const adj = kidsOf(path(sp, 'a:prstGeom', 'a:avLst'), 'a:gd').find((g) => g.attrs.name === 'adj');
        items.push({
          type: 'shape', ...b, geom,
          ...(geom === 'roundRect' ? { r: adj ? num(String(adj.attrs.fmla).replace(/^val\s+/, ''), 16667) / 100000 : 0.16667 } : {}),
          fill: fillOf(sp), line: lineOf(kid(sp, 'a:ln')),
          text: readText(kid(n, 'p:txBody')),
        });
      } else if (n.name === 'p:pic') {
        const b = box(path(n, 'p:spPr', 'a:xfrm'), map);
        const src = b && await picture(path(n, 'p:blipFill', 'a:blip')?.attrs['r:embed']);
        if (src) items.push({ type: 'pic', ...b, src, alt: path(n, 'p:nvPicPr', 'p:cNvPr')?.attrs.descr || '' });
      } else if (n.name === 'p:graphicFrame') {
        const b = box(kid(n, 'p:xfrm'), map);
        const tbl = path(n, 'a:graphic', 'a:graphicData', 'a:tbl');
        if (!b || !tbl) continue;
        const cols = kidsOf(kid(tbl, 'a:tblGrid'), 'a:gridCol').map((c) => num(c.attrs.w));
        const rows = kidsOf(tbl, 'a:tr').map((tr) => ({
          h: num(tr.attrs.h),
          cells: kidsOf(tr, 'a:tc').filter((tc) => tc.attrs.hMerge !== '1' && tc.attrs.vMerge !== '1').map((tc) => {
            const pr = kid(tc, 'a:tcPr') || { attrs: {}, kids: [] };
            const edge = (nm) => lineOf(kid(pr, nm));
            return {
              span: num(tc.attrs.gridSpan, 1), rows: num(tc.attrs.rowSpan, 1),
              fill: fillOf(pr), text: readText(kid(tc, 'a:txBody')),
              bd: [edge('a:lnT'), edge('a:lnR'), edge('a:lnB'), edge('a:lnL')],
              ins: [num(pr.attrs.marT, 45720), num(pr.attrs.marR, 91440), num(pr.attrs.marB, 45720), num(pr.attrs.marL, 91440)],
              anchor: { ctr: 'center', b: 'bottom' }[pr.attrs.anchor] || 'top',
            };
          }),
        }));
        items.push({ type: 'table', ...b, cols, rows });
      } else if (n.name === 'p:grpSp') {
        // a group maps its child coordinates onto its own box
        const x = path(n, 'p:grpSpPr', 'a:xfrm');
        const off = kid(x, 'a:off'), ext = kid(x, 'a:ext'), chOff = kid(x, 'a:chOff'), chExt = kid(x, 'a:chExt');
        if (!off || !ext || !chOff || !chExt) { await walk(n, map); continue; }
        const sx = num(ext.attrs.cx) / (num(chExt.attrs.cx) || 1), sy = num(ext.attrs.cy) / (num(chExt.attrs.cy) || 1);
        await walk(n, (px, py) => map(num(off.attrs.x) + (px - num(chOff.attrs.x)) * sx, num(off.attrs.y) + (py - num(chOff.attrs.y)) * sy));
      }
    }
  };
  await walk(kid(cSld, 'p:spTree') || { kids: [] }, (x, y) => [x, y]);
  return { bg, items };
}

async function readNotes(zip, slideName) {
  const relsXml = await zip.file(slideName.replace(/slides\/(slide\d+\.xml)$/, 'slides/_rels/$1.rels'))?.async('string');
  const target = relsXml && (relsXml.match(/Target="\.\.\/notesSlides\/(notesSlide\d+\.xml)"/) || [])[1];
  const xml = target && await zip.file(`ppt/notesSlides/${target}`)?.async('string');
  if (!xml) return '';
  // the notes body is the placeholder of type "body"
  const doc = parseXml(xml);
  const shapes = kidsOf(path(doc, 'p:notes', 'p:cSld', 'p:spTree'), 'p:sp');
  const body = shapes.find((s) => path(s, 'p:nvSpPr', 'p:nvPr', 'p:ph')?.attrs.type === 'body');
  return kidsOf(kid(body, 'p:txBody'), 'a:p').map((p) => kidsOf(p, 'a:r').map((r) => textOf(kid(r, 'a:t'))).join('')).join('\n').trim().slice(0, 2000);
}

export async function readDeck(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const pres = parseXml(await zip.file('ppt/presentation.xml')?.async('string') || '');
  const size = path(pres, 'p:presentation', 'p:sldSz');
  const W = num(size?.attrs.cx, 12192000), H = num(size?.attrs.cy, 6858000);
  // slide order is the presentation's list, not the file names
  const presRels = parseXml(await zip.file('ppt/_rels/presentation.xml.rels')?.async('string') || '');
  const byId = Object.fromEntries(kidsOf(kid(presRels, 'Relationships'), 'Relationship').map((r) => [r.attrs.Id, r.attrs.Target]));
  let names = kidsOf(path(pres, 'p:presentation', 'p:sldIdLst'), 'p:sldId').map((s) => byId[s.attrs['r:id']]).filter(Boolean).map((t) => `ppt/${t.replace(/^\/?ppt\//, '')}`);
  if (!names.length) names = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(a.match(/(\d+)\.xml/)[1]) - Number(b.match(/(\d+)\.xml/)[1]));
  const budget = { left: MAX_IMAGE_BYTES };
  const slides = [];
  for (const name of names.slice(0, MAX_SLIDES)) {
    const s = await readSlide(zip, name, budget);
    if (s) slides.push({ ...s, notes: await readNotes(zip, name) });
  }
  return { w: W, h: H, slides, total: names.length };
}
