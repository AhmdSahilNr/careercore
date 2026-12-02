'use strict';

const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const { processEmail } = require('./no-match-workflow.cjs');
const fixtures = require('./no-match-fixtures.json');

// Expected objects list only the fields a case needs to prove. Arrays keep their exact order.
function checkFields(actual, expected, path) {
  if (expected === null || typeof expected !== 'object' || Array.isArray(expected)) {
    assert.deepStrictEqual(actual, expected, path);
    return;
  }
  assert.ok(actual && typeof actual === 'object', `${path} is missing`);
  for (const [key, value] of Object.entries(expected)) {
    checkFields(actual[key], value, `${path}.${key}`);
  }
}

function runFixture(fixture) {
  const state = { records: structuredClone(fixture.records ?? []), events: [], reminders: [], notifications: [] };
  for (const [index, step] of fixture.steps.entries()) {
    const path = `${fixture.id} step ${index + 1}`;
    const before = structuredClone(state);
    const input = structuredClone(step.email ?? fixture.steps[step.repeat].email);
    const result = processEmail(state, input, {
      runAt: step.runAt ?? fixtures.runAt,
      runId: `${fixture.id}-run-${index + 1}`,
      aliases: fixtures.aliases,
    });
    const expected = step.expected;
    assert.deepStrictEqual(result, { decision: expected.decision, recordId: expected.recordId ?? null }, path);

    const counts = {};
    for (const [collection, documents] of Object.entries(state)) {
      counts[collection] = documents.length;
      assert.equal(new Set(documents.map(doc => doc.id)).size, documents.length, `${path}: unique ${collection}`);
      for (const [id, fields] of Object.entries(expected[collection] ?? {})) {
        const document = documents.find(doc => doc.id === id);
        checkFields(document, fields, `${path}.${collection}.${id}`);
      }
    }
    assert.deepStrictEqual(counts, expected.counts, `${path}: document counts`);
    for (const original of before.records) {
      const current = state.records.find(record => record.id === original.id);
      assert.ok(current, `${path}: existing record ${original.id} remains`);
      assert.deepStrictEqual(current.user, original.user, `${path}: protected fields of ${original.id}`);
    }
    if (expected.history) {
      const current = state.records.find(record => record.id === expected.history.recordId);
      assert.equal(current.history.length, expected.history.count, `${path}: history count`);
      assert.match(current.history.at(-1).note, new RegExp(expected.history.note), `${path}: history note`);
    }
    if (expected.changedFields) {
      const original = before.records.find(record => record.id === result.recordId);
      const current = state.records.find(record => record.id === result.recordId);
      const changed = Object.keys(current).filter(key => !isDeepStrictEqual(current[key], original[key]));
      assert.deepStrictEqual(changed.sort(), [...expected.changedFields].sort(), `${path}: changed fields`);
    }
    if (expected.unchanged) assert.deepStrictEqual(state, before, `${path}: replay changes nothing`);
    if (input.body) assert.ok(!JSON.stringify(state).includes(input.body), `${path}: raw body is never stored`);
  }
}

const ids = new Set(fixtures.cases.map(fixture => fixture.id));
assert.equal(ids.size, fixtures.cases.length, 'Fixture IDs must be unique');
for (let number = 1; number <= 10; number++) assert.ok(ids.has(`NM${number}`), `Missing NM${number}`);
let passed = 0;
for (const fixture of fixtures.cases) {
  try {
    runFixture(fixture);
    console.log(`PASS ${fixture.id} — ${fixture.description}`);
    passed++;
  } catch (error) {
    console.error(`FAIL ${fixture.id} — ${error.message}`);
    if (error.actual !== undefined) console.error('Actual:', error.actual);
    if (error.expected !== undefined) console.error('Expected:', error.expected);
  }
}
console.log(`\n${passed}/${fixtures.cases.length} synthetic cases passed`);
process.exitCode = passed === fixtures.cases.length ? 0 : 1;
