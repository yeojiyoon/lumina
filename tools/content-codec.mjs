// =============================================================
// 내장 세계관 데이터 인코더/디코더 (개발자용)
// 내장 캐릭터·세계관 설정은 스포일러 방지를 위해 public/js/game/content.dat.js 에 암호화되어 있다.
//   디코드(스포일러 주의!): node tools/content-codec.mjs decode > content.json
//   인코드:                node tools/content-codec.mjs encode content.json
// 일반 사용자는 이 파일을 쓸 필요가 없다.
// =============================================================
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const KEY = 'lumina::ember-veil::v1';
const OUT = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'public', 'js', 'game', 'content.dat.js');

export function encode(obj) {
  const bytes = Buffer.from(JSON.stringify(obj), 'utf8');
  const k = Buffer.from(KEY);
  for (let i = 0; i < bytes.length; i++) bytes[i] ^= k[i % k.length] ^ (i * 31 & 255);
  return bytes.toString('base64');
}
export function decode(b64) {
  const bytes = Buffer.from(b64, 'base64');
  const k = Buffer.from(KEY);
  for (let i = 0; i < bytes.length; i++) bytes[i] ^= k[i % k.length] ^ (i * 31 & 255);
  return JSON.parse(bytes.toString('utf8'));
}
export function writeDat(obj) {
  const b64 = encode(obj);
  const lines = b64.match(/.{1,120}/g).join('\\\n');
  writeFileSync(OUT, `// 내장 세계관 데이터 (스포일러 방지를 위해 암호화됨). 편집: tools/content-codec.mjs\nexport const DATA = '${lines}';\n`);
  return b64.length;
}

if (process.argv[1] && process.argv[1].endsWith('content-codec.mjs')) {
  const [cmd, file] = process.argv.slice(2);
  if (cmd === 'decode') {
    const src = readFileSync(OUT, 'utf8').match(/'([\s\S]*)'/)[1].replace(/\\\n/g, '');
    process.stdout.write(JSON.stringify(decode(src), null, 1));
  } else if (cmd === 'encode') {
    console.log('written', writeDat(JSON.parse(readFileSync(file, 'utf8'))));
  } else console.log('usage: decode | encode <file.json>');
}
