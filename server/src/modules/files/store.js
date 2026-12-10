// Files Prism has built for one person. Metadata is in user_files (migration 012).
// The bytes are a file named by a random key, never by the name the person sees.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appPool } from '../../appDb.js';

export const FORMATS = {
  pptx: { label: 'PowerPoint', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
  docx: { label: 'Word', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  pdf: { label: 'PDF', mime: 'application/pdf' },
  xlsx: { label: 'Excel', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  csv: { label: 'CSV', mime: 'text/csv; charset=utf-8' },
  txt: { label: 'Text', mime: 'text/plain; charset=utf-8' },
  md: { label: 'Markdown', mime: 'text/markdown; charset=utf-8' },
};

const MAX_BYTES = 25 * 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const filesDir = () => process.env.FILES_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data/files');
const filePath = (key, format) => path.join(filesDir(), `${key}.${format}`);

export const isUuid = (v) => UUID_RE.test(String(v || ''));

function hashOf(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

async function writeAtomic(dest, buffer) {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.tmp`;
  await fs.writeFile(tmp, buffer);
  await fs.rename(tmp, dest);
}

async function exists(key, format) {
  try {
    await fs.access(filePath(key, format));
    return true;
  } catch {
    return false;
  }
}

export function present(row, onDisk) {
  const format = FORMATS[row.format] ? row.format : row.format;
  let status = 'available';
  if (!onDisk) status = 'expired';
  else if (row.last_downloaded_at) status = 'downloaded';
  else status = 'generated';
  return {
    id: row.id,
    name: row.display_name,
    format,
    formatLabel: FORMATS[format]?.label || format.toUpperCase(),
    size: Number(row.size_bytes) || 0,
    createdAt: row.created_at,
    lastDownloadedAt: row.last_downloaded_at,
    conversationId: row.conversation_id || null,
    conversationTitle: row.conversation_title || null,
    messageId: row.message_id,
    variant: row.variant || '',
    status,
  };
}

async function owned(userId, id) {
  const [rows] = await appPool().query(
    `SELECT f.*, c.title AS conversation_title
       FROM user_files f
       LEFT JOIN conversations c ON c.id = f.conversation_id AND c.user_id = f.user_id
      WHERE f.id = ? AND f.user_id = ?`,
    [id, userId],
  );
  return rows[0] || null;
}

async function findSource(userId, messageId, format, variant) {
  const [rows] = await appPool().query(
    `SELECT f.*, c.title AS conversation_title
       FROM user_files f
       LEFT JOIN conversations c ON c.id = f.conversation_id AND c.user_id = f.user_id
      WHERE f.user_id = ? AND f.message_id = ? AND f.format = ? AND f.variant = ?`,
    [userId, messageId, format, variant],
  );
  return rows[0] || null;
}

// Called when an answer is downloaded. The same answer and format updates the
// existing row, so downloading twice does not create two files. A display name
// the person has edited is kept.
export async function rememberGeneratedFile({ userId, conversationId, messageId, format, variant = '', displayName, buffer }) {
  if (!FORMATS[format]) throw new Error('Unsupported file type');
  if (!isUuid(messageId) || !isUuid(conversationId)) return null;
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error('Empty file');
  if (buffer.length > MAX_BYTES) throw new Error('File is too large to keep');

  const [[owns]] = await appPool().query(
    `SELECT m.id FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
      WHERE m.id = ? AND c.id = ? AND c.user_id = ?`,
    [messageId, conversationId, userId],
  );
  if (!owns) return null;

  const variantKey = String(variant || '').slice(0, 32);
  const hash = hashOf(buffer);
  const existing = await findSource(userId, messageId, format, variantKey);
  if (existing && existing.content_hash === hash) {
    await appPool().query('UPDATE user_files SET last_downloaded_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ?', [existing.id, userId]);
    const row = await owned(userId, existing.id);
    return present(row, true);
  }

  const key = existing?.storage_key || crypto.randomUUID();
  await writeAtomic(filePath(key, format), buffer);
  if (existing) {
    await appPool().query(
      `UPDATE user_files
          SET size_bytes = ?, content_hash = ?, mime = ?, last_downloaded_at = UTC_TIMESTAMP()
        WHERE id = ? AND user_id = ?`,
      [buffer.length, hash, FORMATS[format].mime, existing.id, userId],
    );
    const row = await owned(userId, existing.id);
    return present(row, true);
  }

  const id = crypto.randomUUID();
  try {
    await appPool().query(
      `INSERT INTO user_files
         (id, user_id, conversation_id, message_id, display_name, format, variant, mime, size_bytes, storage_key, content_hash, last_downloaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
      [id, userId, conversationId, messageId, displayName.slice(0, 255), format, variantKey, FORMATS[format].mime, buffer.length, key, hash],
    );
  } catch (err) {
    if (err.code !== 'ER_DUP_ENTRY') {
      await fs.unlink(filePath(key, format)).catch(() => {});
      throw err;
    }
    const again = await findSource(userId, messageId, format, variantKey);
    if (!again) throw err;
    await writeAtomic(filePath(again.storage_key, format), buffer);
    if (again.storage_key !== key) await fs.unlink(filePath(key, format)).catch(() => {});
    await appPool().query(
      `UPDATE user_files
          SET size_bytes = ?, content_hash = ?, mime = ?, last_downloaded_at = UTC_TIMESTAMP()
        WHERE id = ? AND user_id = ?`,
      [buffer.length, hash, FORMATS[format].mime, again.id, userId],
    );
    const row = await owned(userId, again.id);
    return present(row, true);
  }
  const row = await owned(userId, id);
  console.log(`[files] kept ${format} ${id} (${buffer.length} bytes)`);
  return present(row, true);
}

// Records a download the person just received. A failure here must not stop the download.
export async function keepDownload(req, res, { format, variant = '', title, buffer }) {
  if (!req.user?.id) return null;
  try {
    const saved = await rememberGeneratedFile({
      userId: req.user.id,
      conversationId: req.body?.conversationId,
      messageId: req.body?.messageId,
      format,
      variant,
      displayName: cleanDisplayName(title, format) || `Prism.${format}`,
      buffer,
    });
    if (saved?.id) {
      res.setHeader('X-Prism-File-Id', saved.id);
      res.setHeader('X-Prism-File-Name', encodeURIComponent(saved.name));
      res.setHeader('X-Prism-File-Format', saved.format);
      res.setHeader('X-Prism-File-Variant', saved.variant || '');
    }
    return saved;
  } catch (err) {
    if (err?.code === 'ER_NO_SUCH_TABLE') console.warn('[files] migration 012 is not applied; this download was not kept');
    else console.warn('[files] not kept:', err.message);
    return null;
  }
}

const ORDER = {
  newest: 'f.created_at DESC, f.id DESC',
  oldest: 'f.created_at ASC, f.id ASC',
  name: 'f.display_name ASC, f.id ASC',
};

export async function listFiles(userId, { q = '', format = '', from = '', to = '', sort = 'newest', page = 1, pageSize = 10, conversationId = '' } = {}) {
  const where = ['f.user_id = ?'];
  const params = [userId];
  const term = String(q || '').trim().slice(0, 120);
  if (term) {
    where.push("f.display_name LIKE ? ESCAPE '\\\\'");
    params.push(`%${term.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`);
  }
  if (FORMATS[format]) {
    where.push('f.format = ?');
    params.push(format);
  }
  if (from) {
    where.push('f.created_at >= ?');
    params.push(from);
  }
  if (to) {
    where.push('f.created_at < ?');
    params.push(to);
  }
  if (isUuid(conversationId)) {
    where.push('f.conversation_id = ?');
    params.push(conversationId);
  }
  const sqlWhere = where.join(' AND ');
  const [[{ total }]] = await appPool().query(`SELECT COUNT(*) AS total FROM user_files f WHERE ${sqlWhere}`, params);
  const order = ORDER[sort] || ORDER.newest;
  const size = [10, 25, 50, 100].includes(Number(pageSize)) ? Number(pageSize) : 10;
  const pageNo = Math.max(1, Math.min(10000, Number(page) || 1));
  const limit = isUuid(conversationId) ? 200 : size;
  const offset = isUuid(conversationId) ? 0 : (pageNo - 1) * size;
  const [rows] = await appPool().query(
    `SELECT f.*, c.title AS conversation_title
       FROM user_files f
       LEFT JOIN conversations c ON c.id = f.conversation_id AND c.user_id = f.user_id
      WHERE ${sqlWhere}
      ORDER BY ${order}
      LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  const files = [];
  for (const row of rows) files.push(present(row, await exists(row.storage_key, row.format)));
  return { files, total: Number(total) || 0, page: conversationId ? 1 : pageNo, pageSize: size };
}

export async function readStored(userId, id) {
  if (!isUuid(id)) return null;
  const row = await owned(userId, id);
  if (!row || !FORMATS[row.format]) return null;
  const dest = filePath(row.storage_key, row.format);
  try {
    const buffer = await fs.readFile(dest);
    return { row, buffer, onDisk: true };
  } catch {
    return { row, buffer: null, onDisk: false };
  }
}

export async function markDownloaded(userId, id) {
  await appPool().query('UPDATE user_files SET last_downloaded_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ?', [id, userId]);
}

export function cleanDisplayName(name, format) {
  let n = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().replace(/\s+/g, ' ').slice(0, 180);
  if (!n) return '';
  if (!n.toLowerCase().endsWith(`.${format}`)) n = `${n}.${format}`;
  return n.slice(0, 255);
}

export async function renameFile(userId, id, name) {
  const row = await owned(userId, id);
  if (!row) return null;
  const display = cleanDisplayName(name, row.format);
  if (!display) return { error: 'Enter a file name' };
  await appPool().query('UPDATE user_files SET display_name = ? WHERE id = ? AND user_id = ?', [display, id, userId]);
  const next = await owned(userId, id);
  return { file: present(next, await exists(next.storage_key, next.format)) };
}

export async function removeFile(userId, id) {
  const row = await owned(userId, id);
  if (!row) return false;
  await appPool().query('DELETE FROM user_files WHERE id = ? AND user_id = ?', [id, userId]);
  if (FORMATS[row.format]) await fs.unlink(filePath(row.storage_key, row.format)).catch(() => {});
  console.log(`[files] removed ${id}`);
  return true;
}

function decodeXml(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function texts(xml, tag, para) {
  const broken = xml.replace(new RegExp(`</${para}>`, 'g'), '\n');
  const re = new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`, 'g');
  const bits = [];
  let m;
  while ((m = re.exec(broken))) bits.push(decodeXml(m[1]));
  return bits.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// A short reading of the file for the preview pane. The original bytes are not rewritten.
export async function previewStored(userId, id) {
  const got = await readStored(userId, id);
  if (!got) return null;
  if (!got.onDisk) return { file: present(got.row, false), kind: 'expired', message: 'This file is no longer available. It may have been removed from storage.' };
  const { row, buffer } = got;
  const file = present(row, true);
  // Each type gets its own viewer (user request, 9 Dec 2026). Word and PDF are drawn in the browser from the file
  // itself (fetched with ?inline=1, which does not count as a download); Excel and slides are read here.
  if (row.format === 'pdf') return { file, kind: 'pdf' };
  if (row.format === 'docx') return { file, kind: 'docx' };
  if (row.format === 'txt' || row.format === 'md' || row.format === 'csv') {
    return { file, kind: row.format === 'txt' ? 'text' : row.format, text: buffer.toString('utf8').slice(0, 200000) };
  }
  if (row.format === 'xlsx' || row.format === 'pptx') {
    try {
      const { readWorkbook, readDeck } = await import('./viewers.js');
      if (row.format === 'xlsx') return { file, kind: 'sheets', ...(await readWorkbook(buffer)) };
      return { file, kind: 'slides', ...(await readDeck(buffer)) };
    } catch (err) {
      console.warn('[files] viewer failed, showing the text instead:', err.message);
    }
  }
  if (row.format === 'docx' || row.format === 'pptx' || row.format === 'xlsx') {
    try {
      const { default: JSZip } = await import('jszip');
      const zip = await JSZip.loadAsync(buffer);
      if (row.format === 'docx') {
        const xml = await zip.file('word/document.xml')?.async('string');
        const text = xml ? texts(xml, 'w:t', 'w:p') : '';
        return { file, kind: text ? 'text' : 'unavailable', text: text.slice(0, 20000), message: text ? 'Text from the Word document. Download it to keep the layout, tables and formatting.' : 'This Word document has no text Prism can show. Download it to open the full file.' };
      }
      if (row.format === 'xlsx') {
        const shared = await zip.file('xl/sharedStrings.xml')?.async('string');
        const strings = shared ? [...shared.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((m) => decodeXml(m[1])) : [];
        const sheet = await zip.file('xl/worksheets/sheet1.xml')?.async('string');
        const cells = [];
        if (sheet) {
          for (const rowXml of sheet.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) || []) {
            const values = [...rowXml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)].map((m) => {
              const sharedCell = /\bt="s"/.test(m[1]);
              const value = (m[2].match(/<v>([^<]*)<\/v>/) || [])[1];
              if (value == null) return '';
              return sharedCell ? (strings[Number(value)] || '') : decodeXml(value);
            });
            if (values.some(Boolean)) cells.push(values.join('\t'));
          }
        }
        const text = (cells.length ? cells : strings).slice(0, 200).join('\n');
        return { file, kind: text ? 'text' : 'unavailable', text: text.slice(0, 20000), message: text ? 'Values from the first sheet. Download the Excel file for the full workbook.' : 'This spreadsheet has no values Prism can show. Download it to open the full file.' };
      }
      const slides = Object.keys(zip.files)
        .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
        .sort((a, b) => Number(a.match(/slide(\d+)/)[1]) - Number(b.match(/slide(\d+)/)[1]));
      const parts = [];
      for (const name of slides.slice(0, 40)) {
        const xml = await zip.file(name).async('string');
        const text = texts(xml, 'a:t', 'a:p');
        if (text) parts.push(`Slide ${parts.length + 1}\n${text}`);
      }
      const text = parts.join('\n\n');
      return { file, kind: text ? 'text' : 'unavailable', text: text.slice(0, 20000), message: text ? 'Text from the slides. Download the PowerPoint file to see the layout and animations.' : 'These slides have no text Prism can show. Download the PowerPoint file to open it.' };
    } catch (err) {
      console.warn('[files] preview failed:', err.message);
      return { file, kind: 'unavailable', message: 'Prism could not open a preview of this file. Download it to open the original.' };
    }
  }
  return { file, kind: 'unavailable', message: 'Preview is not available for this format. Download the original file.' };
}
