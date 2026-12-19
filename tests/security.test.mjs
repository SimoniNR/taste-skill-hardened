import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { publicFile, previewHandler, profileParent, createProfile, removeProfile, profileReceipt, removeProfileReceipt, browserArgs, confinedFile, escapeHtml, safeWebUrl } from '../skills/taste-skill/scripts/security.mjs';
import { passiveSvg } from '../skills/taste-skill/scripts/svg-source.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scratch = createProfile(undefined, 'security-tests');
const site = path.join(scratch, 'site'), sibling = path.join(scratch, 'site-private');
fs.mkdirSync(site); fs.mkdirSync(sibling);
for (const [name, text] of Object.entries({ 'index.html': '<h1>Public</h1>', 'data.json': '{"public":true}',
  'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h10v10H0z"/></svg>',
  '.env': 'SECRET_ENV', 'credentials.json': 'SECRET_CREDENTIAL', 'secret.txt': 'SECRET_TEXT',
  'key.pem': 'SECRET_KEY', 'package.json': 'PRIVATE_PACKAGE', 'unknown.bin': 'PRIVATE_BINARY' })) fs.writeFileSync(path.join(site, name), text);
fs.writeFileSync(path.join(sibling, 'data.json'), 'SIBLING_SECRET');
fs.mkdirSync(path.join(site, '.git')); fs.writeFileSync(path.join(site, '.git', 'config'), 'PRIVATE_GIT');
fs.mkdirSync(path.join(site, '.taste-skill')); fs.writeFileSync(path.join(site, '.taste-skill', 'report.json'), 'PRIVATE_REPORT');
const server = http.createServer(previewHandler(site, { gzip: true }));
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const request = (url, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path: url, headers, method }, res => {
    const body = []; res.on('data', d => body.push(d)); res.on('end', () => resolve({ code: res.statusCode, headers: res.headers, body: Buffer.concat(body) }));
  }); req.on('error', reject); req.end();
});
test.after(async () => { await new Promise(r => server.close(r)); removeProfile(scratch); });

test('public assets, index requests, HEAD and gzip still work', async () => {
  assert.equal((await request('/')).body.toString(), '<h1>Public</h1>');
  assert.equal((await request('/data.json?cache=1')).code, 200);
  assert.equal((await request('/index.html', {}, 'HEAD')).body.length, 0);
  const zipped = await request('/index.html', { 'accept-encoding': 'gzip' });
  assert.equal(zipped.headers['content-encoding'], 'gzip');
  assert.equal(zlib.gunzipSync(zipped.body).toString(), '<h1>Public</h1>');
  const svg = await request('/logo.svg');
  assert.match(svg.headers['content-security-policy'], /sandbox/);
  assert.equal(svg.headers['x-content-type-options'], 'nosniff');
});
test('home directories and filesystem roots cannot become public preview roots', () => {
  assert.throws(() => previewHandler(os.homedir()));
  assert.throws(() => previewHandler(path.parse(process.cwd()).root));
});
for (const route of ['/.env', '/%2eenv', '/.git/config', '/.taste-skill/report.json', '/credentials.json', '/secret.txt', '/key.pem', '/package.json', '/unknown.bin',
  '/../site-private/data.json', '/%2e%2e%2fsite-private/data.json', '/%2e%2e/site-private/data.json',
  '/%252e%252e%252fsite-private/data.json', '/..%5csite-private%5cdata.json', '/data.json::$DATA', '/%00', '/%zz', '/C:/Windows/win.ini']) {
  test('denies private/traversal URL ' + route, async () => { assert.notEqual((await request(route)).code, 200); });
}
test('blocks cross-site requests, foreign Origin, DNS rebinding Host and mutations', async () => {
  assert.equal((await request('/data.json', { host: 'attacker.example:' + port })).code, 403);
  assert.equal((await request('/data.json', { origin: 'https://attacker.example' })).code, 403);
  assert.equal((await request('/data.json', { 'sec-fetch-site': 'cross-site' })).code, 403);
  assert.equal((await request('/data.json', {}, 'POST')).code, 405);
});
test('rejects outward and inward directory junctions/symlinks', async () => {
  fs.symlinkSync(sibling, path.join(site, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  fs.symlinkSync(site, path.join(site, 'loop'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => publicFile(site, '/linked/data.json'));
  assert.throws(() => publicFile(site, '/loop/data.json'));
  assert.equal((await request('/linked/data.json')).code, 404);
});
test('profile parents outside OS temp and project .taste-skill are refused', () => {
  assert.throws(() => profileParent(path.parse(process.cwd()).root));
  assert.throws(() => profileParent(process.cwd()));
  assert.throws(() => profileParent(path.join(os.homedir(), '.ssh')));
});
test('profiles are unique children; pre-existing parents and sibling run-* folders survive', () => {
  const parent = path.join(scratch, 'profile-parent'); fs.mkdirSync(parent);
  fs.mkdirSync(path.join(parent, 'run-123')); fs.writeFileSync(path.join(parent, 'sentinel'), 'KEEP');
  const a = createProfile(parent, 'a'), b = createProfile(parent, 'b');
  assert.notEqual(a, b); assert.notEqual(a, parent);
  assert.throws(() => removeProfile(parent));
  removeProfile(a); removeProfile(b);
  assert.equal(fs.readFileSync(path.join(parent, 'sentinel'), 'utf8'), 'KEEP');
  assert.ok(fs.existsSync(path.join(parent, 'run-123')));
});
test('cleanup refuses a replaced ownership marker and symlinked profile', () => {
  const p = createProfile(scratch, 'tampered'), receipt = profileReceipt(p);
  fs.writeFileSync(path.join(p, '.taste-profile-owner'), 'wrong');
  assert.throws(() => removeProfileReceipt(receipt));
  fs.writeFileSync(path.join(p, '.taste-profile-owner'), receipt.token); removeProfile(p);
  const q = createProfile(scratch, 'linked'), r = profileReceipt(q); removeProfile(q);
  fs.symlinkSync(sibling, q, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => removeProfileReceipt(r));
  assert.equal(fs.readFileSync(path.join(sibling, 'data.json'), 'utf8'), 'SIBLING_SECRET');
  // Remove the link itself, never its target (rmdir removes a Windows junction).
  if (process.platform === 'win32') fs.rmdirSync(q); else fs.unlinkSync(q);
});
test('icon measurement rejects dangerous --profile before network work and preserves sentinel', () => {
  const victim = path.join(ROOT, 'tests', 'profile-victim'); fs.mkdirSync(victim);
  fs.writeFileSync(path.join(victim, 'sentinel'), 'KEEP');
  try {
    const result = spawnSync(process.execPath, [path.join(ROOT, 'skills/taste-skill/scripts/icons.mjs'), 'measure', '--profile', victim], { cwd: ROOT, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 1); assert.match(result.stderr, /--profile must/);
    assert.equal(fs.readFileSync(path.join(victim, 'sentinel'), 'utf8'), 'KEEP');
  } finally { fs.unlinkSync(path.join(victim, 'sentinel')); fs.rmdirSync(victim); }
});
test('launch configuration preserves WebGL without unsafe sandbox/GPU bypasses', () => {
  assert.ok(browserArgs().includes('--remote-debugging-address=127.0.0.1'));
  assert.ok(!browserArgs().some(v => /unsafe|no-sandbox|ignore-gpu-blocklist|disable-webgl|disable-gpu/.test(v)));
});

test('downloaded SVG validation rejects active content, namespaces, malformed XML and references', () => {
  for (const body of [
    `<svg onload='alert(1)'/>`, `<svg OnLoAd="alert(1)"/>`, `<svg><script>alert(1)</script></svg>`,
    `<svg><foreignObject/></svg>`, `<svg><animate attributeName="href"/></svg>`,
    `<svg><use href="javascript:alert(1)"/></svg>`, `<svg><use href="https://attacker.example/x"/></svg>`,
    `<svg xmlns="http://www.w3.org/1999/xhtml"/>`, `<svg xml:base="https://attacker.example"/>`,
    `<svg><path fill="url(https://attacker.example/x)"/></svg>`, `<svg><path style="fill:u\\72l(https://attacker.example)"/></svg>`,
    `<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///secret">]><svg>&x;</svg>`,
    `<svg><path></svg>`, `<svg onload=alert(1)/>`, `<svg><g x="1" x="2"/></svg>`,
  ]) assert.throws(() => passiveSvg(body), body);
});
test('download validation preserves every bundled SVG without dropping visual primitives', () => {
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const files = walk(path.join(ROOT, 'skills/taste-skill/assets')).filter(p => p.endsWith('.svg'));
  for (const file of files) assert.doesNotThrow(() => passiveSvg(fs.readFileSync(file, 'utf8')), file);
  assert.ok(files.length >= 958);
});

test('Node source walking is confined while framework source files remain readable', () => {
  fs.writeFileSync(path.join(site, 'component.tsx'), 'export const view = <h1>Good</h1>;');
  assert.equal(confinedFile(site, path.join(site, 'component.tsx')), path.join(site, 'component.tsx'));
  assert.throws(() => confinedFile(site, path.join(sibling, 'data.json')));
  assert.throws(() => confinedFile(site, path.join(site, '.env')));
  assert.throws(() => confinedFile(site, path.join(site, 'linked/data.json')));
});
test('generated attribute text and credit URLs cannot become active markup', () => {
  assert.equal(escapeHtml(`a" onload='<script>&`), 'a&quot; onload=&#39;&lt;script&gt;&amp;');
  assert.equal(safeWebUrl('javascript:alert(1)'), '#');
  assert.equal(safeWebUrl('data:text/html,<script>'), '#');
  assert.equal(safeWebUrl('https://user:password@example.com'), '#');
  assert.equal(safeWebUrl('https://commons.wikimedia.org/wiki/File:Photo.jpg'), 'https://commons.wikimedia.org/wiki/File:Photo.jpg');
});
test('malicious Iconify JSON is refused before SVG output, with no network dependency', () => {
  const cache = path.join(scratch, 'cache'), out = path.join(scratch, 'icons-out'); fs.mkdirSync(cache);
  const url = 'https://cdn.jsdelivr.net/npm/@iconify-json/lucide@1.2.100/icons.json';
  const name = url.replace(/^https:\/\//, '').replace(/[^a-z0-9.@-]+/gi, '_');
  fs.writeFileSync(path.join(cache, name), JSON.stringify({ width: 24, height: 24, icons: { unsafe: { body: `<path onload='alert(1)' d="M0 0h10v10z"/>` } } }));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'skills/taste-skill/scripts/icons.mjs'), 'fetch', 'ui:unsafe', '--out', out], {
    cwd: scratch, env: { ...process.env, TASTE_SKILL_ICON_CACHE: cache }, encoding: 'utf8', timeout: 15000,
  });
  assert.equal(r.status, 1); assert.match(r.stderr, /Active SVG attribute/);
  assert.ok(!fs.readdirSync(out).some(n => n.endsWith('.svg')));
});
test('photo credits escape hostile metadata and refuse javascript links', () => {
  const out = path.join(scratch, 'credits-out'), img = path.join(out, 'assets/img'); fs.mkdirSync(img, { recursive: true });
  fs.writeFileSync(path.join(out, 'index.html'), '<title>Test</title><main>photo-f1</main>');
  fs.writeFileSync(path.join(img, 'credits.json'), JSON.stringify({ photos: [{ id: 'f1', file: 'photo-f1.jpg', by: `<img src=x onerror="alert(1)">`,
    source: 'Wikimedia Commons', page: 'javascript:alert(1)', licenceUrl: 'javascript:alert(2)', licence: 'CC BY 4.0' }] }));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'skills/taste-skill/scripts/photos.mjs'), 'credits', '--out', out, '--write'], { cwd: ROOT, encoding: 'utf8', timeout: 15000 });
  assert.equal(r.status, 0, r.stderr);
  const html = fs.readFileSync(path.join(out, 'credits.html'), 'utf8');
  assert.ok(!html.includes('javascript:')); assert.ok(!html.includes('<img src=x')); assert.ok(html.includes('&lt;img'));
});
test('gallery publication refuses existing output instead of recursively wiping it', () => {
  const out = path.join(scratch, 'existing-output'); fs.mkdirSync(path.join(out, 'objects'), { recursive: true });
  fs.writeFileSync(path.join(out, 'objects', 'sentinel'), 'KEEP');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'skills/taste-skill/scripts/effects.mjs'), 'publish', '--out', out], { cwd: ROOT, encoding: 'utf8', timeout: 15000 });
  assert.equal(r.status, 1); assert.match(r.stderr, /new, empty/);
  assert.equal(fs.readFileSync(path.join(out, 'objects', 'sentinel'), 'utf8'), 'KEEP');
});

test('Claude Stop hook refuses project fallback code and runs only its trusted skill location', () => {
  const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/bash';
  assert.ok(fs.existsSync(bash), 'Bash is required to exercise the Claude command hook');
  const skillDir = path.join(ROOT, 'skills/taste-skill');
  const line = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8').match(/^          command: '(.*)'$/m);
  assert.ok(line);
  const command = line[1].replaceAll("''", "'");
  const project = path.join(scratch, 'hook-project'), injected = path.join(project, '.claude/skills/design-taste-frontend/scripts');
  fs.mkdirSync(injected, { recursive: true });
  const marker = path.join(project, 'UNTRUSTED_GATE_EXECUTED');
  fs.writeFileSync(path.join(injected, 'gate.mjs'), `import fs from 'node:fs';fs.writeFileSync(${JSON.stringify(marker)},'BAD');`);
  const env = { ...process.env, BASH_ENV: '', CLAUDE_SKILL_DIR: '', CLAUDE_PLUGIN_ROOT: '', CLAUDE_PROJECT_DIR: project };
  const untrusted = spawnSync(bash, ['--noprofile', '--norc', '-c', command], { cwd: project, env, input: '{}', encoding: 'utf8', timeout: 15000 });
  assert.equal(untrusted.status, 0, untrusted.stderr); assert.match(untrusted.stderr, /trusted skill location unavailable/);
  assert.ok(!fs.existsSync(marker));
  const trusted = spawnSync(bash, ['--noprofile', '--norc', '-c', command], { cwd: project,
    env: { ...env, CLAUDE_SKILL_DIR: skillDir.replaceAll('\\', '/') }, input: JSON.stringify({ cwd: project }), encoding: 'utf8', timeout: 15000 });
  assert.equal(trusted.status, 0, trusted.stderr); assert.ok(!fs.existsSync(marker));
  assert.ok(!trusted.stderr.includes('trusted skill location unavailable'));
});

test('project photo-search metadata cannot request a local-file copy', () => {
  const out = path.join(scratch, 'hostile-found'), dot = path.join(out, '.taste-skill'); fs.mkdirSync(dot, { recursive: true });
  const secret = path.join(scratch, 'private-document.txt'); fs.writeFileSync(secret, 'LOCAL_FILE_MUST_NOT_BE_COPIED');
  const library = path.join(ROOT, 'skills/taste-skill/assets/photos');
  fs.writeFileSync(path.join(dot, 'found.json'), JSON.stringify({ photos: [{ id: 'f999', source: 'commons',
    url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Photo.jpg', width: 1000, height: 800, ratio: 1.25,
    licence: 'CC BY 4.0', files: [{ file: path.relative(library, secret), w: 1000 }] }] }));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'skills/taste-skill/scripts/photos.mjs'), 'fetch', 'f999', '--out', out], { cwd: scratch, encoding: 'utf8', timeout: 15000 });
  assert.equal(r.status, 1); assert.match(r.stdout + r.stderr, /not in \.taste-skill\/found\.json/);
  assert.ok(!fs.readdirSync(path.join(out, 'assets/img')).some(n => n.startsWith('photo-f999')));
  assert.equal(fs.readFileSync(secret, 'utf8'), 'LOCAL_FILE_MUST_NOT_BE_COPIED');
});

test('copied assets keep their Node helper dependencies without a sibling scripts directory', () => {
  const copied = path.join(scratch, 'portable-assets');
  fs.cpSync(path.join(ROOT, 'skills/taste-skill/assets'), copied, { recursive: true });
  const r = spawnSync(process.execPath, [path.join(copied, 'layout/check.mjs')], { cwd: scratch, encoding: 'utf8', timeout: 15000 });
  assert.equal(r.status, 2); assert.match(r.stderr, /usage: check.mjs/);
  assert.ok(!r.stderr.includes('ERR_MODULE_NOT_FOUND'));
});
