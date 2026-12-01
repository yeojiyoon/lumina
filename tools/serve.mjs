// =============================================================
// 로컬 실행용 간단한 웹 서버 (추가 설치 불필요)
// 사용법: 터미널에서 "npm start" → 브라우저에서 http://localhost:8080 접속
// ※ 이 방식에서는 프록시/동기화(서버 함수)가 동작하지 않습니다. 직접 호출 방식으로 사용하세요.
//    서버 함수까지 테스트하려면 "npx netlify dev"를 사용하세요.
// =============================================================
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'public');
const port = +(process.env.PORT || 8080);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp',
};

http.createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.startsWith('/api/')) { res.writeHead(404, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: '로컬 서버에서는 서버 함수가 없습니다. netlify dev를 사용하세요.' })); return; }
    if (p.endsWith('/')) p += 'index.html';
    const file = normalize(join(root, p));
    if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
    await stat(file);
    res.writeHead(200, {
      'content-type': types[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache',
      // netlify.toml과 같은 보안 정책 (로컬에서도 동일하게 동작하는지 확인용)
      'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' blob: data:; connect-src 'self' data: blob: https: http://localhost:* http://127.0.0.1:*; font-src 'self' https://fonts.gstatic.com; object-src 'none'; base-uri 'self'",
    });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404); res.end('Not found');
  }
}).listen(port, () => console.log(`Lumina 실행 중 → http://localhost:${port}  (종료: Ctrl+C)`));
