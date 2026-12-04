// Static file serving for web/. GET and HEAD only; the resolved path must stay inside the web root.
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';

export const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.map': 'application/json; charset=utf-8',
  '.mp4': 'video/mp4', '.webm': 'video/webm',
};

export const PLACEHOLDER_HTML = '<!doctype html><meta charset="utf-8"><title>Pay Run</title>'
  + '<p>The Pay Run demo page is not on this branch yet. The MCP endpoint is live at <code>/mcp</code>, '
  + 'the agent card at <code>/.well-known/agent.json</code>, and run records at <code>/data/runs/index.json</code>.</p>';

// Map a URL path to an absolute file path inside webRoot, or null when it is not allowed.
// Refuses: bad percent-encoding, NUL, backslashes, ".." and any dot-segment (hidden files).
export function resolveStaticPath(webRoot, urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath); } catch { return null; }
  if (decoded.includes('\0') || decoded.includes('\\') || !decoded.startsWith('/')) return null;
  const segments = decoded.split('/').filter(Boolean);
  if (segments.some(s => s.startsWith('.'))) return null;
  const resolved = join(webRoot, ...segments);
  return resolved === webRoot || resolved.startsWith(webRoot + sep) ? resolved : null;
}

export const cacheControlFor = urlPath => (urlPath.startsWith('/data/') ? 'public, max-age=10'
  : /\.html?$/.test(urlPath) || urlPath.endsWith('/') ? 'public, max-age=60' : 'public, max-age=300');

export async function serveStatic(req, res, { webRoot, notFound }) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return notFound(res, 405, 'method not allowed');
  }
  const pathname = new URL(req.url, 'http://x').pathname;
  const target = resolveStaticPath(webRoot, pathname);
  if (!target) return notFound(res, 404, 'not found');
  let file = target;
  try {
    let info = await stat(file);
    if (info.isDirectory()) { file = join(file, 'index.html'); info = await stat(file); }
    if (!info.isFile()) return notFound(res, 404, 'not found');
    // a symlink inside web/ must not lead out of it
    const [realFile, realRoot] = await Promise.all([realpath(file), realpath(webRoot)]);
    if (!realFile.startsWith(realRoot + sep)) return notFound(res, 404, 'not found');
    res.writeHead(200, { 'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': info.size, 'Cache-Control': cacheControlFor(pathname) });
    if (req.method === 'HEAD') return res.end();
    createReadStream(realFile).on('error', () => res.destroy()).pipe(res);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      if (pathname === '/') {
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
        return res.end(req.method === 'HEAD' ? undefined : PLACEHOLDER_HTML);
      }
      return notFound(res, 404, 'not found');
    }
    throw error;
  }
}
