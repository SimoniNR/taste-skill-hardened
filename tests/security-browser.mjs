import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openChrome, sleep } from './chrome.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browser = await openChrome(root);
const results = { browser: browser.version, flags: browser.args.filter(a => !a.startsWith('--user-data-dir')), tests: [], iconFiles: 0 };
const check = async (name, fn) => { const evidence = await fn(); results.tests.push({ name, pass: true, evidence }); console.log('PASS', name); };
try {
  await browser.navigate('/tests/browser-harness.html');
  await browser.evaluate(`import('/skills/taste-skill/assets/security/markup.js').then(m => { window.markup = m; return true; })`);
  await check('HTML/SVG payloads are inert in Chromium', async () => {
    const payloads = [
      `<img src="/missing" onerror="window.__xss=1"><b>keep bold</b>`,
      `<svg xmlns="http://www.w3.org/2000/svg" onload='window.__xss=1'><path d="M0 0h10v10z"/></svg>`,
      `<svg xmlns="http://www.w3.org/2000/svg" onload=window.__xss=1><script>window.__xss=1</script></svg>`,
      `<svg><foreignObject><img src="/missing" onerror="window.__xss=1"></foreignObject></svg>`,
      `<svg><a href="javascript:window.__xss=1"><text>link</text></a><set attributeName="onload" to="window.__xss=1"/></svg>`,
      `<svg><use href="https://attacker.example/image.svg#x"/><path fill="url(https://attacker.example/x)"/><style>@import 'https://attacker.example/style';</style></svg>`,
      `<math><mtext><table><mglyph><style><!--</style><img title="--><img src=/missing onerror=window.__xss=1>">`,
    ];
    const r = await browser.evaluate(`(async()=>{ window.__xss=0; const h=document.createElement('div');document.body.append(h);
      const inputs=${JSON.stringify(payloads)};let unsafe=[];
      for(const input of inputs){for(const mode of ['safeHtml','safeSvg']){h.innerHTML=markup[mode](input);await new Promise(r=>setTimeout(r,60));
      for(const e of h.querySelectorAll('*')) for(const a of e.attributes) if(/^on/i.test(a.name)||/javascript:|attacker\\.example/.test(a.value)) unsafe.push(a.name+':'+a.value);
      if(h.querySelector('script,foreignObject,style,set,iframe,object'))unsafe.push('active tag');}}
      const result={executed:window.__xss,unsafe};h.remove();return result;})()`);
    assert.equal(r.executed, 0); assert.deepEqual(r.unsafe, []); return { payloads: payloads.length, ...r };
  });
  await check('letter scene preserves hostile copy as text while keeping its animated pivot', async () => {
    const r = await browser.evaluate(`(async()=>{const mount=(await import('/skills/taste-skill/assets/scenes/letter-bar-floods-the-ground/scene.js')).default;
      const root=document.createElement('section');root.className='sc';root.style.cssText='height:900px';
      root.innerHTML='<div class="sc__stage"><h2 class="lbf__line"></h2><div class="lbf__ground"><div class="lbf__next">Next</div></div></div>';
      const line=root.querySelector('h2'),copy='<img src=/missing onerror="window.__xss=1">'+' '.repeat(100)+'I'+' '.repeat(140);line.textContent=copy;document.body.append(root);
      const ctrl=mount(root);await new Promise(r=>setTimeout(r,100));const result={sameText:line.textContent===copy,images:line.querySelectorAll('img').length,pivot:!!line.querySelector('.lbf__pivot'),executed:window.__xss};ctrl.destroy();root.remove();return result;})()`);
    assert.equal(r.sameText, true); assert.equal(r.images, 0); assert.equal(r.pivot, true); assert.equal(r.executed, 0); return r;
  });
  await check('all bundled SVGs retain their drawing geometry and paint servers', async () => {
    const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    const files = walk(path.join(root, 'skills/taste-skill/assets')).filter(p => p.endsWith('.svg'));
    const failures = [];
    for (let i = 0; i < files.length; i += 40) {
      const batch = files.slice(i, i + 40).map(p => ({ name: path.relative(root, p), svg: fs.readFileSync(p, 'utf8') }));
      const r = await browser.evaluate(`(()=>{const result=[];for(const it of ${JSON.stringify(batch)}){const a=document.createElement('div'),b=document.createElement('div');a.innerHTML=it.svg;b.innerHTML=markup.safeSvg(it.svg);
        const tags='svg,g,defs,symbol,pattern,path,rect,circle,ellipse,line,polyline,polygon,linearGradient,radialGradient,stop,mask,clipPath,filter,use,image,text,tspan,textPath,marker';
        const signature=h=>[...h.querySelectorAll(tags)].map(e=>[e.localName,...[...e.attributes].filter(a=>!/^(xmlns|xmlns:xlink|class|aria-hidden|focusable|role|enable-background)$/.test(a.name)).map(a=>a.name+'='+a.value.trim()).sort()].join('|')).join('\\n');
        if(signature(a)!==signature(b))result.push(it.name);}return result;})()`);
      failures.push(...r);
    }
    results.iconFiles = files.length; assert.deepEqual(failures, []); return { svgFiles: files.length, changedGeometry: failures.length };
  });
  await check('normal sandboxed Chrome still provides WebGL2', async () => {
    const r = await browser.evaluate(`(()=>{const c=document.createElement('canvas'),g=c.getContext('webgl2');return {webgl2:!!g,version:g?.getParameter(g.VERSION)};})()`);
    assert.equal(r.webgl2, true); return r;
  });
  await check('gradient and masked SVG icons render identically through the hardened server', async () => {
    const names = ['frontapp','godot','google-drive','grpc','lovable','microsoft-edge','neovim','nextjs','power-bi','salesforce','scala','storybook','tauri','visa','visual-studio-code','webrtc'];
    const r = await browser.evaluate(`(async()=>{const failures=[];for(const name of ${JSON.stringify(names)}){
      const url='/skills/taste-skill/assets/icons/demo/'+name+'.svg',text=await(await fetch(url)).text();
      const load=src=>new Promise((r,j)=>{const i=new Image;i.onload=()=>r(i);i.onerror=j;i.src=src;});
      const [a,b]=await Promise.all([load(url),load('data:image/svg+xml,'+encodeURIComponent(markup.safeSvg(text)))]);
      const pixels=img=>{const c=document.createElement('canvas');c.width=c.height=64;const ctx=c.getContext('2d');ctx.drawImage(img,0,0,64,64);return ctx.getImageData(0,0,64,64).data;};
      const x=pixels(a),y=pixels(b);if(x.some((v,i)=>v!==y[i]))failures.push(name);
      }return {compared:${names.length},failures};})()`);
    assert.deepEqual(r.failures, []); return r;
  });
  await check('UI library loads all fragments through the sanitizer', async () => {
    await browser.navigate('/skills/taste-skill/assets/ui/index.html');
    for (let i=0;i<60;i++) { if(await browser.evaluate(`document.documentElement.dataset.ready === '1'`)) break; await sleep(500); }
    const r = await browser.evaluate(`({ready:document.documentElement.dataset.ready,fragments:document.querySelectorAll('[data-ui]').length,canvases:document.querySelectorAll('canvas').length})`);
    assert.equal(r.ready, '1'); assert.ok(r.fragments >= 15); assert.deepEqual(browser.errors, []); return r;
  });
  const out = process.env.TASTE_TEST_OUT;
  if (out) { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'security-browser.json'), JSON.stringify(results, null, 2)); }
  console.log(JSON.stringify(results, null, 2));
} finally { await browser.close(); }
