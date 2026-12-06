const AL = '23456789CFGHJMPQRVWX';
const UA = 'costa-rica-trip-sync (github.com/brianrgmckenzie/costa-rica-trip)';

function olcPrefix(lat, lng) {
  let la = lat + 90, ln = lng + 180, res = 20, out = '';
  for (let i = 0; i < 2; i++) {
    const a = Math.floor(la / res), b = Math.floor(ln / res);
    la -= a * res; ln -= b * res;
    out += AL[a] + AL[b];
    res /= 20;
  }
  return out;
}

function olcDecode(code) {
  const d = code.replace('+', '').slice(0, 10);
  let la = -90, ln = -180, res = 20;
  for (let i = 0; i < d.length; i += 2) {
    la += AL.indexOf(d[i]) * res;
    ln += AL.indexOf(d[i + 1]) * res;
    if (i + 2 < d.length) res /= 20;
  }
  return [la + res / 2, ln + res / 2];
}

export function recoverShort(short, ref) {
  let [la, ln] = olcDecode(olcPrefix(ref[0], ref[1]) + short);
  if (la - ref[0] > 0.5) la -= 1; else if (ref[0] - la > 0.5) la += 1;
  if (ln - ref[1] > 0.5) ln -= 1; else if (ref[1] - ln > 0.5) ln += 1;
  return [la, ln];
}

const cache = new Map();
let last = 0;
async function geocode(q) {
  if (cache.has(q)) return cache.get(q);
  const wait = 1100 - (Date.now() - last);
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  last = Date.now();
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`Nominatim ${r.status}`);
  const j = (await r.json())[0];
  const v = j ? [Number(j.lat), Number(j.lon)] : null;
  cache.set(q, v);
  return v;
}

async function locate(addr) {
  const pc = /\b([A-Z0-9]{4}\+[A-Z0-9]{2,})\b/.exec(addr);
  if (pc) {
    const parts = addr.split(',').map(s => s.trim());
    const ref = await geocode(parts.slice(-2).join(', '));
    return ref ? recoverShort(pc[1], ref) : null;
  }
  return geocode(addr);
}

export async function derivePlaces(days) {
  const out = [];
  for (const d of days) {
    for (const line of [d.title, ...(d.body || '').split('\n')]) {
      for (const m of line.matchAll(/\[([^\]]+)\]\(https:\/\/maps\.app\.goo\.gl\/[^)\s]+\) \(([^()]+), (-?\d+\.\d+), (-?\d+\.\d+)\)/g)) {
        out.push({ iso: d.iso, name: m[1], note: m[2], lat: Number(m[3]), lng: Number(m[4]) });
      }
      for (const m of line.matchAll(/\[([^\]]+)\]\(https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=[^)\s]+\)/g)) {
        const addr = m[1];
        const pre = line.slice(0, m.index).replace(/[\s(]+$/, '');
        const at = /@\s*([^@]+)$/.exec(pre);
        const parts = addr.split(',').map(x => x.trim());
        const name = at ? at[1].trim() : /^[A-Z0-9]{4}\+/.test(parts[0]) && parts.length > 2 ? parts[parts.length - 2] : parts[0];
        const pos = await locate(addr);
        if (!pos) throw new Error(`Could not locate ${addr}`);
        out.push({ iso: d.iso, name, note: addr, lat: pos[0], lng: pos[1] });
      }
    }
  }
  return out;
}
