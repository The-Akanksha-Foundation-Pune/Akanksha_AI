// Lays out the ten table shapes the slide exporter has to handle, then checks the
// PowerPoint file: the frame stays inside the slide, columns add up to the frame,
// and every row is kept once.
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import pptxgenModule from 'pptxgenjs';
import { marked } from 'marked';
import { Document, Packer, Paragraph } from 'docx';
import { wordTable } from '../src/modules/export/docx.js';
import { renderTable, renderDocumentTable, tableFrame, TableLayoutError, SLIDE_W, SLIDE_H, DOC_CONTENT_W } from '../src/modules/export/tableRenderer.js';

const PptxGenJS = pptxgenModule.default || pptxgenModule;
const theme = { ink: '3A3050', pale: 'FFF9EE', line: 'E4E0EA', white: 'FFFFFF', text: '3A3050' };
const opts = { hasLead: true, hasCoverage: true, theme };
const EMU = 914400;
let failed = 0;

function check(name, ok, detail) {
  if (ok) console.log(`ok  ${name}`);
  else { failed += 1; console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

function flat(laid) {
  return laid.pages.flatMap((page) => page.rows);
}

const schools = [
  ['Mahatma Phule English Medium School', '145'],
  ['Anusyabai Kale English Medium School', '29'],
  ['Savitribai Phule English Medium School', '88'],
];

const two = renderTable({ header: ['School', 'Alumni'], rows: schools }, opts);
check('two columns', two.pages.length === 1 && two.pages[0].align[1] === 'right' && two.pages[0].colW[0] > two.pages[0].colW[1] * 2, JSON.stringify(two.pages[0].colW));

const wideHeader = ['School', 'City', 'Grade', 'Round', 'Subject', 'Present', 'Average', 'Year'];
const wideRows = Array.from({ length: 6 }, (_, i) => [`School ${i + 1}`, i % 2 ? 'Pune' : 'Mumbai', '5', 'MOY', 'Maths', '120', '71.4', '2026-2027']);
const wide = renderTable({ header: wideHeader, rows: wideRows }, opts);
check('eight columns', wide.pages.length === 1 && wide.pages[0].colW.length === 8 && wide.pages[0].align[5] === 'right' && wide.pages[0].align[6] === 'right', wide.pages[0].align.join(','));

const longName = renderTable({
  header: ['School', 'What the visit found'],
  rows: [[
    'Dr. Babasaheb Ambedkar English Medium School and Junior College, Hadapsar',
    'The computer room had twelve working machines and three that need a new power supply before the next visit.',
  ]],
}, opts);
check('long school name', longName.pages[0].colW[0] > 3 && longName.pages[0].rowH[1] > longName.pages[0].rowH[0] * 0.9);

const big = renderTable({
  header: ['Cost centre', 'Amount'],
  rows: [['Central', '12,345,678'], ['Schools', '1,234,567.50'], ['Workshops', '890']],
}, opts);
check('large numbers', big.pages[0].align[1] === 'right' && big.pages[0].colW[1] >= 0.85);

const dated = renderTable({
  header: ['School', 'Visit date', 'Attendance'],
  rows: [
    ['SBP', '2026-04-12', '96%'],
    ['MP', '12/03/2026', '88.5%'],
    ['AK', '2026-11-02', '91%'],
  ],
}, opts);
check('dates and percentages', dated.pages[0].align[1] === 'left' && dated.pages[0].align[2] === 'right', dated.pages[0].align.join(','));

const manyRows = Array.from({ length: 55 }, (_, i) => [`School ${String(i + 1).padStart(2, '0')}`, String(1000 + i)]);
const many = renderTable({ header: ['School', 'Students'], rows: manyRows }, opts);
const manyFlat = flat(many);
check('fifty rows across slides', many.pages.length > 1 && manyFlat.length === 55 && manyFlat[0][0] === 'School 01' && manyFlat[54][0] === 'School 55' && many.pages.every((p) => p.colW.join() === many.pages[0].colW.join()) && many.pages.every((p) => p.titleSuffix.includes('of')));

const blanks = renderTable({
  header: ['School', 'Phone', 'Count'],
  rows: [['SBP', '', '12'], ['', '', ''], ['MP', '', '4']],
}, opts);
check('empty cells kept', flat(blanks).length === 3 && flat(blanks)[1].every((c) => c === '') && blanks.pages[0].align[2] === 'right');

const wrapped = renderTable({
  header: ['Note'],
  rows: [['This description of the school visit is long enough that it has to wrap inside the cell rather than run off the side of the slide. It names the computer room, the library and the staff room, and it still has to stay inside the table.']],
}, opts);
check('long text wraps', wrapped.pages.length === 1 && wrapped.pages[0].rowH[1] > 0.5);

let refused = false;
try {
  renderTable({ header: ['Note'], rows: [['word '.repeat(4000)]] }, opts);
} catch (err) {
  refused = err instanceof TableLayoutError && /fit|tall|slide/i.test(err.message);
}
check('a row that cannot fit is refused', refused);

const top = renderTable({ header: ['School', 'City'], rows: [['SBP', 'Pune'], ['MP', 'Mumbai']] }, { theme, box: { x: 0.7, y: 1.7, w: 11.93, h: 2.2 } });
const bottom = renderTable({ header: ['Round', 'Score'], rows: [['MOY', '71'], ['EOY', '74']] }, { theme, box: { x: 0.7, y: 4.15, w: 11.93, h: 2.2 } });
check('two tables on one slide', top.pages.length === 1 && bottom.pages.length === 1 && top.pages[0].y + top.pages[0].h <= bottom.pages[0].y + 0.001 && bottom.pages[0].align[1] === 'right');

const ratios = [two, wide, big].map((laid) => laid.pages[0].colW[0] / laid.pages[0].w);
check('column widths follow the table', new Set(ratios.map((n) => n.toFixed(2))).size > 1, ratios.map((n) => n.toFixed(2)).join(', '));

// The deck that prompted the bar column: 17 schools, one number each (10 Dec 2026).
const alumniRows = [['K.C. Thackeray Vidya Niketan English Medium School', '804'], ['Matoshri English Medium School', '485'], ['Pujya Kasturba Gandhi English Medium School', '473'], ['Acharya Vinoba Bhave English Medium School', '441'], ['Savitribai Phule English Medium School', '417'], ['Abhyudaya Nagar Mumbai Public School', '387'], ['Shindewadi Mumbai Public School', '362'], ['Late Anantrao Pawar Memorial English Medium School', '329'], ['D.N. Nagar Mumbai Public School', '160'], ['Mahatma Phule Market Mumbai Public School', '145'], ['Sitaram Mills Compound Mumbai Public School', '138'], ['Natwar Nagar Mumbai Public School', '68'], ['Chhatrapati Shahuji Maharaj English Medium School', '66'], ['Wadibunder Mumbai Public School', '61'], ['Mahalaxmi Mumbai Public School', '59'], ['Laxmi Nagar Mumbai Public School', '51'], ['Anusyabai Namdeo Waghere English Medium School', '29']];
const alumni = renderTable({ header: ['School', 'Alumni'], rows: alumniRows }, opts);
check('ranking table keeps only its own columns', alumni.pages.every((p) => p.colW.length === 2 && p.header.length === 2) && flat(alumni).length === 17, alumni.pages[0].colW.join(','));
check('ranking table lines up with the slide', Math.abs(alumni.pages[0].x - 0.7) < 0.02 && Math.abs(alumni.pages[0].x + alumni.pages[0].w - (SLIDE_W - 0.7)) < 0.05, `x ${alumni.pages[0].x} w ${alumni.pages[0].w}`);
check('pages share rows evenly', many.pages.length < 2 || Math.max(...many.pages.map((p) => p.rows.length)) - Math.min(...many.pages.map((p) => p.rows.length)) <= 1, many.pages.map((p) => p.rows.length).join('+'));
check('short page keeps short rows', two.pages[0].rowH.every((h) => h <= 0.6), two.pages[0].rowH.join(','));
check('a wide table keeps only its own columns', wide.pages[0].colW.length === 8);

const pptx = new PptxGenJS();
pptx.layout = 'LAYOUT_WIDE';
function draw(laid) {
  for (const page of laid.pages) {
    const slide = pptx.addSlide();
    slide.addTable(page.cells, { ...tableFrame(page), fontFace: 'Calibri', fontSize: page.fontSize, valign: 'middle' });
  }
}
draw(two);
draw(longName);
draw(many);
const twoSlide = pptx.addSlide();
twoSlide.addTable(top.pages[0].cells, { ...tableFrame(top.pages[0]), fontFace: 'Calibri', fontSize: top.pages[0].fontSize });
twoSlide.addTable(bottom.pages[0].cells, { ...tableFrame(bottom.pages[0]), fontFace: 'Calibri', fontSize: bottom.pages[0].fontSize });

const buffer = await pptx.write({ outputType: 'nodebuffer' });
const zip = await JSZip.loadAsync(buffer);
const slides = Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
check('sample deck has a slide per page', slides.length === two.pages.length + longName.pages.length + many.pages.length + 1, String(slides.length));

const inch = (emu) => emu / EMU;
let tablesSeen = 0;
for (const name of slides) {
  const xml = await zip.file(name).async('string');
  const frames = [...xml.matchAll(/<p:xfrm><a:off x="(\d+)" y="(\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"\/>/g)];
  const grids = [...xml.matchAll(/<a:tblGrid>([\s\S]*?)<\/a:tblGrid>/g)];
  if (!frames.length) continue;
  frames.forEach((frame, i) => {
    tablesSeen += 1;
    const x = Number(frame[1]); const y = Number(frame[2]); const cx = Number(frame[3]); const cy = Number(frame[4]);
    const cols = [...grids[i][1].matchAll(/w="(\d+)"/g)].map((m) => Number(m[1]));
    const rowStart = xml.indexOf('<a:tbl>', xml.indexOf(frame[0]));
    const rowEnd = xml.indexOf('</a:tbl>', rowStart);
    const rows = [...xml.slice(rowStart, rowEnd).matchAll(/<a:tr h="(\d+)"/g)].map((m) => Number(m[1]));
    const colSum = cols.reduce((a, b) => a + b, 0);
    const rowSum = rows.reduce((a, b) => a + b, 0);
    const label = `${name} table ${i + 1}`;
    check(`${label} inside the slide`, inch(x) >= 0.65 && inch(x + cx) <= SLIDE_W - 0.65 && inch(y) >= 1.45 && inch(y + cy) <= SLIDE_H - 0.55, `x ${inch(x).toFixed(2)} y ${inch(y).toFixed(2)} r ${inch(x + cx).toFixed(2)} b ${inch(y + cy).toFixed(2)}`);
    check(`${label} columns match the frame`, Math.abs(colSum - cx) <= 8, `cols ${colSum} frame ${cx}`);
    check(`${label} rows match the frame`, Math.abs(rowSum - cy) <= 8, `rows ${rowSum} frame ${cy}`);
  });
}
check('every drawn table was measured', tablesSeen === slides.length + 1, String(tablesSeen));

const docMd = [
  '| School | Alumni |',
  '| --- | ---: |',
  '| Mahatma Phule English Medium School | 145 |',
  '| Anusyabai Kale English Medium School | 29 |',
  '',
  '| School | City | Grade | Round | Subject | Present | Average | Year |',
  '| --- | --- | --- | --- | --- | ---: | ---: | --- |',
  '| Mahatma Phule English Medium School | Pune | 5 | MOY | Maths | 1,240 | 71.4% | 2026-04-12 |',
  '| Anusyabai Kale English Medium School | Mumbai | 8 | EOY | English | 980 | 68% | 2025-11-02 |',
  '| Savitribai Phule English Medium School | Nagpur | 3 | BOY | Science | 1,105 | 74.2% | 2026-01-09 |',
  '',
  '| School | What the visit found |',
  '| --- | --- |',
  '| Dr. Babasaheb Ambedkar English Medium School and Junior College, Hadapsar | The computer room had twelve working machines and three that need a new power supply before the next visit. |',
  '',
  '| School | Phone | Count |',
  '| --- | --- | ---: |',
  '| SBP |  | 12 |',
  '|  |  |  |',
  '| MP |  | 4 |',
  '',
  '| School | Students |',
  '| --- | ---: |',
  ...Array.from({ length: 55 }, (_, i) => `| School ${String(i + 1).padStart(2, '0')} | ${1000 + i} |`),
].join('\n');

const docTokens = marked.lexer(docMd).filter((t) => t.type === 'table');
check('word markdown tables', docTokens.length === 5, String(docTokens.length));
const docTables = docTokens.map((token) => wordTable(token));
const doc = new Document({
  sections: [{
    properties: { page: { margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 } } },
    children: docTables.flatMap((table) => [table, new Paragraph({})]),
  }],
});
const docBuf = await Packer.toBuffer(doc);
const docZip = await JSZip.loadAsync(docBuf);
const docXml = await docZip.file('word/document.xml').async('string');
const tbls = [...docXml.matchAll(/<w:tbl>([\s\S]*?)<\/w:tbl>/g)].map((m) => m[1]);
check('word file has every table', tbls.length === 5, String(tbls.length));
tbls.forEach((tbl, i) => {
  const width = Number(tbl.match(/<w:tblW[^>]*w:w="(\d+)"/)?.[1]);
  const cols = [...tbl.matchAll(/<w:gridCol[^>]*w:w="(\d+)"/g)].map((m) => Number(m[1]));
  const rows = [...tbl.matchAll(/<w:tr[ >]/g)].length;
  const header = tbl.includes('<w:tblHeader');
  const split = [...tbl.matchAll(/<w:cantSplit\/>/g)].length;
  check(`word table ${i + 1} fills the page width`, width === DOC_CONTENT_W && cols.reduce((a, b) => a + b, 0) === width, `width ${width} cols ${cols.join('+')}`);
  check(`word table ${i + 1} repeats its header and keeps rows whole`, header && split === rows, `header ${header} cantSplit ${split} rows ${rows}`);
});
check('word numbers sit on the right', docXml.includes('>Alumni</w:t>') && docXml.includes('>145</w:t>') && (docXml.match(/<w:jc w:val="right"\/>/g) || []).length >= 8);
check('word keeps every school row', docXml.includes('School 01') && docXml.includes('School 55') && docXml.includes('Mahatma Phule English Medium School'));
check('word keeps an empty row', docXml.includes('>SBP</w:t>') && docXml.includes('>MP</w:t>') && (docXml.match(/<w:t[^>]*><\/w:t>/g) || []).length >= 3);
check('word header is the document navy', docXml.includes('w:fill="1F3864"') && docXml.includes('w:val="center"'));

let docRefused = false;
try {
  renderDocumentTable({ header: ['Note'], rows: [['word '.repeat(4000)]] });
} catch (err) {
  docRefused = err instanceof TableLayoutError && /page|fit|tall/i.test(err.message);
}
check('a word row that cannot fit is refused', docRefused);

const dir = mkdtempSync(join(tmpdir(), 'prism-tables-'));
const file = join(dir, 'tables.pptx');
writeFileSync(file, buffer);
const docFile = join(dir, 'tables.docx');
writeFileSync(docFile, docBuf);
console.log(`sample ${file}`);
console.log(`sample ${docFile}`);
if (failed) {
  rmSync(dir, { recursive: true, force: true });
  process.exit(1);
}
console.log(`${tablesSeen} tables measured, sample kept at ${file}`);
