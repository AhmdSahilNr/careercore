'use strict';
// Captures the README screenshots from the built demo (fictional data) with headless Edge or Chromium.
// Usage: node scripts/capture-screenshots.cjs   (set P3_EDGE to the browser executable if needed)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { waitFor, ephemeralPort, protocol } = require('../tests/check-preview.cjs');

const root = path.join(__dirname, '..');
const out = path.join(root, 'assets', 'screenshots');
const edge = process.env.P3_EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const shots = [
  { name: 'today.png', route: '#today', width: 1440, height: 900, ready: '.action-row' },
  { name: 'recommendations.png', route: '#apply', width: 1440, height: 900, ready: '.recommendation-group' },
  { name: 'applications.png', route: '#active', width: 1440, height: 900, ready: '.record-row' },
  { name: 'briefing.png', route: '#runs', width: 1440, height: 900, ready: '.operations-briefings details',
    prepare: `(()=>{const d=document.querySelector('.operations-briefings details[data-label="Latest research report"]');d.open=true;
      const top=d.getBoundingClientRect().top+scrollY-90;scrollTo(0,top)})()` },
  { name: 'today-dark.png', route: '#today', width: 1440, height: 900, ready: '.action-row', dark: true },
  { name: 'mobile-light.png', route: '#today', width: 390, height: 780, mobile: true, ready: '.action-row' },
  { name: 'mobile-dark.png', route: '#today', width: 390, height: 780, mobile: true, ready: '.action-row', dark: true }
];

(async () => {
  const port = await ephemeralPort();
  const server = spawn(process.execPath, [path.join(__dirname, 'serve-demo.cjs'), String(port)], { windowsHide: true });
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'p3-shots-'));
  const browser = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--hide-scrollbars',
    '--remote-debugging-port=0', '--user-data-dir=' + temp, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  try {
    const origin = `http://127.0.0.1:${port}/`;
    await waitFor(async () => (await fetch(origin)).ok, 'demo server');
    const debugPort = await waitFor(() => fs.readFileSync(path.join(temp, 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0], 'browser port');
    const target = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(t => t.type === 'page'), 'page');
    const client = await protocol(target.webSocketDebuggerUrl);
    const evaluate = async expression => (await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;
    fs.mkdirSync(out, { recursive: true });
    for (const shot of shots) {
      await client.send('Emulation.setDeviceMetricsOverride', { width: shot.width, height: shot.height, deviceScaleFactor: 1, mobile: !!shot.mobile });
      await client.send('Page.navigate', { url: origin + shot.route });
      await waitFor(() => evaluate(`!!document.querySelector(${JSON.stringify(shot.ready)})`), shot.name);
      // Use the app's own saved theme so the theme button label matches the mode shown.
      await evaluate(`localStorage.setItem('recruitment-control:theme',${JSON.stringify(shot.dark ? 'dark' : 'light')})`);
      await client.send('Page.reload', {});
      await new Promise(resolve => setTimeout(resolve, 300));
      await waitFor(() => evaluate(`!!document.querySelector(${JSON.stringify(shot.ready)})&&document.documentElement.dataset.theme===${JSON.stringify(shot.dark ? 'dark' : 'light')}`), shot.name + ' theme');
      await evaluate('scrollTo(0,0)');
      if (shot.prepare) await evaluate(shot.prepare);
      await new Promise(resolve => setTimeout(resolve, 400));
      const image = await client.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(out, shot.name), Buffer.from(image.data, 'base64'));
      console.log('captured', shot.name);
    }
    client.close();
  } finally {
    browser.kill();
    server.kill();
    try { fs.rmSync(temp, { recursive: true }); } catch {}
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
