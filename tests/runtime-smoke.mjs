// End-to-end gate/performance smoke checks in an owned disposable project; no host installation.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createProfile, removeProfile } from '../skills/taste-skill/scripts/security.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = createProfile(undefined, 'runtime-smoke');
const run = (script, args) => spawnSync(process.execPath, [path.join(root, 'skills/taste-skill/scripts', script), ...args], {
  cwd: site, encoding: 'utf8', timeout: 180000, maxBuffer: 16e6, windowsHide: true,
});
const results = {};
try {
  fs.writeFileSync(path.join(site, 'index.html'), `<!doctype html><html lang="en" data-type="software"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="page-type" content="software"><meta name="site-kind" content="software"><title>Gate smoke test</title>
  <style>*{box-sizing:border-box}body{margin:0;font:18px Arial;color:#172117;background:#f8f6ef}main>section{min-height:100vh;padding:64px}h1{font-size:48px}button{padding:16px}</style>
  </head><body><main><section class="hero"><h1>A test tool for teams</h1><p>This intentionally incomplete page has no entrance or scroll moment.</p><button>Try demo</button></section></main></body></html>`);
  const start = run('gate.mjs', ['--start', 'index.html', '--kind', 'software', '--category', 'test tool', '--primary', 'Try demo']);
  assert.equal(start.status, 0, start.stderr);
  const gate = run('gate.mjs', ['index.html']);
  assert.equal(gate.status, 1, gate.stdout + gate.stderr);
  assert.match(gate.stdout, /GATE: FAIL/);
  assert.ok(!/GATE: (ERROR|OFF)/.test(gate.stdout));
  const state = JSON.parse(fs.readFileSync(path.join(site, '.taste-skill/gate.json'), 'utf8'));
  assert.ok(state.open?.length > 0);
  results.gate = { passed: true, expectedExit: 1, actualExit: gate.status,
    line: gate.stdout.split('\n').find(l => l.startsWith('GATE:')), openFindings: state.open.length,
    evidence: 'Incomplete design is blocked; browser checks ran, not bypassed.' };
  console.log('PASS finish gate blocks an incomplete page');
  const perfFile = path.join(site, 'perf.json');
  const perf = run('perf.mjs', ['index.html', '--runs', '1', '--w', '390', '--json', perfFile]);
  assert.ok(perf.status === 0 || perf.status === 1, perf.stdout + perf.stderr);
  const report = JSON.parse(fs.readFileSync(perfFile, 'utf8'));
  assert.equal(report.partial, false); assert.ok(report.results.length > 0);
  results.performance = { passed: true, actualExit: perf.status, complete: !report.partial,
    checks: report.results.flatMap(r => r.rows).length, failRows: report.results.flatMap(r => r.rows).filter(r => r.verdict === 'FAIL') };
  assert.equal(results.performance.failRows.length, 0, JSON.stringify(results.performance.failRows));
  console.log('PASS performance checker completes with normal browser configuration');
  if (process.env.TASTE_TEST_OUT) {
    fs.mkdirSync(process.env.TASTE_TEST_OUT, { recursive: true });
    fs.writeFileSync(path.join(process.env.TASTE_TEST_OUT, 'runtime-smoke.json'), JSON.stringify(results, null, 2));
    fs.writeFileSync(path.join(process.env.TASTE_TEST_OUT, 'gate-smoke.txt'), gate.stdout + '\n' + gate.stderr);
  }
  console.log(JSON.stringify(results, null, 2));
} finally { removeProfile(site); }
