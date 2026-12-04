// node refresh-masjidal.mjs <out.json>  — rebuilds Noor's Masjidal directory (Node 18+).
// Runs daily from .github/workflows/masjidal.yml; the app downloads the result from GitHub Pages once a day.
// Writes only when the list changed, and refuses a list that shrank a lot (an API hiccup, not real closures).
import fs from 'node:fs';
const BASE = 'https://masjidal.com/api/v2/masjids', OUT = process.argv[2] || 'masjidal-masjids.json';
const out = [];
let page = 1, pageCount = 1;
while (page <= pageCount) {
  const r = await fetch(`${BASE}?per-page=50&page=${page}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(`HTTP ${r.status} on page ${page}`);
  pageCount = +r.headers.get('x-pagination-page-count') || pageCount;
  const j = await r.json();
  for (const m of j.items || []) {
    const lat = parseFloat(m.latitude), lon = parseFloat(m.longitude);
    if (!m.id || !isFinite(lat) || !isFinite(lon) || (lat === 0 && lon === 0) || m.is_shell_account) continue;
    const s = v => (v && v !== '-' ? String(v).trim() : '');
    out.push([m.id, s(m.name), s(m.address), s(m.city), s(m.state), s(m.country), +lat.toFixed(4), +lon.toFixed(4)]);
  }
  page++;
}
let old = null; try { old = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) {}
if (old && out.length < old.items.length * 0.8) throw new Error(`only ${out.length} masjids (had ${old.items.length}); keeping the old list`);
if (old && JSON.stringify(old.items) === JSON.stringify(out)) { console.log('unchanged', out.length); process.exit(0); }
fs.writeFileSync(OUT, JSON.stringify({ v: 1, source: BASE, at: new Date().toISOString().slice(0, 10), count: out.length, items: out }));
console.log('wrote', out.length);
