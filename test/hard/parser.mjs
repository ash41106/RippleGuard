// Reads ECO texts with known answers: node test/hard/parser.mjs <file.json> ...
import fs from 'node:fs';
import { inferProfile, mergeConfig } from '../../src/domain/index.js';
for (const file of process.argv.slice(2)) {
  let ok = 0;
  const all = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const e of all) {
    const [summary, ...rest] = e.t.split('\n');
    const p = inferProfile({ key: 'ENG-9', summary, description: rest.join('\n'), labels: ['eco'] }, mergeConfig({}));
    const good = p.currentPart === e.c && p.proposedPart === e.p;
    if (good) ok++;
    else console.log(`FAIL expected ${e.c} > ${e.p}, got ${p.currentPart} > ${p.proposedPart} | ${e.t.replace(/\n/g, ' / ').slice(0, 110)}`);
  }
  console.log(`${file}: ${ok}/${all.length}`);
}
