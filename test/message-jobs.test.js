const test = require('node:test');
const assert = require('node:assert/strict');
const { DateTime } = require('luxon');
const { planManualJob } = require('../src/lib/message-jobs');

test('manual appointment email is deferred while delivery is disabled', () => {
  const now = DateTime.fromISO('2026-11-04T01:00:00Z');
  const plan = planManualJob({
    channel: 'email',
    destination: 'client@example.com',
    startsAt: '2026-11-05 01:00:00.000',
    ruleEnabled: false,
    templateActive: false,
    now,
  });
  assert.equal(plan.state, 'deferred');
  assert.equal(plan.scheduledFor, '2026-11-04 01:00:00.000');
});

test('manual appointment SMS is scheduled one hour before and safely skipped inside the window', () => {
  const now = DateTime.fromISO('2026-11-04T01:00:00Z');
  const deferred = planManualJob({
    channel: 'sms',
    destination: '+61412345678',
    startsAt: '2026-11-04 03:00:00.000',
    ruleEnabled: false,
    templateActive: false,
    now,
  });
  assert.equal(deferred.state, 'deferred');
  assert.equal(deferred.scheduledFor, '2026-11-04 02:00:00.000');

  const skipped = planManualJob({
    channel: 'sms',
    destination: '+61412345678',
    startsAt: '2026-11-04 01:30:00.000',
    ruleEnabled: false,
    templateActive: false,
    now,
  });
  assert.equal(skipped.state, 'skipped');
});

test('manual appointment jobs are skipped when the destination is missing', () => {
  const plan = planManualJob({
    channel: 'email',
    destination: null,
    startsAt: '2026-11-05 01:00:00.000',
    ruleEnabled: false,
    templateActive: false,
    now: DateTime.fromISO('2026-11-04T01:00:00Z'),
  });
  assert.equal(plan.state, 'skipped');
  assert.match(plan.reason, /Missing email/);
});
