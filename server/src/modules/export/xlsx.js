// POST /api/modules/export/xlsx { title, question?, markdown } -> .xlsx
// Opens in Excel and in Google Sheets (File → Open / upload to Drive).
import { Router } from 'express';
import ExcelJS from 'exceljs';
import { markdownTables, safeFileName } from './mdTables.js';
import { keepDownload } from '../files/store.js';

const router = Router();

router.post('/xlsx', async (req, res) => {
  const { title, question, markdown, preview } = req.body || {};
  if (typeof markdown !== 'string' || !markdown.trim()) return res.status(400).json({ error: 'markdown is required' });

  try {
    const sheets = markdownTables(markdown, { title: title || 'Data' });
    // the panel shows the same sheets the file gets (first 200 rows of each)
    if (preview) return res.json({ sheets: sheets.map((s) => ({ name: s.name.slice(0, 31) || 'Sheet1', rows: s.rows.slice(0, 201), total: s.rows.length })) });
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Prism';
    wb.company = 'Akanksha Foundation';
    wb.title = String(title || 'Prism report').slice(0, 120);
    if (question) wb.description = String(question).slice(0, 500);

    for (const sheet of sheets) {
      const ws = wb.addWorksheet(sheet.name.slice(0, 31) || 'Sheet1');
      sheet.rows.forEach((row, i) => {
        const r = ws.addRow(row.map((c) => (c == null ? '' : String(c))));
        if (i === 0) {
          r.font = { bold: true, name: 'Calibri', size: 11 };
          r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF7' } };
        } else {
          r.font = { name: 'Calibri', size: 11 };
        }
      });
      const colCount = Math.max(1, ...sheet.rows.map((r) => r.length));
      for (let c = 1; c <= colCount; c++) {
        let width = 12;
        for (const row of sheet.rows) {
          const len = String(row[c - 1] ?? '').length;
          if (len + 2 > width) width = Math.min(48, len + 2);
        }
        ws.getColumn(c).width = width;
      }
      ws.views = [{ state: 'frozen', ySplit: 1 }];
    }

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    await keepDownload(req, res, { format: 'xlsx', title: title || 'Prism report', buffer });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName(title)}.xlsx"`);
    res.send(buffer);
  } catch (err) {
    console.error('xlsx export error:', err);
    res.status(500).json({ error: err.message || 'Could not build the spreadsheet' });
  }
});

export default router;
