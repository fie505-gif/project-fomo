import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..', 'out');

function parsePort() {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    if ((args[i] === '-p' || args[i] === '--port') && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    }
    if (args[i].startsWith('--port=')) {
      const parsed = Number(args[i].slice('--port='.length));
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    }
  }
  const envPort = Number(process.env.PORT);
  if (Number.isInteger(envPort) && envPort > 0) return envPort;
  return 3000;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
};

function resolveHeaders(urlPath, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  let contentType = MIME_TYPES[ext] || 'application/octet-stream';
  if (urlPath === '/manifest.json') {
    contentType = 'application/manifest+json; charset=utf-8';
  }

  const headers = {
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  };

  if (urlPath === '/service-worker.js') {
    headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
    headers['Service-Worker-Allowed'] = '/';
  } else if (urlPath.startsWith('/_next/static/')) {
    headers['Cache-Control'] = 'public, max-age=31536000, immutable';
  } else if (urlPath.startsWith('/tesseract/')) {
    headers['Cache-Control'] = 'public, max-age=604800';
  }

  return headers;
}

function resolveCandidateFile(urlPath) {
  const cleaned = decodeURIComponent(urlPath).replace(/^\/+/, '');
  const candidate = path.resolve(OUT_DIR, cleaned);

  // Guard against directory traversal outside out/
  if (candidate !== OUT_DIR && !candidate.startsWith(OUT_DIR + path.sep)) {
    return null;
  }

  if (urlPath === '/' || cleaned === '') {
    const indexPath = path.join(OUT_DIR, 'index.html');
    return fs.existsSync(indexPath) ? indexPath : null;
  }

  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return candidate;
  }

  const htmlFallback = `${candidate}.html`;
  if (fs.existsSync(htmlFallback) && fs.statSync(htmlFallback).isFile()) {
    return htmlFallback;
  }

  const nestedIndex = path.join(candidate, 'index.html');
  if (fs.existsSync(nestedIndex) && fs.statSync(nestedIndex).isFile()) {
    return nestedIndex;
  }

  return null;
}

const port = parsePort();

const server = http.createServer((req, res) => {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  const rawUrl = req.url || '/';
  let urlPath = '/';
  try {
    urlPath = new URL(rawUrl, `http://localhost:${port}`).pathname;
  } catch {
    urlPath = rawUrl.split('?')[0] || '/';
  }

  const filePath = resolveCandidateFile(urlPath);
  if (!filePath) {
    const notFoundPath = path.join(OUT_DIR, '404.html');
    if (fs.existsSync(notFoundPath)) {
      const body = fs.readFileSync(notFoundPath);
      res.writeHead(404, {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      });
      if (method === 'HEAD') {
        res.end();
      } else {
        res.end(body);
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const headers = resolveHeaders(urlPath, filePath);
  const body = fs.readFileSync(filePath);
  res.writeHead(200, headers);
  if (method === 'HEAD') {
    res.end();
  } else {
    res.end(body);
  }
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Project FOMO static server listening on http://localhost:${port} (serving ${OUT_DIR})`);
});
