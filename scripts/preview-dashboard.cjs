'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { planLifecycle } = require('./plan-lifecycle.cjs');
const cases = require('../tests/fixtures/lifecycle-vacancies.json');

const modes = new Set(['ready', 'empty', 'error', 'slow', 'cached', 'readonly', 'interrupt', 'conflict']);
const filename = path.join(__dirname, '..', 'src', 'dashboard.html');

function fictionalStore() {
  const now = new Date();
  const date = offset => new Date(now.getTime() + offset * 86400000).toISOString();
  const day = offset => new Date(Date.parse(date(offset)) + 8 * 3600e3).toISOString().slice(0, 10);
  const vacancies = cases.map((entry, index) => {
    const url = `https://careers.example.test/vacancies/${entry.id.toLowerCase()}`;
    const estimated = entry.state === 'estimated';
    return {
      id: `vacancy-${entry.id.toLowerCase()}`, employer: entry.employer, role: entry.role, family: entry.family,
      req_id: entry.state === 'duplicate' ? 'SAME-101' : `DEMO-${entry.id}`,
      kind: estimated ? 'graduate' : 'internship', lifecycle: 'not_submitted', user: {},
      availability: estimated ? 'watchlist' : entry.state === 'duplicate' ? 'reopened' : 'verified_open',
      queue: estimated ? 'watch' : entry.assessment.suitability === 'high' ? 'week' : 'backup',
      ...entry.assessment, assessed_profile_version: 1, competency_note: null, url,
      competitiveness: 'Unassessed in this preview', evidence: entry.duties,
      vacancy_evidence: { source: url, verified_at: date(0),
        ...(estimated ? { opening_at: day(12), opening_end: day(24), opening_kind: 'estimated' } : {}),
        ...(entry.state === 'closing' ? { closing_at: date(1), closing_kind: 'explicit' } :
          index < 3 ? { closing_at: day(5 + index), closing_kind: 'explicit' } : {}) },
      ...(entry.state === 'reapplication' ? { reapplication_policy: { status: 'permitted', source: url } } : {}),
    };
  });
  const employers = ['Grove & Vale', 'Harbor Circuit', 'Ashfield Bearings', 'Copperline Analytics',
    'Quillpoint Assurance', 'West Orchard Studio', 'Iris Foundry', 'Riverplate Services', 'Juniper Operations',
    'Cobalt Archive', 'Maproom Digital', 'North Signal Logistics', 'Amberglass Health', 'Grey Fern Retail',
    'Willow Gauge', 'Fairway Commerce', 'Millpond Partners', 'Elm Passage Foods', 'Stonebay Infrastructure',
    'Keystone Mews', 'Blue Tram Mobility', 'Moonfern Energy', 'Cedar Quay', 'Northline Workshop'];
  const stages = ['assessment_invited', 'interview_invited', 'submitted', 'submitted', 'screening', 'viewed',
    'assessment_submitted', 'interview_completed', 'awaiting_outcome', 'offer_received', 'closed_no_outcome',
    'rejected', 'withdrawn', 'submitted', 'viewed', 'screening', 'submitted', 'submitted',
    'interview_completed', 'submitted', 'screening', 'submitted', 'submitted', 'rejected'];
  const roles = ['Systems Analyst Intern', 'ERP Functional Consulting Intern', 'Business Process Intern',
    'Product Analyst Intern', 'Business Analyst Intern', 'Commercial Analytics Intern'];
  const nextActions = ['Complete the systems case assessment', 'Confirm the interview slot', 'Check the employer timeline',
    'Review the original vacancy and new openings', 'Wait for the screening decision'];
  const applications = employers.map((employer, i) => {
    const lifecycle = stages[i];
    const archived = ['closed_no_outcome', 'rejected', 'withdrawn'].includes(lifecycle);
    const urgent = [0, 1, 9].includes(i);
    const applied = day(i === 2 ? -31 : i === 3 ? -72 : i === 23 ? -68 : -6 - i);
    const role = i === 22 ? 'Business Analyst Intern' : roles[i % roles.length];
    return {
      id: `application-${i + 1}`, employer, role, req_id: i === 22 ? 'SAME-101' : `AP-${100 + i}`,
      family: i % 3 ? 'Business analysis' : 'Enterprise systems', lifecycle, kind: 'internship',
      queue: archived ? 'skip' : urgent ? 'urgent' : i === 13 ? 'hold' : 'active',
      availability: i === 3 || archived ? 'closed' : i % 3 ? 'verified_open' : 'unknown',
      applied_date: applied, updated_at: date(-i / 3),
      next_action: lifecycle === 'offer_received' ? 'Review the written offer' :
        nextActions[i] || (archived ? 'Historical outcome preserved' : 'Await the employer update'),
      ...(urgent ? { deadline: date(i === 0 ? 0.55 : i === 1 ? 1.2 : 2.25), deadline_kind: i === 1 ? 'estimated' : 'explicit' } : {}),
      ...(lifecycle === 'rejected' ? { rejected_on: day(i === 23 ? -62 : -10) } : {}),
      ...(lifecycle === 'screening' ? { recruitment_timeline: { expected_response_at: day(6) } } : {}),
      evidence: archived ? 'Fictional portal status reviewed by the owner.' : 'Fictional recruitment evidence retained for this application.',
      user: i === 13 ? { queue: 'hold', hold_until: day(5), hold_reason: 'Wait for the confirmed intake dates' } : {},
      history: [{ at: applied, by: 'owner', lifecycle: 'submitted', note: 'Application submitted' },
        { at: date(-2), by: 'preview', lifecycle, note: 'Fictional status evidence' }],
    };
  });
  const actionReminders = [
    ['assessment', 0, 'Complete systems case assessment', 'Submit the online systems analysis exercise.'],
    ['interview', 1, 'Confirm functional consulting interview', 'Send your available interview slots.'],
    ['offer', 9, 'Review the written offer'],
  ].map(([id, i, title, requirement]) => ({
    id: `preview-${id}`, record_id: applications[i].id, title, type: 'response_deadline',
    action: requirement || applications[i].next_action, due: applications[i].deadline,
    deadline_kind: applications[i].deadline_kind, status: 'open',
  }));
  const records = [...applications, ...vacancies];
  const plan = planLifecycle({ now: now.toISOString(), records, reminders: actionReminders, profile_version: 1, mode: 'research' });
  const patched = records.map(record => ({ ...record, ...plan.records.find(patch => patch.id === record.id) }));
  const reminders = [...actionReminders, ...plan.create_reminders, {
    id: 'completed-review', record_id: applications[6].id, title: 'Submitted analysis exercise',
    type: 'response_deadline', due: day(-2), status: 'done', completed_at: day(-2),
  }];
  return {
    records: patched, reminders,
    events: applications.slice(0, 12).map((row, index) => ({
      id: `fictional-event-${index}`, record_id: row.id, checked_at: date(-index / 2),
      previous: 'submitted', new: row.lifecycle, type: 'status_change', source: 'Fictional fixture',
      excerpt: 'Status supported by a fictional portal or recruitment message.',
    })),
    // Production-shaped run kinds (daily, research_thu) so the Briefings panel matches them (fixed 2 Dec 2026).
    // Both real digest shapes: "Label: text" lines (daily) and headings with bullets (research). Fictional data;
    // the daily digest deliberately carries markup that must render as plain text.
    runs: [{ id: 'demo-daily', kind: 'daily', started: date(-0.3), ended: date(-0.29), summary: 'Fictional email and reminder run.', failures: [],
        counts: { emails_processed_new: 2, status_changes: 1, reminders_escalated: 1, calendar: { created: 1, updated: 0 } },
        notified: { message: 'Harbor Circuit interview', sent: false, result: 'Remote Control inactive' },
        digest: 'CareerCore daily check (fictional)\nUrgent: Harbor Circuit interview slot due tomorrow 18:00 MYT; confirm the <img src=x onerror=alert(1)> form.\n' +
          'Changes: one status update from a fictional portal email.\nSystem: ran on time.\nDashboard: https://claude.ai/artifact/FictionalPreviewOnly' },
      { id: 'demo-research', kind: 'research_thu', started: date(-1), ended: date(-0.98), summary: 'Fictional research and backup run.', failures: [],
        counts: { discovery: { alerts_seen: 6, tier_d_opened: 2, deferred: 0, items_extracted: 3, duplicates: 1, filtered: 0, recorded: 2, listed: 1, verified: 2 } },
        additional_leads: [{ employer: 'Fictional Larch', title: 'Process Intern', priority_category: 'Consider applying', why: 'Process mapping duties', url: 'https://example.test/larch' },
          { employer: 'Fictional Wren', title: 'Product Intern', priority_category: 'Monitor', why: 'Six-month duration', url: 'javascript:alert(1)' }],
        filtered_sample: [{ employer: 'Fictional Tannin', role: 'Sales Executive', reason: 'Mainly sales targets' }],
        digest: 'Research briefing (fictional)\n\nAction needed\n- Reply to the fictional offer by Friday.\n\n' +
          'Verified leads - apply first (official postings checked)\n- Fictional Orchid: closes 10 Jan. See https://example.test/orchid\n  - Separate requisition noted\n\n' +
          'Monitoring\n- Fictional Brindle: page removed (404).\n\nNo notifications were sent (fictional).' }],
    meta: [
      { id: 'profile', profile_version: 1, eligibility: { cgpa: { value: '3.62', status: 'fictional fixture' } },
        availability: { internship_start: '2027-05-24', internship_end: '2027-08-13', status: 'example dates' },
        constraints: { locations: 'Klang Valley · public transport preferred' },
        targets: { primary: ['Business analysis', 'Systems analysis', 'Functional consulting'], alternatives: ['Product analytics', 'Digital transformation'] },
        responsibilities: { liked: ['Requirements discovery', 'Process design', 'Validation with users'], disliked: ['Repetitive reporting', 'Routine administration'] } },
      { id: 'system', last_daily_check: date(-0.3), last_daily_check_ok: true, last_research_run: date(-1),
        last_research_run_ok: true, last_email_scan: date(-0.3), email_watermark: date(-0.3),
        next_research_run: day(3), backup_dir: 'fictional-research-export',
        health: [{ name: 'backup', status: 'ok', at: date(-1) }, { name: 'calendar', status: 'unavailable' }] },
      { id: 'coverage', employers: Object.fromEntries(employers.slice(0, 10).map((name, index) => [name, {
        tier: index < 3 ? 1 : 2, status: index < 5 ? 'checked' : 'not_checked',
        last_checked: index < 5 ? day(-3 - index) : null, next_check: day(index - 2),
      }])) },
    ],
  };
}

function installPreview(initial, mode) {
  const key = 'p3-fictional-preview-v2:' + mode;
  let store = initial;
  try { store = JSON.parse(sessionStorage.getItem(key)) || initial; } catch {}
  const watchers = new Map();
  const open = mode !== 'readonly' && mode !== 'cached';
  const snapshot = path => ({
    metadata: { fromCache: mode === 'cached' },
    docs: (store[path] || []).map(({ id, ...record }) => ({ id, data: () => structuredClone(record) })),
  });
  const notify = path => {
    try { sessionStorage.setItem(key, JSON.stringify(store)); } catch {}
    for (const listener of watchers.get(path) || []) queueMicrotask(() => listener(snapshot(path)));
  };
  function write(ref, patch, update) {
    if (!open) throw new Error('Preview write access denied');
    const rows = store[ref.path] || (store[ref.path] = []);
    const index = rows.findIndex(row => row.id === ref.id);
    if (update && index < 0) throw new Error('Preview document not found');
    const body = { ...(update ? rows[index] : {}), ...structuredClone(patch), id: ref.id };
    if (index >= 0) rows[index] = body;
    else rows.push(body);
    notify(ref.path);
  }
  function reference(path, id) {
    const ref = { path, id };
    return { ...ref, set: async body => write(ref, body, false), update: async body => write(ref, body, true) };
  }
  const db = {
    collection: path => ({ doc: id => reference(path, id), onSnapshot(next) {
      if (!watchers.has(path)) watchers.set(path, new Set());
      watchers.get(path).add(next);
      queueMicrotask(() => next(snapshot(path)));
      return () => watchers.get(path).delete(next);
    } }),
    doc: key => reference(...key.split('/')),
    async runTransaction(callback) {
      const pending = [];
      const result = await callback({
        get: async ref => ({ exists: (store[ref.path] || []).some(row => row.id === ref.id) }),
        set: (ref, body) => pending.push([ref, body]),
      });
      for (const [ref, body] of pending) write(ref, body, false);
      return result;
    },
  };
  window.claude = { async use(kind) {
    if (kind === 'db') {
      if (mode === 'slow') return new Promise(() => {});
      if (mode === 'error') throw new Error('Simulated bridge failure');
      return db;
    }
    if (kind === 'user') return { can: async () => open };
    if (kind === 'downloads') return { save: async file => {
      const url = URL.createObjectURL(new Blob([file.data], { type: 'text/plain' }));
      const link = document.createElement('a'); link.href = url; link.download = 'fictional-' + file.filename; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } };
    return undefined;
  } };
  document.addEventListener('DOMContentLoaded', () => {
    const outbox = document.querySelector('.outbox-actions');
    if (!open || !outbox || mode === 'error' || mode === 'slow') return;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = mode === 'interrupt' ? 'Simulate interrupted batch' : 'Simulate Claude receipt';
    outbox.querySelector('#intake-copy').after(button);
    button.addEventListener('click', () => {
      const items = JSON.parse(localStorage.getItem('recruitment-control-intake-v1') || '[]')
        .filter(draft => !draft.processed && draft.id).slice(0, mode === 'interrupt' ? 1 : 100);
      if (!items.length) {
        document.querySelector('#intake-status').textContent = 'Save a fictional draft first.';
        return;
      }
      const outcomes = items.map(draft => {
        let outcome = 'needs_review';
        if (draft.kind === 'application') {
          const id = 'preview-intake-' + draft.id;
          const same = store.records.find(record => record.id === id ||
            (draft.requisition && record.req_id === draft.requisition && record.employer.toLowerCase() === draft.employer.toLowerCase()));
          if (same) outcome = 'already_recorded';
          else {
            write({ path: 'records', id }, { employer: draft.employer, role: draft.role, req_id: draft.requisition,
              lifecycle: 'submitted', applied_date: draft.applied, kind: 'internship', queue: 'active',
              user: {}, evidence: 'Fictional owner-confirmed preview draft.' }, false);
            outcome = 'updated';
          }
        } else if (draft.kind === 'url' && store.records.some(record => record.url === draft.url)) outcome = 'already_recorded';
        return { id: draft.id, outcome };
      });
      const textarea = document.querySelector('#intake-results');
      textarea.value = JSON.stringify(outcomes, null, 2);
      textarea.closest('details').open = true;
      textarea.focus();
      document.querySelector('#intake-status').textContent = 'Simulated receipt ready. Review it and select Apply receipt.';
    });
  });
}

function page(mode) {
  const store = fictionalStore();
  if (mode === 'empty') {
    store.records = []; store.reminders = []; store.events = []; store.runs = [];
  }
  if (mode === 'conflict') {
    // Reproduce a stale waiting record both with and without independent action evidence.
    for (const id of ['application-6', 'application-10']) {
      const record = store.records.find(row => row.id === id);
      Object.assign(record, { queue: 'urgent', next_action: 'Await the employer update' });
    }
  }
  const json = JSON.stringify(store).replace(/</g, '\\u003c');
  const fixture = `<script>(${installPreview.toString()})(${json},${JSON.stringify(mode)});</script>`;
  const only = '<p class="preview-notice">Local preview · Fictional data</p>';
  const html = fs.readFileSync(filename, 'utf8').replace('<script>', fixture + '<script>')
    .replace('<div id="banner" role="status">', '<div class="mobile-preview">' + only + '</div><div id="banner" role="status">');
  return html;
}

if (require.main === module) {
  const port = Number(process.argv[2] || 4173);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Use a port between 1024 and 65535');
  http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (request.method !== 'GET' || url.pathname !== '/') {
      response.writeHead(404).end();
      return;
    }
    const explicit = url.searchParams.get('state') || 'ready';
    if (!modes.has(explicit)) { response.writeHead(400).end('Unknown preview state'); return; }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; frame-ancestors 'self'" });
    response.end(page(explicit));
  }).listen(port, '127.0.0.1', () => console.log(`CareerCore fictional preview: http://127.0.0.1:${port}/`));
}

module.exports = { fictionalStore, page, installPreview };
