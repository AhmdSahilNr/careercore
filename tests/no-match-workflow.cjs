'use strict';

// Local reference implementation. Inputs are already classified fictional evidence.
const DAY = 24 * 60 * 60 * 1000;
const MYT_OFFSET = 8 * 60 * 60 * 1000;
const UNKNOWN_ROLE = 'Unknown (from email)';
const PLACEHOLDER_NOTE = 'Placeholder: created from unmatched email; confirm role';

const rules = {
  assessment: { lifecycle: 'assessment_invited', queue: 'urgent', reminder: 'response_deadline', notify: true },
  interview: { lifecycle: 'interview_invited', queue: 'urgent', reminder: 'response_deadline', notify: true },
  offer: { lifecycle: 'offer_received', queue: 'urgent', reminder: 'response_deadline', notify: true },
  action_required: { lifecycle: 'submitted', queue: 'verify', reminder: 'action' },
  receipt: { lifecycle: 'submitted', queue: 'verify', reminder: 'action' },
  viewed: { lifecycle: 'viewed', queue: 'verify', reminder: 'action' },
  rejection: { lifecycle: 'rejected', queue: 'verify' },
  unlikely: { lifecycle: 'unlikely', queue: 'verify' },
};

const stages = {
  unconfirmed: 0, not_submitted: 0, submitted: 1, viewed: 2,
  assessment_invited: 3, interview_invited: 3, offer_received: 4, unlikely: 5, rejected: 6,
};

function mytDate(time) {
  return new Date(Date.parse(time) + MYT_OFFSET).toISOString().slice(0, 10);
}

function addDaysToDate(date, days) {
  return new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
}

function normalise(value) {
  return value?.trim().toLowerCase().replace(/\s+/g, ' ') || '';
}

function knownRole(role) {
  return role && role !== UNKNOWN_ROLE ? normalise(role) : '';
}

function safeJobUrl(value) {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  const privatePath = /(?:^|\/)(?:login|sign-?in|auth|track(?:ing)?|redirect)(?:\/|$)/i;
  if (url.protocol !== 'https:' || url.username || url.password ||
      url.search || url.hash || privatePath.test(url.pathname)) return null;
  return url.href;
}

function deadlineFrom(email) {
  if (email.deadline) {
    if (!Number.isFinite(Date.parse(email.deadline))) throw new Error('Invalid explicit deadline');
    return { value: email.deadline, kind: 'explicit' };
  }
  if (email.withinDays === undefined) return { value: null, kind: null };
  if (!Number.isInteger(email.withinDays) || email.withinDays < 0) {
    throw new Error('withinDays must be a non-negative integer');
  }
  const localTime = new Date(Date.parse(email.sentAt) + email.withinDays * DAY + MYT_OFFSET);
  return { value: localTime.toISOString().replace('Z', '+08:00'), kind: 'estimated' };
}

function exactMatch(record, email) {
  if (email.applicationId && record.application_id) return record.application_id === email.applicationId;
  return (email.reqId && record.req_id === email.reqId) ||
    (email.jobUrl && safeJobUrl(record.url) === email.jobUrl);
}

function provesDifferentApplication(record, email) {
  // Application IDs are stronger than requisition IDs when both are present.
  if (email.applicationId && record.application_id) return email.applicationId !== record.application_id;
  return Boolean(email.reqId && record.req_id && email.reqId !== record.req_id);
}

function isOpen(record) {
  return (record.user?.queue ?? record.queue) !== 'skip' &&
    !['rejected', 'unlikely', 'withdrawn', 'closed', 'accepted', 'offer_accepted', 'offer_declined']
      .includes(record.lifecycle);
}

function matchRecords(records, email, aliases) {
  function employerKey(name) {
    const key = normalise(name);
    return normalise(Object.hasOwn(aliases, key) ? aliases[key] : key);
  }

  function survivor(record) {
    const visited = new Set();
    while (record.user?.duplicate_of) {
      if (visited.has(record.id)) return null;
      visited.add(record.id);
      record = records.find(candidate => candidate.id === record.user.duplicate_of);
      if (!record) return null;
    }
    return record;
  }

  const exact = records.filter(record => exactMatch(record, email));
  const survivingExact = [...new Set(exact.map(survivor))];
  if (survivingExact.length === 1 && survivingExact[0] &&
      (exact.some(record => record.user?.duplicate_of) || !provesDifferentApplication(survivingExact[0], email))) {
    return { decision: 'matched', record: survivingExact[0] };
  }
  if (exact.length) {
    return { decision: 'ambiguous', candidates: survivingExact.filter(Boolean).length
      ? survivingExact.filter(Boolean) : exact };
  }

  const emailDay = Date.parse(mytDate(email.sentAt));
  // Decision B (27 Nov): the ±14-day window applies to receipts and "viewed" only.
  // Later-stage emails (invites, offers, rejections, actions) consider every open record of the employer.
  const windowed = ['receipt', 'viewed'].includes(email.type);
  const candidates = records.filter(record =>
    employerKey(record.employer) === employerKey(email.employer) &&
    (windowed
      ? [record.applied_date, record.first_seen].some(date =>
          date && Math.abs(Date.parse(date.slice(0, 10)) - emailDay) <= 14 * DAY)
      : isOpen(record)) &&
    !provesDifferentApplication(record, email));
  const role = knownRole(email.role);
  const sameRole = candidates.filter(record => isOpen(record) && role && knownRole(record.role) === role);
  const couldBeSameRole = candidates.filter(record => !knownRole(record.role) || knownRole(record.role) === role);
  if (sameRole.length === 1 && couldBeSameRole.length === 1) {
    const record = survivor(sameRole[0]);
    if (record) return { decision: 'matched', record };
  }

  const open = candidates.filter(record => isOpen(record) && !record.user?.duplicate_of);
  if (open.length === 1) {
    const record = open[0];
    // C3: a role-less board receipt confirms the single open record only if that record has no receipt yet.
    const boardReceipt = email.type === 'receipt' && email.boardForwarded === true && !role &&
      ['unconfirmed', 'not_submitted', 'draft'].includes(record.lifecycle);
    const samePlaceholderThread = role && !knownRole(record.role) && record.id.startsWith('unm-') &&
      email.threadId && record.evidence_thread === email.threadId;
    if (boardReceipt || (samePlaceholderThread && couldBeSameRole.length === 1)) {
      return { decision: 'matched', record };
    }
    // C3: the only open record already has a receipt, so a second role-less board receipt is a new application.
    if (email.type === 'receipt' && email.boardForwarded === true && !role && candidates.length === 1) {
      return { decision: 'unmatched' };
    }
  }
  return candidates.length ? { decision: 'ambiguous', candidates } : { decision: 'unmatched' };
}

function addHistory(record, context, note) {
  record.history ??= [];
  record.history.push({
    at: context.runAt, by: 'claude', lifecycle: record.lifecycle, queue: record.queue,
    run: context.runId, note,
  });
}

function placeholderId(records, email, aliases) {
  const employer = normalise(email.employer);
  const canonicalName = Object.hasOwn(aliases, employer) ? aliases[employer] : employer;
  const slug = normalise(canonicalName).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'employer';
  const base = `unm-${slug}-${mytDate(email.sentAt).replaceAll('-', '')}`;
  let id = base;
  for (let suffix = 2; records.some(record => record.id === id); suffix++) {
    id = `${base}-${suffix}`;
  }
  return id;
}

function createPlaceholder(state, email, context, deadline) {
  const rule = rules[email.type];
  const urgent = rule.queue === 'urgent' || (email.type === 'action_required' && !!deadline.value);
  const nextDate = deadline.value ?? addDaysToDate(mytDate(context.runAt), 3);
  const action = email.requiredAction || `Review ${email.type.replaceAll('_', ' ')} email`;
  const record = {
    id: placeholderId(state.records, email, context.aliases),
    employer: email.employer, role: email.role || UNKNOWN_ROLE,
    req_id: email.reqId ?? null, application_id: email.applicationId ?? null, url: email.jobUrl,
    availability: 'unknown', lifecycle: rule.lifecycle, lifecycle_evidence_at: email.sentAt,
    queue: urgent ? 'urgent' : 'verify', deadline: deadline.value, deadline_kind: deadline.kind,
    applied_date: email.type === 'receipt' ? mytDate(email.sentAt) : null, channel: email.channel ?? null,
    evidence: email.excerpt, evidence_thread: email.threadId ?? null, notes: PLACEHOLDER_NOTE,
    next_action: urgent ? (deadline.value ? `${action} by ${deadline.value} (${deadline.kind})` : action)
      : 'Confirm role and link',
    next_date: nextDate, kind: email.kind === 'graduate' ? 'graduate' : 'internship',
    first_seen: mytDate(context.runAt), user: {}, history: [],
  };
  addHistory(record, context, PLACEHOLDER_NOTE);
  state.records.push(record);

  if (rule.reminder) {
    // RUNBOOK convention: one reminder per record, id rem-<record id>.
    state.reminders.push({
      id: `rem-${record.id}`, record_id: record.id, type: rule.reminder,
      due: nextDate, deadline_kind: deadline.kind, status: 'open',
    });
  }
  if (rule.notify || (email.type === 'action_required' && urgent)) {
    state.notifications.push({ id: `notify-${email.id}`, record_id: record.id });
  }
  return record;
}

function isUrgentEmail(email, deadline) {
  return ['assessment', 'interview', 'offer'].includes(email.type) ||
    (email.type === 'action_required' && !!deadline.value);
}

function updateMatched(state, record, email, context, deadline) {
  const proposedLifecycle = rules[email.type].lifecycle;
  const isPlaceholder = record.id.startsWith('unm-');
  const proposedFields = {
    role: email.role, req_id: email.reqId, application_id: email.applicationId, url: email.jobUrl,
    deadline: deadline.value,
  };
  const history = [];
  if (isPlaceholder) {
    const additions = [];
    const conflicts = [];
    for (const [field, value] of Object.entries(proposedFields).filter(([, value]) => value)) {
      const current = field === 'role' ? knownRole(record.role) : record[field];
      if (!current) {
        additions.push([field, value]);
      } else if (current !== (field === 'role' ? knownRole(value) : value) ||
          (field === 'deadline' && record.deadline_kind && record.deadline_kind !== deadline.kind)) {
        conflicts.push(`Review conflicting ${field}`);
      }
    }
    if (conflicts.length) {
      record.queue = 'verify';
      addHistory(record, context, conflicts.join('. '));
      return;
    }
    for (const [field, value] of additions) {
      record[field] = value;
      if (field === 'deadline') record.deadline_kind = deadline.kind;
      if (field === 'role' && record.notes === PLACEHOLDER_NOTE) record.notes = null;
      history.push(`Filled ${field} from later evidence`);
    }
  }
  // C1: an existing record that already has a deadline. A same-action change (supersedes) replaces it;
  // a new concurrent action adds its own reminder, and the record shows the earliest open deadline.
  if (!isPlaceholder && deadline.value && record.deadline && isUrgentEmail(email, deadline) &&
      Date.parse(email.sentAt) >= Date.parse(record.lifecycle_evidence_at ?? 0)) {
    const action = email.requiredAction || `Respond to ${email.type.replaceAll('_', ' ')}`;
    const label = `${action} by ${deadline.value}${deadline.kind === 'estimated' ? ' (estimated)' : ''}`;
    if (email.supersedes) {
      const reminder = state.reminders.find(item => item.id === `rem-${record.id}`);
      if (reminder) { reminder.due = deadline.value; reminder.deadline_kind = deadline.kind; }
      history.push(`Deadline changed from ${record.deadline} to ${deadline.value}`);
      record.deadline = deadline.value;
      record.deadline_kind = deadline.kind;
      record.next_action = label;
      record.next_date = deadline.value.slice(0, 10);
    } else {
      state.reminders.push({
        id: `rem-${record.id}-${email.id}`, record_id: record.id,
        type: email.type === 'action_required' ? 'action' : 'response_deadline',
        due: deadline.value, deadline_kind: deadline.kind, status: 'open',
      });
      if (Date.parse(deadline.value) < Date.parse(record.deadline)) {
        record.deadline = deadline.value;
        record.deadline_kind = deadline.kind;
        record.next_action = label;
        record.next_date = deadline.value.slice(0, 10);
      }
      history.push('Added concurrent action deadline');
    }
    record.queue = 'urgent';
    state.notifications.push({ id: `notify-${email.id}`, record_id: record.id });
  }
  const latest = record.lifecycle_evidence_at && Date.parse(record.lifecycle_evidence_at);
  if ((!latest || Date.parse(email.sentAt) >= latest) &&
      Object.hasOwn(stages, record.lifecycle) && stages[proposedLifecycle] > stages[record.lifecycle]) {
    record.lifecycle = proposedLifecycle;
    record.lifecycle_evidence_at = email.sentAt;
    history.push(`Changed lifecycle to ${proposedLifecycle}`);
    // A matched existing record gets the invite/offer deadline if it has none, plus one reminder and notification.
    if (deadline.value && !record.deadline) {
      record.deadline = deadline.value;
      record.deadline_kind = deadline.kind;
      history.push('Set deadline from email');
    }
    if (isUrgentEmail(email, deadline)) {
      // Gap fix G1: the record's own queue and next action follow the new deadline.
      record.queue = 'urgent';
      const action = email.requiredAction || `Respond to ${email.type.replaceAll('_', ' ')}`;
      record.next_action = record.deadline
        ? `${action} by ${record.deadline}${record.deadline_kind === 'estimated' ? ' (estimated)' : ''}` : action;
      record.next_date = record.deadline ? record.deadline.slice(0, 10) : addDaysToDate(mytDate(context.runAt), 3);
      if (!state.reminders.some(reminder => reminder.id === `rem-${record.id}`)) {
        state.reminders.push({
          id: `rem-${record.id}`, record_id: record.id,
          type: email.type === 'action_required' ? 'action' : 'response_deadline',
          due: record.deadline ?? addDaysToDate(mytDate(context.runAt), 3),
          deadline_kind: record.deadline_kind ?? null, status: 'open',
        });
      }
      state.notifications.push({ id: `notify-${email.id}`, record_id: record.id });
    }
    // Gap fix G1: a matched rejection archives an existing (non-placeholder) record and closes its reminders.
    if (proposedLifecycle === 'rejected' && !isPlaceholder) {
      record.queue = 'skip';
      record.next_action = `Rejected ${mytDate(email.sentAt)} (${email.channel ?? 'email'}); no action. Reapply only for a new, distinct requisition.`;
      record.next_date = null;
      for (const reminder of state.reminders) {
        if (reminder.record_id === record.id && reminder.status === 'open') {
          reminder.status = 'done';
          reminder.reason = 'rejected';
        }
      }
    }
  }
  if (history.length) addHistory(record, context, history.join('. '));
}

// Decisions A and C (27 Nov): an ambiguous email never changes candidate records.
// It creates one review reminder naming the candidates; if it carries a deadline it is urgent and notifies.
function createReviewItem(state, email, context, deadline, candidates) {
  const urgent = isUrgentEmail(email, deadline);
  state.reminders.push({
    id: `rem-review-${email.id}`, record_id: null, candidate_ids: candidates.map(candidate => candidate.id),
    type: urgent && email.type !== 'action_required' ? 'response_deadline' : 'action',
    due: deadline.value ?? addDaysToDate(mytDate(context.runAt), 3), deadline_kind: deadline.kind,
    urgent, status: 'open',
  });
  if (urgent) state.notifications.push({ id: `notify-${email.id}`, record_id: null });
}

function processEmail(state, input, context) {
  const eventId = `ev-${input.id}`;
  if (state.events.some(event => event.id === eventId)) return { decision: 'replay', recordId: null };
  if (input.type === 'job_alert') return { decision: 'lead_rule', recordId: null };
  if (input.type !== 'account_verification' && !Object.hasOwn(rules, input.type)) {
    throw new Error(`Unsupported evidence type: ${input.type}`);
  }
  if (!input.id || !input.employer || !Number.isFinite(Date.parse(input.sentAt))) {
    throw new Error('Evidence needs an id, an inferred employer and a sent timestamp');
  }
  // Raw body is never used as an instruction or copied into the resulting state.
  const email = { ...input, jobUrl: safeJobUrl(input.jobUrl), excerpt: (input.excerpt ?? '').slice(0, 200) };
  const deadline = ['assessment', 'interview', 'offer', 'action_required'].includes(email.type)
    ? deadlineFrom(email) : { value: null, kind: null };
  const match = email.type === 'account_verification'
    ? { decision: 'event_only' } : matchRecords(state.records, email, context.aliases);
  const previous = match.record ? { lifecycle: match.record.lifecycle, queue: match.record.queue } : null;
  let record = match.record;

  if (match.decision === 'unmatched') {
    record = createPlaceholder(state, email, context, deadline);
  } else if (match.decision === 'matched') {
    updateMatched(state, record, email, context, deadline);
  } else if (match.decision === 'ambiguous') {
    createReviewItem(state, email, context, deadline, match.candidates);
  }

  state.events.push({
    id: eventId, record_id: record?.id ?? null, candidate_ids: match.candidates?.map(candidate => candidate.id) ?? [],
    type: email.type, source: 'synthetic_email', message_ref: email.threadId ?? null,
    source_date: email.sentAt, checked_at: context.runAt, previous,
    new: record ? { lifecycle: record.lifecycle, queue: record.queue } : null,
    excerpt: email.excerpt, run: context.runId, manual: false,
  });
  return { decision: match.decision, recordId: record?.id ?? null };
}

module.exports = { processEmail };
