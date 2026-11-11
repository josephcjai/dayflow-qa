import { readFileSync } from 'node:fs';
const [, , filePath, field] = process.argv;
const data = JSON.parse(readFileSync(filePath, 'utf8'));
console.log(data[field]);
