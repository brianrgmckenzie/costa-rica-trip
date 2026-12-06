const RE = /\[([^\]]+)\]\((https:\/\/maps\.app\.goo\.gl\/[^)\s]+)\)/g;

async function place(url) {
  try {
    const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
    const loc = r.headers.get('location') || '';
    const name = /\/maps\/place\/([^/@]+)/.exec(loc)?.[1];
    if (!name) return '';
    const ll = /!3d(-?[\d.]+)!4d(-?[\d.]+)/.exec(loc);
    const label = decodeURIComponent(name.replace(/\+/g, ' ')).replace(/[\[\]()<>]/g, '').slice(0, 80);
    return ll ? `${label}, ${(+ll[1]).toFixed(4)}, ${(+ll[2]).toFixed(4)}` : label;
  } catch {
    return '';
  }
}

export async function addPlaces(data) {
  const urls = new Set();
  const scan = s => { for (const m of s.matchAll(RE)) urls.add(m[2]); };
  data.days.forEach(d => { scan(d.title); if (d.body) scan(d.body); });
  data.bookings.forEach(b => b.rows.forEach(r => scan(r[1])));
  const found = new Map();
  for (const u of urls) found.set(u, await place(u));
  const fix = s => s.replace(RE, (all, t, u) => (found.get(u) ? `${all} (${found.get(u)})` : all));
  data.days.forEach(d => { d.title = fix(d.title); if (d.body) d.body = fix(d.body); });
  data.bookings.forEach(b => b.rows.forEach(r => { r[1] = fix(r[1]); }));
  return data;
}
