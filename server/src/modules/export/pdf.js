// POST /api/modules/export/pdf { title, question?, markdown } -> .pdf
// Opens in browser PDF viewers and Google Drive's PDF viewer.
import { Router } from 'express';
import PDFDocument from 'pdfkit';
import { marked } from 'marked';
import { safeFileName } from './mdTables.js';
import { keepDownload } from '../files/store.js';

const router = Router();

const cellText = (tokens) => {
  const walk = (list) => {
    let s = '';
    for (const t of list || []) {
      if (t.type === 'text' || t.type === 'escape' || t.type === 'codespan') s += t.text || '';
      else if (t.tokens) s += walk(t.tokens);
      else if (t.text) s += t.text;
    }
    return s;
  };
  return walk(tokens).replace(/\s+/g, ' ').trim();
};

function writeMarkdown(doc, markdown) {
  const tokens = marked.lexer(String(markdown || ''));
  for (const t of tokens) {
    switch (t.type) {
      case 'heading': {
        const size = t.depth === 1 ? 18 : t.depth === 2 ? 14 : 12;
        doc.moveDown(0.4);
        doc.font('Helvetica-Bold').fontSize(size).fillColor('#1F3864').text(cellText(t.tokens) || t.text || '', { paragraphGap: 6 });
        break;
      }
      case 'paragraph':
        doc.font('Helvetica').fontSize(11).fillColor('#222').text(cellText(t.tokens), { paragraphGap: 8, lineGap: 2 });
        break;
      case 'list':
        for (const [i, item] of (t.items || []).entries()) {
          const line = cellText(item.tokens?.[0]?.tokens || item.tokens) || String(item.text || '').trim();
          const bullet = t.ordered ? `${i + 1}. ` : '• ';
          doc.font('Helvetica').fontSize(11).fillColor('#222').text(bullet + line, { indent: 12, paragraphGap: 3 });
        }
        doc.moveDown(0.3);
        break;
      case 'table': {
        const header = (t.header || []).map((c) => cellText(c.tokens));
        const rows = (t.rows || []).map((row) => row.map((c) => cellText(c.tokens)));
        const all = [header, ...rows];
        const pageW = doc.page.width - doc.page.margins.left - doc.page.margins.right;
        const cols = Math.max(1, header.length);
        const colW = pageW / cols;
        doc.moveDown(0.2);
        for (const [ri, row] of all.entries()) {
          const y = doc.y;
          let maxH = 16;
          const cells = row.map((text, ci) => {
            const h = doc.heightOfString(String(text || ''), { width: colW - 8, lineGap: 1 });
            if (h + 8 > maxH) maxH = h + 8;
            return { text: String(text || ''), x: doc.page.margins.left + ci * colW };
          });
          if (y + maxH > doc.page.height - doc.page.margins.bottom) doc.addPage();
          const top = doc.y;
          if (ri === 0) {
            doc.save().rect(doc.page.margins.left, top, pageW, maxH).fill('#E8EEF7').restore();
          }
          for (const cell of cells) {
            doc.font(ri === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor('#222')
              .text(cell.text, cell.x + 4, top + 4, { width: colW - 8, lineGap: 1 });
          }
          doc.y = top + maxH;
          doc.moveTo(doc.page.margins.left, doc.y).lineTo(doc.page.margins.left + pageW, doc.y).strokeColor('#BFBFBF').stroke();
        }
        doc.x = doc.page.margins.left; // the last cell left the cursor in the last column: text after a table started there, squeezed to the right
        doc.moveDown(0.5);
        break;
      }
      case 'code':
        doc.font('Courier').fontSize(9).fillColor('#333').text(t.text || '', { paragraphGap: 8 });
        break;
      case 'space':
        doc.moveDown(0.3);
        break;
      default:
        break;
    }
  }
}

router.post('/pdf', async (req, res) => {
  const { title, question, markdown, preview } = req.body || {};
  if (typeof markdown !== 'string' || !markdown.trim()) return res.status(400).json({ error: 'markdown is required' });

  try {
    const doc = new PDFDocument({ margin: 56, size: 'A4', info: { Title: title || 'Prism report', Author: 'Prism', Creator: 'Akanksha Foundation' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    const done = new Promise((resolve, reject) => {
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
    });

    doc.font('Helvetica-Bold').fontSize(20).fillColor('#1F3864').text(title || 'Report', { paragraphGap: 4 });
    doc.font('Helvetica').fontSize(9).fillColor('#7F7F7F')
      .text(`Prism · Akanksha Foundation · ${new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`, { paragraphGap: 12 });
    if (question) {
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#2F5496').text('Question', { paragraphGap: 2 });
      doc.font('Helvetica-Oblique').fontSize(11).fillColor('#222').text(question, { paragraphGap: 14 });
    }
    writeMarkdown(doc, markdown);
    doc.end();

    const buffer = await done;
    // the panel's preview is not a download, so it is not kept in My Files
    if (!preview) await keepDownload(req, res, { format: 'pdf', title: title || 'Prism report', buffer });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName(title)}.pdf"`);
    res.send(buffer);
  } catch (err) {
    console.error('pdf export error:', err);
    res.status(500).json({ error: err.message || 'Could not build the PDF' });
  }
});

export default router;
