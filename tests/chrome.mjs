import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { previewHandler, createProfile, removeProfile, browserArgs } from '../skills/taste-skill/scripts/security.mjs';

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function openChrome(root) {
  const exe = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => p && fs.existsSync(p));
  if (!exe) throw new Error('No Chromium browser found; set CHROME_PATH');
  const server = http.createServer(previewHandler(root));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const profile = createProfile(undefined, 'browser-tests');
  const args = ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--mute-audio', ...browserArgs(), 'about:blank'];
  const child = spawn(exe, args, { stdio: 'ignore', windowsHide: true });
  const kill = () => {
    if (child.exitCode !== null || !child.pid) return;
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else child.kill('SIGKILL');
  };
  process.prependListener('exit', kill);
  let ws, seq = 0, sid; const pending = new Map(), handlers = [];
  try {
    let port;
    for (let i = 0; i < 150 && !port; i++) { await sleep(100); try { port = +fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} }
    if (!port) throw new Error('Chromium did not start');
    const version = await (await fetch('http://127.0.0.1:' + port + '/json/version')).json();
    ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id); pending.delete(m.id); clearTimeout(p.timer);
        m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
      } else for (const fn of handlers) fn(m);
    };
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++seq, timer = setTimeout(() => { pending.delete(id); reject(new Error(method + ' timed out')); }, 60000);
      pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
    const target = await send('Target.createTarget', { url: 'about:blank' });
    sid = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
    const S = (m, p) => send(m, p, sid);
    await S('Page.enable'); await S('Runtime.enable');
    const errors = [];
    handlers.push(m => { if (m.sessionId === sid && m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
    const evaluate = async expression => {
      const r = await S('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    return { origin, args, version: version.Browser, S, evaluate, errors,
      async navigate(url) { errors.length = 0; await S('Page.navigate', { url: new URL(url, origin).href }); await sleep(1200); },
      async close() { try { await send('Browser.close'); } catch {} ws.close(); kill(); await sleep(800); server.close(); process.removeListener('exit', kill); removeProfile(profile); },
    };
  } catch (e) { ws?.close(); kill(); await sleep(800); server.close(); process.removeListener('exit', kill); removeProfile(profile); throw e; }
}
