import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const INPUT_DIR = process.env.AUDIT_INPUT_DIR || './audit_tmp';
const TARGET_REGIONS = ['ab', 'bc', 'on', 'qc'];

function walkFiles(dir) {
  let results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results = results.concat(walkFiles(full));
    else results.push(full);
  }
  return results;
}

const files = walkFiles(INPUT_DIR).filter(
  (f) => f.endsWith('.json.gz') || f.endsWith('.json')
);

console.log('=== ALL FILES IN ARTIFACT ===');
files.forEach((f) => console.log(path.basename(f)));

for (const region of TARGET_REGIONS) {
  // Match exact region code token (e.g., _ab., -ab., /ab.) to avoid substring collisions like "on"
  const regex = new RegExp(`(^|[_\\-/])${region}([_\\-/.]|$)`, 'i');
  const match = files.find((f) => regex.test(path.basename(f)));

  console.log(`\n=== REGION: ${region.toUpperCase()} ===`);
  if (!match) {
    console.log('No exact file match found.');
    continue;
  }

  console.log('File:', path.basename(match));
  const raw = fs.readFileSync(match);
  const text = match.endsWith('.gz') ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8');
  const data = JSON.parse(text);

  console.log('Top-level keys:', Object.keys(data));
  for (const [key, val] of Object.entries(data)) {
    if (Array.isArray(val)) {
      console.log(`Array "${key}" (length: ${val.length}) sample:`, JSON.stringify(val[0], null, 2));
    }
  }
}
