'use strict';

const assert = require('node:assert/strict');
const { planLifecycle } = require('../scripts/plan-lifecycle.cjs');

const employer = 'Fictional Lantern Works';
const january = '2027-01-01';
const at = '2027-03-02T10:00:00+08:00';
const source = 'https://careers.example.test/jobs';
const application = {
  id: 'fictional-original', employer, req_id: 'FL-01', role: 'Process Intern',
  lifecycle: 'submitted', applied_date: january, availability: 'unknown',
  user: { notes: 'Owner evidence', locked: ['applied_date'] },
};
function lead(values = {}) {
  return {
    id: 'fictional-new', employer, req_id: 'FL-02', role: 'Process Intern', lifecycle: 'not_submitted',
    availability: 'verified_open', suitability: 'high', eligibility: 'meets',
    vacancy_evidence: { source, verified_at: at },
    ...values,
  };
}
function run(now, records = [application], additions = {}) {
  return planLifecycle({ mode: 'research', now, records, ...additions });
}
function generated(plan, purpose) { return plan.create_reminders.find(reminder => reminder.purpose === purpose); }
function outputFor(plan, id = application.id) { return plan.records.find(record => record.id === id); }
const fixtureCases = [
  ['LC1', '24 MYT days leaves follow-up scheduled, not due', () => {
    const plan = run('2027-01-25T15:59:59Z');
    assert.equal(plan.create_reminders.length, 0);
    assert.equal(outputFor(plan).lifecycle_review.next_check_on, '2027-01-26');
  }],
  ['LC2', 'day 25 creates one dashboard-only follow-up', () => {
    const plan = run('2027-01-25T16:00:00Z');
    assert.equal(plan.create_reminders.length, 1);
    const reminder = generated(plan, 'initial-followup');
    assert.equal(reminder.due, '2027-01-26');
    assert.equal(reminder.type, 'followup');
    assert.equal(reminder.urgent, false);
    assert.match(reminder.action, /contact instructions/);
  }],
  ['LC3', 'retry with the same state creates no duplicate reminder', () => {
    const first = run('2027-01-26');
    const patch = outputFor(first);
    const retry = run('2027-01-26', [{ ...application, ...patch }], { reminders: first.create_reminders });
    assert.deepEqual(retry, { records: [], create_reminders: [], update_reminders: [], research: [] });
  }],
  ['LC4', 'owner done, dismissed and deferred decisions survive', () => {
    const original = generated(run('2027-01-26'), 'initial-followup');
    for (const state of ['done', 'dismissed', 'deferred']) {
      const reminder = { ...original, status: state, defer_until: '2027-02-10', updated_by: 'you' };
      const plan = run('2027-02-01', [application], { reminders: [reminder] });
      assert.equal(plan.create_reminders.length, 0);
      assert.equal(plan.update_reminders.length, 0);
      if (state === 'deferred') assert.equal(outputFor(plan).lifecycle_review.next_check_on, reminder.defer_until);
    }
  }],
  ['LC5', 'day 60 marks inactive and batches a vacancy and employer review', () => {
    const original = structuredClone(application);
    const plan = run(at);
    assert.equal(outputFor(plan).lifecycle_review.status, 'inactive');
    assert.equal(generated(plan, 'inactivity-review').due, '2027-03-02');
    assert.equal(plan.research[0].items[0].purpose, 'inactivity-review');
    assert.equal(run('2027-03-01').research.length, 0);
    assert.deepEqual(application, original);
    assert.equal(Object.hasOwn(outputFor(plan), 'user'), false);
  }],
  ['LC6', 'a closed original vacancy leaves the application submitted', () => {
    const closed = { ...application, availability: 'closed' };
    const plan = run(at, [closed]);
    const before = generated(plan, 'inactivity-review');
    const result = run(at, [closed], { reminders: [before], research_results: [{
      reminder_id: before.id, status: 'complete', checked_at: at, source,
      vacancy_status: 'closed', same_employer_checked: true,
    }] });
    assert.equal(outputFor(result).vacancy_timing.status, 'closed');
    assert.equal(outputFor(result).lifecycle_review.last_research.vacancy_status, 'closed');
    assert.equal(Object.hasOwn(outputFor(result), 'lifecycle'), false);
    assert.equal(result.update_reminders[0].status, 'done');
    assert.equal(closed.lifecycle, 'submitted');
  }],
  ['LC7', 'meaningful progress stops initial nudges, automated acknowledgements do not', () => {
    const automated = { record_id: application.id, type: 'receipt', source_date: '2027-01-24', activity_kind: 'automated_acknowledgement' };
    assert.ok(generated(run('2027-01-26', [application], { events: [automated] }), 'initial-followup'));
    const human = { record_id: application.id, type: 'recruiter_reply', source_date: '2027-01-25' };
    const plan = run('2027-01-26', [application], { events: [automated, human] });
    assert.equal(plan.create_reminders.length, 0);
    assert.equal(outputFor(plan).lifecycle_review.last_meaningful_activity_on, '2027-01-25');
  }],
  ['LC8', 'confirmed rejection opens a 60-day recheck and a 90-day relevance review', () => {
    const rejected = { ...application, lifecycle: 'rejected', rejected_on: january };
    const earlier = run('2027-03-01', [rejected]);
    assert.equal(earlier.research.length, 0);
    const first = run(at, [rejected]);
    const recheck = generated(first, 'reapply-check');
    assert.equal(recheck.type, 'reapply_watch');
    assert.equal(generated(first, 'employer-relevance'), undefined);
    const later = run('2027-04-01', [rejected], { reminders: [{ ...recheck, status: 'done' }] });
    assert.equal(generated(later, 'employer-relevance').due, '2027-04-01');
    assert.equal(later.research[0].items[0].purpose, 'employer-relevance');
  }],
  ['LC9', 'verified reapplication restriction blocks a new requisition', () => {
    const history = [{ ...application, lifecycle: 'rejected' }];
    const vacancy = lead({ reapplication_policy: { status: 'restricted', source, until: '2027-03-04' } });
    assert.equal(outputFor(run(at, [vacancy], { related_records: history }), vacancy.id).vacancy_timing.recommendation, 'restricted');
    assert.equal(outputFor(run(at, [vacancy], { related_records: history }), vacancy.id).lifecycle_review.next_research_on, '2027-03-05');
    assert.equal(outputFor(run('2027-03-05', [vacancy], { related_records: history }), vacancy.id).vacancy_timing.recommendation, 'verify_policy');
    assert.equal(outputFor(run(at, [lead()], { related_records: history }), vacancy.id).vacancy_timing.recommendation, 'verify_policy');
  }],
  ['LC10', 'early distinct requisition can qualify when current fit and policy permit it', () => {
    const old = { ...application, lifecycle: 'rejected', rejected_on: '2027-02-22' };
    const vacancy = lead({ reapplication_policy: { status: 'permitted', source } });
    const plan = run(at, [vacancy, old]);
    assert.equal(outputFor(plan, vacancy.id).vacancy_timing.recommendation, 'apply');
    assert.equal(generated(plan, 'reapply-check'), undefined);
    assert.equal(outputFor(run(at, [{ ...vacancy, eligibility: 'does not meet' }], { related_records: [old] }), vacancy.id)
      .vacancy_timing.recommendation, 'monitor');
  }],
  ['LC11', 'estimated programme opening stays anticipated with evidence and a watch action', () => {
    const vacancy = lead({ availability: 'watchlist', vacancy_evidence: {
      source, verified_at: at, opening_at: '2027-03-16', opening_end: '2027-03-31',
      opening_period: 'Mid to late March', opening_kind: 'estimated',
    } });
    const plan = run(at, [vacancy]);
    const timing = outputFor(plan, vacancy.id).vacancy_timing;
    assert.equal(timing.status, 'anticipated');
    assert.equal(timing.opening_kind, 'estimated');
    assert.equal(timing.verified_on, '2027-03-02');
    assert.equal(timing.estimated_period, 'Mid to late March');
    assert.equal(generated(plan, 'opening-check').type, 'cycle_verify');
  }],
  ['LC12', 'seven calendar days closes soon without creating a calendar action', () => {
    const vacancy = lead({ vacancy_evidence: { source, verified_at: at, closing_at: '2027-03-09', closing_kind: 'explicit' } });
    const plan = run(at, [vacancy]);
    assert.equal(outputFor(plan, vacancy.id).vacancy_timing.closing_soon, true);
    assert.equal(outputFor(plan, vacancy.id).vacancy_timing.imminent, false);
    assert.equal(plan.create_reminders.length, 0);
  }],
  ['LC13', '48 hours is inclusive and a changed closing deadline updates the same reminder', () => {
    const make = closing_at => lead({ vacancy_evidence: { source, verified_at: at, closing_at, closing_kind: 'explicit' } });
    const first = run(at, [make('2027-03-04T10:00:00+08:00')]);
    const warning = generated(first, 'vacancy-closing');
    assert.equal(warning.type, 'application_deadline');
    assert.equal(warning.deadline_kind, 'explicit');
    assert.equal(generated(run(at, [make('2027-03-04T10:00:01+08:00')]), 'vacancy-closing'), undefined);
    const retry = run(at, [make('2027-03-03T10:00:00+08:00')], { reminders: [warning] });
    assert.deepEqual(retry.update_reminders, [{ id: warning.id, due: '2027-03-03T10:00:00+08:00' }]);
  }],
  ['LC14', 'unknown and estimated closing dates do not generate urgency', () => {
    for (const evidence of [{ source, verified_at: at }, { source, verified_at: at, closing_at: '2027-03-03', closing_kind: 'estimated' }]) {
      const plan = run(at, [lead({ vacancy_evidence: evidence })]);
      const timing = outputFor(plan, 'fictional-new').vacancy_timing;
      assert.equal(timing.imminent, false);
      assert.equal(timing.closing_at, evidence.closing_at || null);
      assert.equal(plan.create_reminders.length, 0);
    }
  }],
  ['LC15', 'same requisition after reopening blocks duplicate and terminal vacancy closes its own alert', () => {
    const vacancy = lead({ req_id: application.req_id, availability: 'reopened' });
    const blocked = run(at, [vacancy], { related_records: [application] });
    assert.equal(outputFor(blocked, vacancy.id).vacancy_timing.recommendation, 'duplicate_check');
    const closing = lead({ vacancy_evidence: { source, verified_at: at, closing_at: '2027-03-03T10:00:00+08:00', closing_kind: 'explicit' } });
    const warning = generated(run(at, [closing]), 'vacancy-closing');
    const filled = run(at, [{ ...closing, availability: 'filled' }], { reminders: [warning] });
    assert.equal(filled.update_reminders[0].status, 'done');
    assert.equal(outputFor(filled, vacancy.id).vacancy_timing.status, 'filled');
    assert.equal(application.lifecycle, 'submitted');
  }],
  ['LC16', 'changed profile requests fresh fit, keeps application history, and respects pause', () => {
    const vacancy = lead({ assessed_profile_version: 1 });
    assert.equal(outputFor(run(at, [vacancy], { profile_version: 2 }), vacancy.id).vacancy_timing.recommendation, 'refresh_fit');
    assert.equal(outputFor(run(at, [{ ...vacancy, assessed_profile_version: 2 }], { profile_version: 2 }), vacancy.id)
      .vacancy_timing.recommendation, 'apply');
    const paused = run(at, [application], { coverage: { [employer.toLowerCase()]: { priority: 'paused' } } });
    assert.equal(outputFor(paused).lifecycle_review.monitoring_priority, 'paused');
    assert.equal(paused.research.length, 0);
    assert.equal(application.user.notes, 'Owner evidence');
    const locked = run(at, [{ ...application, user: { locked: ['lifecycle_review', 'vacancy_timing'] } }]);
    assert.deepEqual(locked.records, []);
  }],
  ['LC17', 'assessment urgency supersedes routine review and leaves concurrent actions intact', () => {
    const routine = run(at).create_reminders;
    const immediate = { ...application, lifecycle: 'assessment_invited', queue: 'urgent', deadline: '2027-03-03' };
    const reminders = [...routine, { id: 'assessment-response', record_id: application.id, type: 'response_deadline', status: 'open' },
      { id: 'active-form', record_id: application.id, type: 'action', urgent: true, status: 'open' }];
    const plan = run(at, [immediate], { reminders });
    assert.equal(outputFor(plan).lifecycle_review.action_blocked, true);
    assert.equal(plan.research.length, 0);
    assert.equal(plan.update_reminders.length, routine.length);
    assert.ok(plan.update_reminders.every(reminder => reminder.id.startsWith('rem-lifecycle-')));
  }],
  ['LC18', 'interrupted research leaves due work and light mode performs no public research', () => {
    const review = generated(run(at), 'inactivity-review');
    const interrupted = run(at, [application], { reminders: [review], research_results: [{
      reminder_id: review.id, status: 'partial', checked_at: at, source, same_employer_checked: false,
    }] });
    assert.equal(interrupted.update_reminders.length, 0);
    assert.equal(interrupted.research[0].items[0].reminder_id, review.id);
    assert.equal(run(at, [application], { mode: 'daily', reminders: [review] }).research.length, 0);
  }],
  ['LC19', 'advanced stages respect promised response dates and no-contact instructions', () => {
    const screening = { ...application, lifecycle: 'screening', recruitment_timeline: { expected_response_at: '2027-03-05' } };
    assert.equal(run(at, [screening]).create_reminders.length, 0);
    assert.equal(generated(run('2027-03-06', [screening]), 'timeline-followup').due, '2027-03-06');
    const noContact = { ...application, recruitment_timeline: { contact: 'do_not_contact' } };
    assert.equal(generated(run(at, [noContact]), 'initial-followup'), undefined);
    assert.ok(generated(run(at, [noContact]), 'inactivity-review'));
  }],
  ['LC20', 'future openings and closing thresholds schedule their next processing date', () => {
    const upcoming = lead({ availability: 'future_confirmed', vacancy_evidence: {
      source, verified_at: at, opening_at: '2027-04-02', opening_kind: 'explicit',
    } });
    const future = run(at, [upcoming]);
    assert.equal(outputFor(future, upcoming.id).lifecycle_review.next_research_on, '2027-03-19');
    assert.equal(future.research.length, 0);
    const closing = lead({ vacancy_evidence: { source, verified_at: at, closing_at: '2027-03-10', closing_kind: 'explicit' } });
    assert.equal(outputFor(run(at, [closing]), closing.id).lifecycle_review.next_check_on, '2027-03-03');
  }],
  ['LC21', 'completed review can schedule one justified future reassessment', () => {
    const pending = generated(run(at), 'inactivity-review');
    const after = run(at, [application], { reminders: [pending], research_results: [{
      reminder_id: pending.id, status: 'complete', checked_at: at, source, same_employer_checked: true,
      vacancy_status: 'unknown', next_review_on: '2027-03-22', next_reason: 'Employer indicated a later intake check.',
    }] });
    const record = { ...application, ...outputFor(after) };
    assert.equal(record.lifecycle_review.next_research_on, '2027-03-22');
    const reminder = { ...pending, status: 'done' };
    assert.equal(run('2027-03-21', [record], { reminders: [reminder] }).research.length, 0);
    assert.ok(generated(run('2027-03-22', [record], { reminders: [reminder] }), 'reassessment'));
  }],
  ['LC22', 'a legacy closing reminder is reused and same-day legacy follow-up does not duplicate', () => {
    const vacancy = lead({ vacancy_evidence: { source, verified_at: at, closing_at: '2027-03-03T10:00:00+08:00', closing_kind: 'explicit' } });
    const prior = { id: 'legacy-closing', record_id: vacancy.id, type: 'application_deadline', status: 'open', due: '2027-03-04' };
    const plan = run(at, [vacancy], { reminders: [prior] });
    assert.equal(plan.create_reminders.length, 0);
    assert.deepEqual(plan.update_reminders, [{ id: prior.id, due: vacancy.vacancy_evidence.closing_at }]);
    const followup = { id: 'legacy-followup', record_id: application.id, type: 'followup', due: '2027-01-26', status: 'done' };
    assert.equal(run('2027-01-26', [application], { reminders: [followup] }).create_reminders.length, 0);
  }],
];

let passed = 0;
for (const [id, description, verify] of fixtureCases) {
  try { verify(); console.log(`PASS ${id} — ${description}`); passed++; }
  catch (error) { console.error(`FAIL ${id} — ${error.message}`); }
}
console.log(`${passed}/${fixtureCases.length} lifecycle checks passed`);
process.exitCode = passed === fixtureCases.length ? 0 : 1;
