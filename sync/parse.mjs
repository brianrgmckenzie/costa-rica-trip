const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TIMED = {
  '2026-12-23': { key: 'depart', time: '20:00', tz: 'America/Vancouver', mins: 60, replace: true },
  '2026-12-25': { key: 'nightwalk', summary: 'Night walk', time: '20:00', tz: 'America/Costa_Rica', mins: 120, replace: false },
  '2026-12-31': { key: 'fishing', time: '06:00', tz: 'America/Costa_Rica', mins: 240, replace: true },
};
const DROP = /^(utm_|source_impression_id$)/;

export function cleanUrl(u) {
  try {
    const url = new URL(u);
    for (const k of [...url.searchParams.keys()]) if (DROP.test(k)) url.searchParams.delete(k);
    return url.toString();
  } catch {
    return u;
  }
}

const maps = q => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q).replace(/%20/g, '+');

function richToMd(cell) {
  const text = cell?.userEnteredValue?.stringValue ?? cell?.formattedValue ?? '';
  const runs = cell?.textFormatRuns;
  const bare = s => s.replace(/https?:\/\/[^\s)]+/g, m => `[link](${cleanUrl(m)})`);
  if (!runs && cell?.hyperlink) return linked(text, cell.hyperlink);
  if (!runs) return bare(text);
  let out = '';
  runs.forEach((r, i) => {
    const start = r.startIndex ?? 0;
    const end = i + 1 < runs.length ? runs[i + 1].startIndex : text.length;
    const seg = text.slice(start, end);
    const uri = r.format?.link?.uri;
    out += uri ? linked(seg, uri) : bare(seg);
  });
  return out;
}

function linked(seg, uri) {
  const lead = seg.match(/^\s*/)[0];
  const trail = seg.match(/\s*$/)[0];
  const inner = seg.trim().replace(/https?:\/\/[^\s)]+/g, '').replace(/\s*\n\s*/g, ' ').trim();
  if (!inner) return seg;
  const href = uri.startsWith('tel:') ? uri : cleanUrl(uri);
  return `${lead}[${inner}](${href})${trail}`;
}

function addAddresses(md) {
  return md
    .split('\n')
    .map(line => {
      if (line.includes('](')) return line;
      if (/\b[A-Z0-9]{4}\+[A-Z0-9]{2,}\b/.test(line)) return `[${line.trim()}](${maps(line.trim())})`;
      return line.replace(/\(([^()]*\d[^()]*,[^()]*,[^()]*)\)/, (_, a) => `([${a}](${maps(a)}))`);
    })
    .join('\n');
}

const fv = c => (c?.formattedValue ?? '').trim();

export function parseCalendar(rows, { start, end, year }) {
  const days = [];
  let month = null;
  let y = year;
  let prev = 0;
  for (let i = 0; i < rows.length; i++) {
    const cells = rows[i].values ?? [];
    const filled = cells.filter(c => c.formattedValue !== undefined);
    if (filled.length === 1 && MONTHS.includes(fv(filled[0]).toLowerCase())) {
      month = MONTHS.indexOf(fv(filled[0]).toLowerCase());
      prev = 0;
      continue;
    }
    if (month === null || !filled.length || !filled.every(c => c.userEnteredValue?.numberValue !== undefined)) continue;
    const content = rows[i + 1]?.values ?? [];
    cells.forEach((c, col) => {
      if (c.userEnteredValue?.numberValue === undefined) return;
      const d = c.userEnteredValue.numberValue;
      if (d < prev) {
        month += 1;
        if (month > 11) { month = 0; y += 1; }
      }
      prev = d;
      const iso = `${y}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (iso < start || iso > end || !content[col]?.formattedValue) return;
      const md = addAddresses(richToMd(content[col]).replace(/[ \t]+\n/g, '\n').trim());
      const lines = md.split('\n');
      const title = lines[0].trim();
      const body = lines.slice(1).join('\n').replace(/\n{3,}/g, '\n\n').trim();
      const dt = new Date(Date.UTC(y, month, d));
      const day = { iso, date: `${DOW[dt.getUTCDay()]} ${MON[month]} ${d}`, title };
      if (body) day.body = body;
      if (/new year/i.test(md)) day.big = true;
      if (TIMED[iso]) day.timed = TIMED[iso];
      days.push(day);
    });
  }
  return days.sort((a, b) => a.iso.localeCompare(b.iso));
}

const NAMES = { whatsapp: 'WhatsApp', esim: 'eSIM', driving: 'Rental car', 'toronto accomodation': 'Toronto stay', 'data/voice': 'Data and voice' };
const money = n => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = s => {
  const m = /(-)?\s*\$?\s*([\d,]+(\.\d+)?)/.exec(s || '');
  return m ? (m[1] ? -1 : 1) * Number(m[2].replace(/,/g, '')) : null;
};

export function parseNotes(rows) {
  const items = [];
  let net = null;
  let contest = null;
  for (let i = 1; i < rows.length; i++) {
    const c = rows[i].values ?? [];
    if (/currently owe/i.test(fv(c[4]))) { net = num(fv(c[5])); continue; }
    const name = fv(c[0]);
    if (!name) continue;
    if (/^photo competition$/i.test(name)) { contest = { intro: fv(c[1]), cats: [], rules: [] }; continue; }
    if (contest && /^best /i.test(name)) { contest.cats.push([name, fv(c[1])]); continue; }
    if (contest && /^rule \d+/i.test(name)) { contest.rules.push([name, fv(c[1])]); continue; }
    items.push(c);
  }
  const bookings = [];
  const facts = [];
  for (const c of items) {
    const item = fv(c[0]);
    const link = c[2];
    const linkText = fv(link);
    const href = link?.hyperlink;
    const isCur = /^(usd|cad)$/i.test(linkText);
    const generic = /^accommodations?$/i.test(item);
    const title = generic ? `${linkText} stay` : NAMES[item.toLowerCase()] ?? item;
    let rate = fv(c[3]);
    if (/^na$/i.test(rate)) rate = '';
    let due = '';
    const dm = /^(.*?)\s+Due\s+(.+)$/i.exec(rate);
    if (dm) { rate = dm[1]; due = dm[2]; }
    const usd = /^usd$/i.test(linkText);
    const cost = rate && usd && !/US/.test(rate) ? 'US' + rate : rate;
    const paid = fv(c[4]);
    const owing = fv(c[5]);
    const owed = /\d/.test(owing) ? num(owing) : null;
    let detail = fv(c[1]) + (due ? `, due ${due}` : '');
    if (href?.startsWith('tel:')) {
      detail += `\n${linkText}\nRental office: ${decodeURIComponent(href.slice(4))}`;
    } else if (href) {
      detail = (detail ? detail + '\n' : '') + `[${linkText}](${cleanUrl(href)})`;
    } else if (linkText && !isCur) {
      detail += `\n${linkText}`;
    }
    const rowsOut = [['Detail', addAddresses(detail.trim())]];
    if (cost) rowsOut.push(['Cost', cost]);
    if (paid && paid !== 'na') rowsOut.push(['Who paid', paid]);
    if (owing && owing !== 'na') rowsOut.push(['Owing', owing === 'None' ? 'None' : owing]);
    let pill, pillClass;
    if (owed !== null) { pill = `Owing ${owing}`; pillClass = 'owe'; }
    else if (/^done$/i.test(owing)) { pill = 'Done'; pillClass = 'done'; }
    else if (/^none$/i.test(owing)) pill = 'No balance';
    else pill = 'Info';
    bookings.push({ title, cost, sub: fv(c[1]), pill, ...(pillClass && { pillClass }), rows: rowsOut });
    facts.push({ title, paid, owed, owingText: owing, done: /^done$/i.test(owing), each: /^each$/i.test(paid), usd });
  }

  const mckOwed = facts.filter(f => f.owed !== null && /mckenzie/i.test(f.paid));
  const gdOwed = facts.filter(f => f.owed !== null && /goodmen/i.test(f.paid));
  const sum = a => a.reduce((s, f) => s + f.owed, 0);
  const list = a => a.map(f => `${f.title} ${f.owingText}`).join(', ');
  const calc = sum(mckOwed) - sum(gdOwed);
  const sheetNet = net ?? calc;
  const who = sheetNet < 0 ? 'McKenzies owe Goodmen' : sheetNet > 0 ? 'Goodmen owe McKenzies' : 'All settled';
  const notCounted = [
    ...facts.filter(f => f.done).map(f => `${f.title} (marked Done)`),
    ...(facts.some(f => f.each) ? ['Items each person pays for themselves'] : []),
  ].join('. ');
  const usdItems = facts.filter(f => f.usd).map(f => f.title);
  const cents = Math.round(Math.abs(Math.abs(calc) - Math.abs(sheetNet)) * 100);
  const notes = [
    sheetNet === 0 && calc !== 0 ? 'The lines above are the original shares. The McKenzies have since paid the balance, so everyone is square.' : '',
    sheetNet !== 0 && cents > 0 ? `The net is the sheet's own figure, which uses unrounded amounts, so it is about ${cents} cents off the rounded lines above.` : '',
    'Currencies are not converted' + (usdItems.length ? `, and ${usdItems.join(', ')} ${usdItems.length > 1 ? 'are' : 'is'} in USD.` : '.'),
  ].filter(Boolean).join(' ');
  const owes = {
    title: 'Who owes who',
    cost: money(Math.abs(sheetNet)),
    sub: sheetNet === 0 ? 'Settled' : `${who}, net`,
    pill: sheetNet === 0 ? 'Settled' : 'Open',
    pillClass: sheetNet === 0 ? 'done' : 'owe',
    open: true,
    rows: [
      ['Goodmen owe McKenzies', `${money(sum(mckOwed))}\n${list(mckOwed)}`],
      ['McKenzies owe Goodmen', `${money(sum(gdOwed))}\n${list(gdOwed)}`],
      ['Net', sheetNet === 0 ? 'All settled' : `${who} ${money(Math.abs(sheetNet))}`],
      ...(notCounted ? [['Not counted', notCounted + '.']] : []),
      ['Note', notes],
    ],
  };
  bookings.splice(facts[0]?.paid === 'na' ? 1 : 0, 0, owes);
  const contestCard = contest && contest.cats.length
    ? {
        title: 'Photo competition',
        cost: '',
        sub: `${contest.cats.length} categories`,
        pill: 'Vote at the end',
        rows: [['The game', contest.intro], ...contest.cats, ...contest.rules].filter(r => r[1]),
      }
    : null;
  return { bookings, contest: contestCard };
}

export function parse(sheets, opts) {
  const get = t => sheets.find(s => s.properties.title === t)?.data?.[0]?.rowData ?? [];
  const notes = parseNotes(get('Notes'));
  return {
    days: parseCalendar(get('Calendar'), opts),
    bookings: notes.bookings,
    ...(notes.contest && { contest: notes.contest }),
    updated_at: new Date().toISOString(),
  };
}
