// The rules Prism follows, from two places:
//   - the rules file, server/prompts/RULES.md: plain Markdown that the data owners' instructions go into, such as
//     "consultant questions are answered from consultant_mgmt". It is re-read when it changes on disk, so an edit
//     needs no restart; the next request picks it up (and rewrites the prompt cache once);
//   - rules a super admin approved from the nightly review (modules/review, table rule_suggestions, migration 019),
//     added after the file under their own heading. They are read from the database every minute and at once when
//     one is approved, edited or retired. Without the migration there are none.
// rulesText() is read by:
//   - the system prompt of every answer (routes/chat.js), right after the base prompt, so it is in front of the
//     cached schema block and costs nothing extra once cached;
//   - the Auto database picker (modules/autodb), where a rule beats the catalog's descriptions;
//   - the nightly review (modules/review), which judges answers against the rules and suggests new ones.
// rulesChangedAt() is the cut-off for answer reuse (routes/chat.js, findRecentAnswer): an answer written before the
// rules last changed is not handed back again.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appPool } from './appDb.js';

const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../prompts/RULES.md');
let cached = { mtime: 0, text: '' };
let approved = { text: '', changedAt: null };
let failing = false; // the last read of the approved rules failed (logged once, and again once it works)

export async function refreshApprovedRules() {
  try {
    const [rows] = await appPool().query("SELECT rule_text FROM rule_suggestions WHERE status = 'approved' ORDER BY id");
    // updated_at, not decided_at (11 Dec 2026): saving new wording for a rule in use sets no decision time, so an
    // edit left answers made under the old wording reusable. updated_at moves on every approve, retire and edit, and
    // a rule once approved stays approved or retired (modules/review refuses the rest), so it never moves back.
    const [[last]] = await appPool().query("SELECT MAX(updated_at) AS at FROM rule_suggestions WHERE status IN ('approved','retired')");
    approved = {
      text: rows.length ? `## Rules added from the nightly review\n\n${rows.map((r) => r.rule_text.trim()).join('\n\n')}` : '',
      changedAt: last?.at ? new Date(last.at) : null,
    };
  } catch (err) {
    if (err.code !== 'ER_NO_SUCH_TABLE') {
      // A dropped connection or a timeout keeps the rules last read (11 Dec 2026). Before, any failure blanked them:
      // for up to a minute Prism answered without them, and the reuse cut-off fell back to the file's time.
      if (!failing) console.warn(`[rules] Could not read the approved review rules (${err.message}); keeping the last ones read until a read works.`);
      failing = true;
      return;
    }
    approved = { text: '', changedAt: null }; // migration 019 not applied: there are none
    failing = false;
    return;
  }
  if (failing) console.log('[rules] Reading the approved review rules works again.');
  failing = false;
}
refreshApprovedRules();
setInterval(refreshApprovedRules, 60e3).unref();

export function rulesText() {
  return [fileRules(), approved.text].filter(Boolean).join('\n\n');
}

function fileRules() {
  try {
    const mtime = fs.statSync(FILE).mtimeMs;
    if (mtime !== cached.mtime) cached = { mtime, text: fs.readFileSync(FILE, 'utf8').trim() };
  } catch {
    cached = { mtime: 0, text: '' }; // no file: no extra rules
  }
  return cached.text;
}

// When the rules last changed (null when there are none): the rules file's time, or the last time a review rule
// was approved, edited or retired, whichever is later. Answers saved before this are not reused.
export function rulesChangedAt() {
  fileRules();
  const file = cached.mtime ? new Date(cached.mtime) : null;
  if (!approved.changedAt) return file;
  return !file || approved.changedAt > file ? approved.changedAt : file;
}
