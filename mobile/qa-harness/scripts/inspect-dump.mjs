import { readFileSync } from 'node:fs';
const xml = readFileSync(process.argv[2], 'utf8');
let idx = 0;
while (true) {
  idx = xml.indexOf('text="Sign In"', idx);
  if (idx === -1) break;
  const nodeStart = xml.lastIndexOf('<node', idx);
  const nodeEnd = xml.indexOf('/>', idx);
  console.log(xml.substring(nodeStart, Math.min(nodeEnd + 2, nodeStart + 600)));
  console.log('---');
  idx += 1;
}
