// node refresh-masjidal.mjs <out.json>  — rebuilds Noor's Masjidal directory (Node 18+).
// Runs daily from .github/workflows/masjidal.yml; the app downloads the result from GitHub Pages once a day.
// 1. the list (api/v2/masjids, 50 a page)
// 2. per masjid, what the app can't read itself (api/v2 has no CORS): every Jumu'ah for the coming Friday
//    (jummah1, jummah2, jummah3, …; the app's live feed only carries the first two) and the masjid's special
//    prayers (Eid, Taraweeh, Qiyam, extra jama'ahs…). Stored under "extra" only for masjids that have something.
// Writes only when something changed, and refuses a list that shrank a lot (an API hiccup, not real closures).
import fs from 'node:fs';
const BASE = 'https://masjidal.com/api/v2/masjids', OUT = process.argv[2] || 'masjidal-masjids.json';
const H = { headers: { 'User-Agent': 'Mozilla/5.0' } }, s = v => (v && v !== '-' ? String(v).trim() : '');
async function get(url, tries = 3) {
  for (let i = 1; ; i++) {
    try { const r = await fetch(url, H); if (r.ok) return r; if (r.status < 500 && r.status !== 429) throw new Error(`HTTP ${r.status}`); } catch (e) { if (i >= tries) throw e; }
    if (i >= tries) throw new Error('failed: ' + url);
    await new Promise(ok => setTimeout(ok, 2000 * i));
  }
}
const out = [];
for (let page = 1, pages = 1; page <= pages; page++) {
  const r = await get(`${BASE}?per-page=50&page=${page}`);
  pages = +r.headers.get('x-pagination-page-count') || pages;
  for (const m of (await r.json()).items || []) {
    const lat = parseFloat(m.latitude), lon = parseFloat(m.longitude);
    if (!m.id || !isFinite(lat) || !isFinite(lon) || (lat === 0 && lon === 0) || m.is_shell_account) continue;
    out.push([m.id, s(m.name), s(m.address), s(m.city), s(m.state), s(m.country), +lat.toFixed(4), +lon.toFixed(4)]);
  }
}
let old = null; try { old = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) {}
if (old && out.length < old.items.length * 0.8) throw new Error(`only ${out.length} masjids (had ${old.items.length}); keeping the old list`);

// next Friday (UTC date; every masjid's Friday overlaps it)
const d = new Date(); d.setUTCDate(d.getUTCDate() + ((5 - d.getUTCDay() + 7) % 7)); const fri = d.toISOString().slice(0, 10);
const extra = {}; let fails = 0;
const ids = out.map(x => x[0]);
await Promise.all(Array.from({ length: 4 }, async (_, w) => {   // 4 at a time: gentle on Masjidal
  for (let i = w; i < ids.length; i += 4) {
    const id = ids[i];
    try {
      const j = await (await get(`${BASE}/${id}?expand=times,special_prayers&date_start=${fri}&date_end=${fri}`)).json();
      const q = ((j.times || [])[0] || {}).iqamah || {};
      const jum = Object.keys(q).filter(k => /^jum/i.test(k)).sort((a, b) => (+a.replace(/\D/g, '') || 0) - (+b.replace(/\D/g, '') || 0)).map(k => s(q[k])).filter(Boolean);
      const sp = (j.special_prayers || []).filter(p => s(p.title)).map(p => [s(p.title), s(p.sub_title), s(p.reciter), +p.prayer_time_type || 0, s(p.prayer_time)]);
      const e = {}; if (jum.length > 2) e.j = jum; if (sp.length) e.sp = sp;
      if (Object.keys(e).length) extra[id] = e;
    } catch (err) { fails++; if (old && old.extra && old.extra[id]) extra[id] = old.extra[id]; }   // keep yesterday's on a failure
  }
}));
if (fails > ids.length * 0.2) throw new Error(`${fails} masjid records failed; keeping the old list`);

const sorted = Object.fromEntries(Object.keys(extra).sort().map(k => [k, extra[k]]));   // fetched in parallel: fix the order
for (const k of Object.keys(extra)) delete extra[k]; Object.assign(extra, sorted);
const same = old && JSON.stringify(old.items) === JSON.stringify(out) && JSON.stringify(old.extra || {}) === JSON.stringify(extra);
console.log(`${out.length} masjids, ${Object.keys(extra).length} with extras, ${fails} failed${same ? ', unchanged' : ''}`);
if (same) process.exit(0);
fs.writeFileSync(OUT, JSON.stringify({ v: 1, source: BASE, at: new Date().toISOString().slice(0, 10), count: out.length, items: out, extra }));
