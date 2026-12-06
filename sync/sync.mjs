import { createSign } from 'node:crypto';
import { parse } from './parse.mjs';
import { addPlaces } from './enrich.mjs';
import { derivePlaces } from './places.mjs';

const env = k => {
  const v = process.env[k];
  if (!v) throw new Error(`Missing ${k}`);
  return v;
};

async function token(sa) {
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', typ: 'JWT' });
  const claim = b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const sig = createSign('RSA-SHA256').update(`${head}.${claim}`).sign(sa.private_key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }),
  });
  if (!r.ok) throw new Error(`Google token ${r.status}`);
  return (await r.json()).access_token;
}

const sa = JSON.parse(env('GOOGLE_SA_JSON'));
const fields = 'sheets(properties.title,data.rowData.values(formattedValue,hyperlink,textFormatRuns,userEnteredValue))';
const g = await fetch(
  `https://sheets.googleapis.com/v4/spreadsheets/${env('SHEET_ID')}?includeGridData=true&fields=${encodeURIComponent(fields)}`,
  { headers: { Authorization: `Bearer ${await token(sa)}` } },
);
if (!g.ok) throw new Error(`Sheets ${g.status}`);

const data = await addPlaces(parse((await g.json()).sheets, {
  start: process.env.TRIP_START || '2026-12-23',
  end: process.env.TRIP_END || '2027-01-02',
  year: Number(process.env.TRIP_YEAR || 2026),
}));
if (data.days.length < 8 || data.bookings.length < 5) {
  throw new Error(`Parsed too little (${data.days.length} days, ${data.bookings.length} bookings). Not publishing.`);
}

try {
  data.places_auto = await derivePlaces(data.days);
} catch (e) {
  console.warn(`Places skipped, keeping previous: ${e.message}`);
}

const r = await fetch(`${env('SUPABASE_URL')}/rest/v1/rpc/sync_trip`, {
  method: 'POST',
  headers: { apikey: env('SUPABASE_KEY'), 'Content-Type': 'application/json' },
  body: JSON.stringify({ p_secret: env('SYNC_SECRET'), p_data: data }),
});
if (!r.ok) throw new Error(`Supabase ${r.status}`);
console.log(`Synced ${data.days.length} days, ${data.bookings.length} bookings at ${data.updated_at}`);
