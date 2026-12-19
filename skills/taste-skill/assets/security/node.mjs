// Shared boundaries for every local preview and browser helper. No third-party Node dependencies.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';

export const within = (root, file) => {
  const r = path.relative(root, file);
  return r === '' || (!path.isAbsolute(r) && r !== '..' && !r.startsWith('..' + path.sep));
};
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function safeWebUrl(value) {
  try { const u = new URL(value); return /^(https?:)$/.test(u.protocol) && !u.username && !u.password ? u.href : '#'; } catch { return '#'; }
}
const publicTypes = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json',
  '.glsl': 'text/plain', '.frag': 'text/plain', '.vert': 'text/plain', '.txt': 'text/plain; charset=utf-8',
};
const privatePart = p => p.startsWith('.') || /^(node_modules|__pycache__)$/i.test(p) ||
  /^(?:id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|credentials?(?:\..*)?|secrets?(?:\..*)?|package(?:-lock)?\.json|(?:pnpm-lock|yarn\.lock).*)$/i.test(p) ||
  /\.(?:pem|key|pfx|p12|sqlite3?|db|bak|log)$/i.test(p);

// Also used by the gate's Node-side source walker, which must not follow page references outside the project.
export function confinedFile(root, candidate) {
  const selected = path.resolve(root), rel = path.relative(selected, path.resolve(candidate));
  if (!within(selected, path.resolve(candidate))) throw new Error('outside root');
  const parts = rel.split(path.sep).filter(Boolean);
  if (parts.some(privatePart)) throw new Error('private path');
  const realRoot = fs.realpathSync(selected);
  let at = realRoot;
  for (const p of parts) { at = path.join(at, p); if (fs.lstatSync(at).isSymbolicLink()) throw new Error('linked path'); }
  if (!within(realRoot, fs.realpathSync(at))) throw new Error('outside root');
  return at;
}

// Called with a URL path, never with a URL-normalized pathname: reject dot segments before normalization.
export function publicFile(root, requestPath) {
  let decoded;
  try { decoded = decodeURIComponent(String(requestPath).split('?')[0]); } catch { throw new Error('invalid URL encoding'); }
  if (!decoded.startsWith('/') || /[\\\x00-\x1f\x7f:%#]/.test(decoded)) throw new Error('invalid path');
  const parts = decoded.split('/').filter(Boolean);
  if (parts.some(p => p === '..' || p === '.' || privatePart(p))) throw new Error('private path');
  const realRoot = fs.realpathSync(root);
  let file = path.resolve(realRoot, ...parts);
  if (!within(realRoot, file)) throw new Error('outside preview root');
  file = confinedFile(realRoot, file);
  if (fs.statSync(file).isDirectory()) file = confinedFile(realRoot, path.join(file, 'index.html'));
  if (!fs.statSync(file).isFile() || !publicTypes[path.extname(file).toLowerCase()]) throw new Error('not a public asset');
  return file;
}

export function previewHandler(root, { gzip = false } = {}) {
  root = fs.realpathSync(root);
  if (root === path.parse(root).root || root === fs.realpathSync(os.homedir())) throw new Error('Refusing a home directory or filesystem root as a public preview root');
  return (req, res) => {
    const deny = (status = 404) => { res.writeHead(status, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end('not available'); };
    if (!['GET', 'HEAD'].includes(req.method)) return deny(405);
    const host = req.headers.host || '';
    const port = req.socket.localPort;
    if (![`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(host)) return deny(403);
    if (req.headers['sec-fetch-site'] === 'cross-site') return deny(403);
    if (req.headers.origin && req.headers.origin !== `http://${host}`) return deny(403);
    let fd;
    try {
      const file = publicFile(root, req.url);
      const before = fs.statSync(file);
      fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      const opened = fs.fstatSync(fd);
      if (!opened.isFile() || before.dev !== opened.dev || before.ino !== opened.ino || publicFile(root, req.url) !== file) throw new Error('file changed');
      let body = fs.readFileSync(fd);
      const ext = path.extname(file).toLowerCase();
      const headers = { 'Content-Type': publicTypes[ext], 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
        'Referrer-Policy': 'no-referrer' };
      // SVGs opened directly are inert, as well as being sanitized before inline use by diagram.js.
      if (ext === '.svg') headers['Content-Security-Policy'] = "sandbox; default-src 'none'; style-src 'unsafe-inline'";
      if (gzip && /gzip/.test(req.headers['accept-encoding'] || '') && /\.(html?|m?js|css|json|svg|txt)$/.test(file)) {
        body = zlib.gzipSync(body, { level: 6 }); headers['Content-Encoding'] = 'gzip'; headers.Vary = 'Accept-Encoding';
      }
      headers['Content-Length'] = body.length;
      res.writeHead(200, headers); res.end(req.method === 'HEAD' ? undefined : body);
    } catch { deny(); } finally { if (fd !== undefined) fs.closeSync(fd); }
  };
}

// Profiles are fresh children of a validated parent; a caller's directory is never itself wiped or reused.
const owned = new Map();
function nearestReal(p) {
  let at = path.resolve(p), tail = [];
  while (!fs.existsSync(at)) { const parent = path.dirname(at); if (parent === at) throw new Error('invalid profile parent'); tail.unshift(path.basename(at)); at = parent; }
  return path.resolve(fs.realpathSync(at), ...tail);
}
export function profileParent(requested = os.tmpdir()) {
  if (typeof requested !== 'string' || !requested.trim()) throw new Error('--profile needs a parent directory');
  const abs = path.resolve(requested), real = nearestReal(abs);
  const tmp = fs.realpathSync(os.tmpdir());
  const project = path.join(fs.realpathSync(process.cwd()), '.taste-skill');
  if (!(within(tmp, abs) && within(tmp, real)) && !(within(project, abs) && within(project, real))) {
    throw new Error('--profile must be a parent under the OS temp directory or the project .taste-skill directory');
  }
  fs.mkdirSync(abs, { recursive: true });
  if (fs.realpathSync(abs) !== real) throw new Error('profile parent changed');
  return real;
}
export function createProfile(parent, name = 'browser') {
  parent = profileParent(parent);
  const dir = fs.mkdtempSync(path.join(parent, 'taste-owned-' + name.replace(/[^a-z0-9-]/gi, '') + '-'));
  const token = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(path.join(dir, '.taste-profile-owner'), token, { flag: 'wx', mode: 0o600 });
  const st = fs.lstatSync(dir);
  owned.set(dir, { dir, token, dev: st.dev, ino: st.ino });
  return dir;
}
export const profileReceipt = dir => owned.get(dir) || null;
export function removeProfileReceipt(receipt) {
  if (!receipt || !/^taste-owned-[a-z0-9-]+$/i.test(path.basename(receipt.dir))) throw new Error('not an owned profile');
  const { dir, token, dev, ino } = receipt;
  if (!fs.existsSync(dir)) return;
  const st = fs.lstatSync(dir), marker = path.join(dir, '.taste-profile-owner');
  if (st.isSymbolicLink() || !st.isDirectory() || fs.realpathSync(dir) !== dir || st.dev !== dev || st.ino !== ino ||
      fs.lstatSync(marker).isSymbolicLink() || fs.readFileSync(marker, 'utf8') !== token) throw new Error('profile ownership changed; refusing cleanup');
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
export function removeProfile(dir) {
  const receipt = owned.get(dir);
  if (!receipt) throw new Error('refusing to delete a directory not created by this process');
  removeProfileReceipt(receipt);
  owned.delete(dir);
}
process.on('exit', () => { for (const dir of owned.keys()) { try { removeProfile(dir); } catch { /* leave for manual review */ } } });

// Normal Chromium sandbox and GPU selection. No unsafe SwiftShader/WebGPU or GPU-blocklist bypass.
export const browserArgs = () => ['--remote-debugging-address=127.0.0.1', '--disable-extensions'];

// Run before the profile-cleanup exit listener, including when a launcher fails between spawn and CDP setup.
export function trackBrowser(child) {
  process.prependListener('exit', () => {
    if (!child.pid || child.exitCode !== null || child.signalCode) return;
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
  });
  return child;
}
