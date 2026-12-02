'use strict';
// Builds demo/index.html: the real dashboard (src/dashboard.html) with an in-browser fictional database.
// No backend, login or network calls. Dates are shifted at page load so deadlines stay current.
// Gmail, Calendar and scheduled runs are simulated; edits stay in the visitor's browser tab (sessionStorage).
const fs = require('node:fs');
const path = require('node:path');
const { fictionalStore, installPreview } = require('./preview-dashboard.cjs');

// Shift every ISO date or date-time string in the fixture by whole days, keeping its original format.
function shiftDates(value, builtAt) {
  const days = Math.round((Date.now() - builtAt) / 86400000);
  if (!days) return value;
  const shift = text => {
    const m = /^(\d{4}-\d{2}-\d{2})(T(\d{2}:\d{2})(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(text);
    if (!m) return text;
    if (!m[2]) { const d = new Date(m[1] + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
    const moved = new Date(Date.parse(text.length === 16 ? text + ':00Z' : text) + days * 86400000);
    if (m[6] === 'Z' || !m[6]) return text.length === 16 ? moved.toISOString().slice(0, 16) : moved.toISOString();
    const sign = m[6][0] === '-' ? -1 : 1, [hh, mm] = m[6].slice(1).split(':').map(Number);
    const local = new Date(moved.getTime() + sign * (hh * 60 + mm) * 60000).toISOString().slice(0, 19);
    return (m[4] ? local : local.slice(0, 16)) + m[6];
  };
  const walk = node => Array.isArray(node) ? node.map(walk) : node && typeof node === 'object'
    ? Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v)])) : typeof node === 'string' ? shift(node) : node;
  return walk(value);
}

// Links that would leave the demo (Gmail, fictional careers pages) explain themselves instead.
function simulateLinks() {
  document.addEventListener('click', event => {
    const link = event.target.closest && event.target.closest('a[href]');
    if (!link) return;
    const href = link.getAttribute('href') || '';
    const message = /^https:\/\/mail\.google\.com/.test(href) ? 'Simulated: in P3 this opens the original email in your Gmail.'
      : /\.example(\.test)?([/:]|$)/.test(new URL(href, location.href).hostname + '/') ? 'Fictional link: in P3 this opens the employer’s posting.' : null;
    if (!message) return;
    event.preventDefault();
    const note = document.getElementById('toast');
    if (!note) return;
    note.textContent = message;
    note.hidden = false;
    clearTimeout(simulateLinks.timer);
    simulateLinks.timer = setTimeout(() => { note.hidden = true; }, 3200);
  }, true);
}

const root = path.join(__dirname, '..');
const builtAt = Date.now();
const store = fictionalStore();
// The shared fixture includes a deliberate Calendar fault for regression tests; visitors see a healthy simulated system.
const system = (store.meta || []).find(doc => doc.id === 'system');
if (system) {
  system.health = (system.health || []).map(item => ({ ...item, status: 'ok', detail: 'Simulated in this demo' }));
  system.last_email_scan = system.last_daily_check || new Date(builtAt).toISOString();
  system.last_email_scan_ok = true;
}
const json = JSON.stringify(store).replace(/</g, '\\u003c');
const fixture = '<script>' + shiftDates.toString() + ';' + simulateLinks.toString() + ';simulateLinks();(' +
  installPreview.toString() + ')(shiftDates(' + json + ',' + builtAt + '),"demo");</script>';
const notice = '<p class="preview-notice">Portfolio demo · fictional data · Gmail, Calendar and scheduled runs are simulated · changes stay in this browser tab</p>';
const html = fs.readFileSync(path.join(root, 'src', 'dashboard.html'), 'utf8')
  .replace(/<title>[^<]*<\/title>/, '<title>CareerCore · demo (fictional data)</title>')
  .replace('<script>', fixture + '<script>')
  .replace('<div id="banner" role="status">', '<div class="mobile-preview">' + notice + '</div><div id="banner" role="status">');
if (!html.includes('shiftDates(') || !html.includes('Portfolio demo')) throw new Error('Demo injection failed');
fs.mkdirSync(path.join(root, 'demo'), { recursive: true });
fs.writeFileSync(path.join(root, 'demo', 'index.html'), html);
console.log('demo/index.html written (' + Math.round(html.length / 1024) + ' KB)');
