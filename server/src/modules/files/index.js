// My Files. Word and slides downloads are kept for the person who made them, and
// listed here. Needs migration 012. A missing table never blocks the download itself.
//
//   GET    /api/modules/files                  this person's files (page, search, filters)
//   GET    /api/modules/files?conversationId=  files from one of their chats
//   GET    /api/modules/files/:id/download     the original bytes
//   GET    /api/modules/files/:id/preview      a reading of the file, or a PDF stream
//   PATCH  /api/modules/files/:id              { name }  display name only
//   DELETE /api/modules/files/:id              remove the row and the stored bytes
import { Router } from 'express';
import { FORMATS, isUuid, listFiles, readStored, markDownloaded, renameFile, removeFile, previewStored, present } from './store.js';

const missing = (err) => err?.code === 'ER_NO_SUCH_TABLE';
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) {
    if (missing(err)) return res.status(503).json({ error: 'My Files is not set up yet (migration 012)', unavailable: true });
    console.error('[files]', err.message);
    res.status(500).json({ error: 'Something went wrong' });
  }
};

// A YYYY-MM-DD from the page, read as an India-time day. `end` is the next midnight.
function istDay(value, end) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return null;
  const start = new Date(`${value}T00:00:00+05:30`);
  if (Number.isNaN(start.getTime())) return null;
  return end ? new Date(start.getTime() + 86400000) : start;
}

const router = Router();

router.get('/', wrap(async (req, res) => {
  const format = String(req.query.format || '');
  const result = await listFiles(req.user.id, {
    q: req.query.q,
    format: FORMATS[format] ? format : '',
    from: istDay(req.query.from, false),
    to: istDay(req.query.to, true),
    sort: req.query.sort,
    page: req.query.page,
    pageSize: req.query.pageSize,
    conversationId: req.query.conversationId,
  });
  res.json(result);
}));

router.get('/:id/download', wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Unknown file' });
  const got = await readStored(req.user.id, req.params.id);
  if (!got) return res.status(404).json({ error: 'Unknown file' });
  if (!got.onDisk) return res.status(410).json({ error: 'This file is no longer available.', file: present(got.row, false) });
  // ?inline=1 is the preview reading the bytes: not a download. Only a PDF is served inline (the browser's viewer).
  const forPreview = req.query.inline === '1';
  const inline = forPreview && got.row.format === 'pdf';
  if (!forPreview) await markDownloaded(req.user.id, got.row.id);
  const ascii = got.row.display_name.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || `file.${got.row.format}`;
  res.setHeader('Content-Type', got.row.mime);
  res.setHeader('Content-Length', got.buffer.length);
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(got.row.display_name)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(got.buffer);
}));

router.get('/:id/preview', wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Unknown file' });
  const preview = await previewStored(req.user.id, req.params.id);
  if (!preview) return res.status(404).json({ error: 'Unknown file' });
  if (preview.kind === 'expired') return res.status(410).json(preview);
  res.json(preview);
}));

router.patch('/:id', wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Unknown file' });
  const result = await renameFile(req.user.id, req.params.id, req.body?.name);
  if (!result) return res.status(404).json({ error: 'Unknown file' });
  if (result.error) return res.status(400).json({ error: result.error });
  res.json(result);
}));

router.delete('/:id', wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Unknown file' });
  const ok = await removeFile(req.user.id, req.params.id);
  if (!ok) return res.status(404).json({ error: 'Unknown file' });
  res.json({ ok: true });
}));

export default { name: 'files', order: 90, routes: router };
