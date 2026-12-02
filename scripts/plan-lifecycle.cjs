'use strict';

// Plans changes from structured evidence. No connectors, network, or database writes.
const DAY = 86400000;
const MYT = 8 * 3600000;
const DEFAULTS = { followup: 25, inactivity: 60, reapply: 60, relevance: 90, openingWatch: 14, freshness: 7 };
const INITIAL = new Set(['submitted', 'viewed']);
const PROGRESSED = new Set(['screening', 'responded', 'assessment_invited', 'assessment_submitted',
  'assessment_completed', 'interview_invited', 'interview_completed', 'awaiting_outcome', 'offer_received']);
const ENDED = new Set(['rejected', 'unsuccessful', 'withdrawn', 'closed_no_outcome', 'offer_accepted', 'offer_declined']);
const LEAD = new Set(['not_submitted', 'draft', 'attempt_failed']);
const OPEN = new Set(['verified_open', 'open', 'reopened']);
const CLOSED = new Set(['closed', 'filled', 'historical']);
const ACTIONABLE = new Set(['open', 'deferred']);
const MEANINGFUL = new Set(['assessment_invite', 'assessment_completed', 'interview_invite',
  'interview_completed', 'offer', 'deadline_change', 'screening', 'recruiter_reply']);
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function moment(value) {
  if (typeof value !== 'string') return NaN;
  if (DAY_PATTERN.test(value)) {
    const time = Date.parse(value);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time - MYT : NaN;
  }
  return /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? Date.parse(value) : NaN;
}
function day(value) {
  const time = moment(value);
  return Number.isFinite(time) ? new Date(time + MYT).toISOString().slice(0, 10) : null;
}
function add(date, days) { return new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10); }
function employer(record) { return String(record.employer_key || record.employer || '').trim().toLowerCase(); }
function text(value) { return typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/g, ' ') : ''; }
function urlKey(value) {
  try { const url = new URL(value); url.hash = ''; return url.href.replace(/\/$/, ''); } catch { return ''; }
}
function sameOpportunity(a, b) {
  if (text(a.req_id) && text(b.req_id)) return text(a.req_id) === text(b.req_id);
  if (urlKey(a.url) && urlKey(a.url) === urlKey(b.url)) return true;
  if (!text(a.role) || text(a.role) !== text(b.role)) return false;
  return !a.intake || !b.intake || text(a.intake) === text(b.intake);
}
function applied(record) {
  return Boolean(day(record.applied_date) || !LEAD.has(record.lifecycle) && record.lifecycle !== 'unconfirmed');
}

function activityDate(record, events, today) {
  const sources = [record.last_meaningful_activity_at, record.lifecycle_review?.last_meaningful_activity_on];
  if (PROGRESSED.has(record.user?.stage_set_by_user)) sources.push(record.user.stage_date);
  for (const event of events) {
    const kind = event.activity_kind;
    if (kind === 'employer_progress' || kind === 'owner_milestone' || (!kind && MEANINGFUL.has(event.type))) {
      sources.push(event.source_date);
    }
  }
  return sources.map(day).filter(value => value && value <= today).sort().at(-1) || null;
}

function vacancyTiming(record, today, now, policy) {
  const evidence = record.vacancy_evidence || {};
  const closing = day(evidence.closing_at);
  const verified = day(evidence.verified_at);
  const opening = day(evidence.opening_at);
  const estimateEnd = day(evidence.opening_end);
  const fresh = !!(evidence.source && verified && verified <= today && add(verified, policy.freshness) >= today);
  const estimated = evidence.opening_kind === 'estimated' && !!(evidence.source && verified && verified <= today);
  const confirmed = evidence.opening_kind === 'explicit' && !!(evidence.source && opening && verified && verified <= today);
  let status = 'unknown';
  if (CLOSED.has(record.availability)) status = record.availability === 'filled' ? 'filled' : 'closed';
  else if (OPEN.has(record.availability) && fresh) status = record.availability === 'reopened' ? 'reopened' : 'open';
  else if (confirmed && opening >= today) status = 'upcoming';
  else if (estimated && (!estimateEnd || estimateEnd >= today)) status = 'anticipated';
  else if (record.availability === 'watchlist') status = 'anticipated';
  const closingKind = closing && evidence.source && verified && verified <= today &&
    ['explicit', 'estimated'].includes(evidence.closing_kind) ? evidence.closing_kind : null;
  const closeTime = closingKind === 'explicit' && evidence.source
    ? moment(evidence.closing_at) + (DAY_PATTERN.test(evidence.closing_at) ? DAY - 1 : 0) : NaN;
  // Elapsed deadline triggers verification. It does not prove a vacancy is closed.
  if (OPEN.has(record.availability) && status !== 'unknown' && closeTime < now) status = 'unknown';
  const open = status === 'open' || status === 'reopened';
  const closingSoon = open && Number.isFinite(closeTime) && closing <= add(today, 7);
  return {
    status, closing_soon: closingSoon, imminent: closingSoon && closeTime - now <= 48 * 3600000,
    closing_at: closingKind ? evidence.closing_at : null, closing_kind: closingKind,
    opening_from: confirmed || estimated ? evidence.opening_at || null : null,
    opening_to: estimated ? evidence.opening_end || null : null,
    estimated_period: estimated ? evidence.opening_period || null : null,
    opening_kind: confirmed ? 'explicit' : estimated ? 'estimated' : null, source: evidence.source || null,
    verified_on: verified, watch_due: !!(opening && opening <= add(today, policy.openingWatch) &&
      (status === 'anticipated' || status === 'upcoming')),
  };
}

function vacancyDecision(record, timing, peers, profileVersion, today) {
  if (!['open', 'reopened'].includes(timing.status) || !LEAD.has(record.lifecycle)) return 'monitor';
  if (applied(record) || peers.some(peer => peer.id !== record.id &&
    (applied(peer) || peer.lifecycle === 'unconfirmed') && sameOpportunity(record, peer))) {
    return 'duplicate_check';
  }
  if (!['high', 'medium'].includes(record.suitability) ||
      ['does not meet', 'does_not_meet', 'ineligible', 'not yet', 'not_yet'].includes(record.eligibility)) return 'monitor';
  if (profileVersion != null && record.assessed_profile_version !== profileVersion) return 'refresh_fit';
  const history = peers.some(peer => peer.id !== record.id && applied(peer));
  if (history || timing.status === 'reopened') {
    const restriction = record.reapplication_policy;
    if (restriction?.source && restriction.status === 'restricted') {
      const expiry = day(restriction.until);
      return expiry && today > expiry ? 'verify_policy' : 'restricted';
    }
    if (!restriction?.source || restriction.status !== 'permitted') return 'verify_policy';
    if (!text(record.req_id) && !text(record.intake)) return 'duplicate_check';
    if (!['meets', 'eligible'].includes(record.eligibility)) return 'verify_eligibility';
  }
  if (!['meets', 'conditional', 'eligible'].includes(record.eligibility)) return 'verify_eligibility';
  return 'apply';
}

function planLifecycle(input) {
  const now = moment(input.now);
  if (!Number.isFinite(now)) throw new Error('Use a valid MYT date or an ISO timestamp with a timezone.');
  const today = day(input.now);
  const policy = { ...DEFAULTS, ...input.policy };
  if (Object.values(policy).some(value => !Number.isInteger(value) || value < 1)) throw new Error('Review intervals must be positive days.');
  const existing = new Map((input.reminders || []).map(reminder => [reminder.id, reminder]));
  const completedResearch = new Map((input.research_results || []).map(result => [result.reminder_id, result]));
  const events = Map.groupBy(input.events || [], event => event.record_id);
  const related = Map.groupBy([...(input.records || []), ...(input.related_records || [])], employer);
  const recordReminders = Map.groupBy([...existing.values()], reminder => reminder.record_id);
  const monitoring = input.coverage || {};
  const output = { records: [], create_reminders: [], update_reminders: [], research: [] };
  const researchBatches = new Map();
  const generated = Map.groupBy([...existing.values()].filter(reminder => reminder.lifecycle_managed === true), reminder => reminder.record_id);

  for (const record of input.records || []) {
    if (typeof record.id !== 'string' || !record.id) throw new Error('Every input record needs its stable database id.');
    const recordEvents = events.get(record.id) || [];
    const key = employer(record);
    const coverage = Object.hasOwn(monitoring, key) ? monitoring[key] : {};
    const pause = coverage.priority === 'paused' || coverage.owner_excluded === true;
    const ownerQueue = record.user?.queue;
    const held = ownerQueue === 'skip' || (ownerQueue === 'hold' && (!day(record.user?.hold_until) || day(record.user.hold_until) > today));
    const actions = [];
    const activity = activityDate(record, recordEvents, today);
    const submitted = day(record.applied_date);
    const expected = day(record.recruitment_timeline?.expected_response_at);
    const noContact = record.recruitment_timeline?.contact === 'do_not_contact';
    const urgent = record.queue === 'urgent' || (record.deadline && !LEAD.has(record.lifecycle)) ||
      (recordReminders.get(record.id) || []).some(reminder =>
        ACTIONABLE.has(reminder.status) && ['response_deadline', 'action'].includes(reminder.type) &&
        (reminder.type === 'response_deadline' || reminder.urgent === true));
    let status = 'current';
    const timing = vacancyTiming(record, today, now, policy);
    const decision = held || pause ? 'monitor' : vacancyDecision(record, timing, related.get(key) || [], input.profile_version, today);
    const restriction = record.reapplication_policy;
    const restrictionEnds = day(restriction?.until);
    const candidate = { ...timing, recommendation: decision,
      restriction_source: restriction?.source || null, restriction_until: restrictionEnds };
    const previousReview = record.lifecycle_review?.last_research || null;
    let lastResearch = previousReview;
    const nextDates = [];
    const researchDates = [];
    if (decision === 'restricted' && restrictionEnds) researchDates.push(add(restrictionEnds, 1));

    function schedule(kind, basis, due, type, title, action, research = false) {
      if (!due || !basis) return;
      let id = `rem-lifecycle-${record.id}-${kind}-${basis}`;
      if (!existing.has(id) && (type === 'application_deadline' || type === 'followup')) {
        const legacy = (recordReminders.get(record.id) || []).filter(reminder =>
          !reminder.lifecycle_managed && reminder.type === type &&
          (type === 'application_deadline' || reminder.due === due));
        // Leave an existing ambiguous set of reminders to owner review.
        if (legacy.length > 1 || (type === 'followup' && legacy.length)) return;
        if (legacy.length === 1) id = legacy[0].id;
      }
      actions.push({ id, record_id: record.id,
        lifecycle_managed: true, purpose: kind, type, title, action, due, research,
        urgent: type === 'application_deadline', deadline_kind: type === 'application_deadline' ? 'explicit' : null });
    }

    if (submitted && submitted <= today && INITIAL.has(record.lifecycle) && !activity) {
      const reviewDate = add(submitted, policy.inactivity);
      status = today >= reviewDate ? 'inactive' : 'waiting';
      if (!noContact && !urgent) {
        const followup = [add(submitted, policy.followup), expected && add(expected, 1)].filter(Boolean).sort().at(-1);
        schedule('initial-followup', submitted, followup, 'followup', 'Application follow-up',
          'Check the employer timeline and contact instructions before considering a follow-up.');
      }
      schedule('inactivity-review', submitted, reviewDate, 'cycle_verify', 'Inactive application review',
        'Verify the original vacancy and look for suitable new roles. Keep the application outcome unchanged.', true);
    } else if (PROGRESSED.has(record.lifecycle) || (INITIAL.has(record.lifecycle) && activity)) {
      status = 'progressed';
      if (expected && !noContact && !urgent) {
        schedule('timeline-followup', record.lifecycle + '-' + (activity || submitted || 'stage'), add(expected, 1),
          'followup', 'Expected response overdue', 'Review the employer commitment before considering contact.');
      }
    }

    if (['rejected', 'unsuccessful'].includes(record.lifecycle)) {
      const rejection = [record.rejected_on, ...recordEvents.filter(event => event.type === 'rejection')
        .map(event => event.source_date)].map(day).filter(value => value && value <= today).sort().at(-1);
      if (record.suitability !== 'low' && coverage.relevant !== false) {
        schedule('reapply-check', rejection, rejection && add(rejection, policy.reapply), 'reapply_watch',
          'Check for a new suitable vacancy', 'Verify distinct requisitions, eligibility and reapplication policy.', true);
        const found = previousReview?.suitable_found || record.reapplication_opportunity_found === true;
        if (!found) schedule('employer-relevance', rejection, rejection && add(rejection, policy.relevance), 'reapply_watch',
          'Reassess employer monitoring', 'Reassess employer relevance and planned intakes against the confirmed profile.', true);
      }
    }

    if (timing.opening_from && ['anticipated', 'upcoming'].includes(timing.status) &&
        ['high', 'medium'].includes(record.suitability) && LEAD.has(record.lifecycle)) {
      const opening = day(timing.opening_from);
      schedule('opening-check', opening, add(opening, -policy.openingWatch), 'cycle_verify', 'Check upcoming programme',
        'Verify the expected opening using a public source. Keep estimates labelled.', true);
    }
    if (decision === 'apply' && timing.closing_kind === 'explicit') {
      const closingDay = day(timing.closing_at);
      if (timing.imminent) {
        schedule('vacancy-closing', 'deadline', timing.closing_at, 'application_deadline',
          'Verified vacancy closing soon', 'Review the public listing and decide whether to apply.');
      }
      nextDates.push(timing.imminent ? closingDay : timing.closing_soon ? add(closingDay, -2) : add(closingDay, -7));
    }
    if (previousReview?.next_on && previousReview.next_reason && !ENDED.has(record.lifecycle)) {
      schedule('reassessment', previousReview.next_on, previousReview.next_on, 'cycle_verify', 'Reassess application',
        previousReview.next_reason, true);
    }

    const activeIds = new Set(actions.map(action => action.id));
    const hasDeadline = action => action.urgent && !held && !pause;
    for (const action of actions) {
      const before = existing.get(action.id);
      if (before && !ACTIONABLE.has(before.status)) continue;
      if (held || pause || (urgent && !hasDeadline(action))) continue;
      const manualDefer = before?.status === 'deferred' && before.defer_until;
      const dueDate = day(action.due);
      const readyDate = manualDefer ? [dueDate, day(manualDefer)].filter(Boolean).sort().at(-1) : dueDate;
      const dates = action.research ? researchDates : nextDates;
      if (readyDate && readyDate > today && (!action.urgent || manualDefer)) {
        dates.push(readyDate);
        continue;
      }
      const { research, ...reminder } = action;
      const result = completedResearch.get(action.id);
      if (research && before && result?.status === 'complete' && result.source && day(result.checked_at) &&
          day(result.checked_at) >= dueDate && day(result.checked_at) <= today && result.same_employer_checked === true &&
          (action.purpose !== 'inactivity-review' || ['open', 'closed', 'filled', 'unknown'].includes(result.vacancy_status))) {
        output.update_reminders.push({ id: action.id, status: 'done', reason: 'Research evidence recorded' });
        const reviewed = day(result.checked_at);
        const next = day(result.next_review_on);
        lastResearch = { reminder_id: action.id, checked_on: reviewed, source: result.source,
          vacancy_status: result.vacancy_status || null, suitable_found: result.suitable_found === true,
          next_on: next && next > reviewed && result.next_reason ? next : null,
          next_reason: next && next > reviewed && result.next_reason ? result.next_reason : null };
        if (lastResearch.next_on) researchDates.push(lastResearch.next_on);
        continue;
      }
      if (!before) output.create_reminders.push({ ...reminder, status: 'open' });
      else if (before.due !== reminder.due) output.update_reminders.push({ id: action.id, due: reminder.due });
      if (research && key && input.mode === 'research') {
        if (!researchBatches.has(key)) researchBatches.set(key, { employer_key: key, items: [] });
        researchBatches.get(key).items.push({ reminder_id: action.id, record_id: record.id, purpose: action.purpose, action: action.action });
      }
      // A routine review has no effect on factual state and remains due until closed.
      if (research) researchDates.push(readyDate);
    }
    for (const before of generated.get(record.id) || []) {
      // Never close an owner-dismissed/completed/deferred action or any pre-existing non-managed reminder.
      if (before.status === 'open' && !activeIds.has(before.id)) {
        output.update_reminders.push({ id: before.id, status: 'done', reason: 'Lifecycle action no longer applies' });
      }
    }
    const review = {
      status, last_meaningful_activity_on: activity, next_check_on: nextDates.filter(Boolean).sort()[0] || null,
      next_research_on: researchDates.filter(Boolean).sort()[0] || null,
      action_blocked: held || pause || urgent, last_research: lastResearch,
      monitoring_priority: pause ? 'paused' : timing.watch_due || timing.imminent ||
        researchDates.some(date => date && date <= today) || actions.some(action => {
          const prior = existing.get(action.id);
          return day(action.due) <= today && (!prior || ACTIONABLE.has(prior.status)) &&
            !(prior?.status === 'deferred' && day(prior.defer_until) > today);
        }) ? 'high' : record.suitability === 'low' ? 'low' : 'normal',
    };
    // Use only derived fields. The caller must still respect revision pins and user.locked.
    const patch = { id: record.id };
    if (!record.user?.locked?.includes('lifecycle_review') && JSON.stringify(review) !== JSON.stringify(record.lifecycle_review)) patch.lifecycle_review = review;
    if (!record.user?.locked?.includes('vacancy_timing') && JSON.stringify(candidate) !== JSON.stringify(record.vacancy_timing)) patch.vacancy_timing = candidate;
    if (Object.keys(patch).length > 1) output.records.push(patch);
  }
  output.research = [...researchBatches.values()];
  return output;
}

if (require.main === module) {
  try {
    const fs = require('node:fs');
    const input = JSON.parse(fs.readFileSync(process.argv[2] || 0, 'utf8').replace(/^\uFEFF/, ''));
    process.stdout.write(JSON.stringify(planLifecycle(input), null, 2) + '\n');
  } catch {
    process.stderr.write('Lifecycle planning failed. Check the private input, timestamps and policy fields.\n');
    process.exitCode = 1;
  }
}

module.exports = { planLifecycle };
