'use strict';
// Focused checks for the 1 Dec 2026 owner-UAT corrections in dashboard.html, run against
// the real function source (extracted) with the TEST store's actual reminder shapes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'dashboard.html'), 'utf8');
const grab = name => {
  const start = html.indexOf(name);
  assert.ok(start >= 0, 'missing ' + name);
  let depth = 0, i = html.indexOf('{', start);
  for (; i < html.length; i++) { if (html[i] === '{') depth++; else if (html[i] === '}' && --depth === 0) break; }
  return html.slice(start, i + 1);
};
const src = [
  'const S={meta:{system:{}}};',
  grab('function isWaiting'), grab('function gmailAccount'), grab('function gmailBase'), grab('function gmailUrl'),
  grab('function gmailSearchUrl'), grab('function cleanRelative'), grab('const reminderTypeTitles'), grab('function reminderTitle'),
  'return {S,gmailUrl,gmailSearchUrl,cleanRelative,reminderTitle};'
].join('\n');
const api = new Function(src)();
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('PASS ' + name); };

check('UAT-C two reminders on one application get distinct titles (no shared combined next action)', () => {
  const form = api.reminderTitle({ record_id: 'quill-data', type: 'action', due: '2026-11-29T12:00:00+08:00' });
  const booking = api.reminderTitle({ record_id: 'quill-data', type: 'response_deadline', due: '2026-12-04T18:00:00+08:00' });
  assert.notEqual(form, booking);
  assert.doesNotMatch(form + booking, /availability form by 29 Nov; book interview slot/);
});
check('UAT-A a reminder linked to no application says so instead of a bare "Review application"', () => {
  assert.equal(api.reminderTitle({ record_id: null, type: 'response_deadline' }), 'Review a recruitment email that matched no application');
});
check('Production-shaped reminders keep their own title', () => {
  assert.equal(api.reminderTitle({ record_id: 'fictional', title: 'Fictional Analytics - Systems Intern', action: 'Submit the form' }), 'Fictional Analytics - Systems Intern');
});
check('UAT-B stale relative phrases are removed from stored text', () => {
  assert.equal(api.cleanRelative('Review posting and decide whether to apply by 1 Dec (closes in 4 days)'), 'Review posting and decide whether to apply by 1 Dec');
  assert.equal(api.cleanRelative('Book slot by 4 Dec'), 'Book slot by 4 Dec');
});
check('Gmail direct link uses the thread-f form that matches Gmail\'s own link for the same thread', () => {
  assert.equal(api.gmailUrl('1a1ed866be0f2768'), 'https://mail.google.com/mail/u/0/#all/thread-f:1882179630074373992');
  api.S.meta.system.gmail_account = 'owner@example.com';
  assert.equal(api.gmailUrl('1a1ed866be0f2768'), 'https://mail.google.com/mail/?authuser=owner%40example.com#all/thread-f:1882179630074373992');
  assert.equal(api.gmailUrl('not-an-id'), null);
  assert.equal(api.gmailUrl(undefined), null);
  assert.match(api.gmailSearchUrl('"Fernhill Tools"'), /#search\/%22Fernhill%20Tools%22$/);
});
console.log(passed + '/5 UAT correction checks passed');
