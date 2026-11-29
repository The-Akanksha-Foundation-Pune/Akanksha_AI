// Decides whether a chartable result can also be drawn on the city map: its labels must be schools.
// The records hold no coordinates for schools, only which city each one is in (AFDW.city: short name, full
// name, city), so the map groups schools by city; where a dot sits inside its city means nothing.
// Runs server-side and costs no tokens, like chart.js.
import { runReadOnlySql } from '../../schema.js';

const SCHOOLS_DB = () => process.env.SCHOOLS_DB_NAME || 'AFDW';
const CITIES = ['Mumbai', 'Pune', 'Nagpur'];
const TTL_MS = 60 * 60 * 1000;
let cache = { at: 0, list: [] };

const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

async function schools() {
  if (Date.now() - cache.at < TTL_MS) return cache.list;
  try {
    const r = await runReadOnlySql(SCHOOLS_DB(), 'SELECT school_name, full_name, city FROM city', { maxRows: 500, timeoutMs: 5000 });
    cache = {
      at: Date.now(),
      list: r.rows.filter((s) => CITIES.includes(s.city)).map((s) => ({ code: s.school_name, name: s.full_name || s.school_name, city: s.city, key: norm(s.school_name), full: norm(s.full_name) })),
    };
  } catch (err) {
    console.warn('[map] school list not loaded:', err.message);
    cache = { at: Date.now() - TTL_MS + 60_000, list: cache.list }; // try again in a minute
  }
  return cache.list;
}

// A label is a school when it is the short name or the full name, or starts with the short name: other
// systems write "SBP-BP", "NMMC-93" or "LDRKEMS-Kalewadi" for AFDW's SBP, NMMC93 and LDRKEMS. The longest
// short name wins, so "SBP-MOSHI" goes to SBPMO, not SBP.
function match(label, list) {
  const k = norm(label);
  if (!k) return null;
  return list.find((s) => s.key === k || s.full === k)
    || [...list].sort((a, b) => b.key.length - a.key.length).find((s) => s.key.length >= 3 && k.startsWith(s.key))
    || null;
}

// chart = { x, y: [names], data: [[label, v1, ...]] } from suggestChart. Returns the map spec or null.
export async function suggestMap(chart) {
  if (!chart?.data?.length || chart.data.length < 3) return null;
  const list = await schools();
  if (!list.length) return null;
  const points = [];
  const unplaced = [];
  for (const row of chart.data) {
    const s = match(row[0], list);
    if (s) points.push({ label: row[0], school: s.name, city: s.city, value: row[1] });
    else unplaced.push(row[0]);
  }
  // Only a result that is mostly schools is a map; a list of grades or months is not.
  if (points.length < 3 || points.length < chart.data.length * 0.6) return null;
  if (points.some((p) => p.value < 0)) return null; // a dot cannot have a negative size
  return { measure: chart.y[0], x: chart.x, points, unplaced: unplaced.slice(0, 20) };
}
