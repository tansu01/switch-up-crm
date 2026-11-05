const test = require('node:test');
const assert = require('node:assert/strict');
const {
  invalidPlaceholders, renderTemplate, smsMetrics, validateRule, timingLabel,
} = require('../src/lib/automations');

test('template placeholders are validated and rendered', () => {
  assert.deepEqual(invalidPlaceholders('Hi {{first_name}}', '{{private_issue}}'), ['private_issue']);
  assert.equal(renderTemplate('Hi {{ first_name }}', { first_name: 'Jamie' }), 'Hi Jamie');
});

test('SMS metrics distinguish GSM and Unicode segment limits', () => {
  assert.deepEqual(smsMetrics('A'.repeat(160)), { characters: 160, units: 160, encoding: 'GSM-7', segments: 1, limit: 160, valid: true });
  assert.equal(smsMetrics('A'.repeat(459)).segments, 3);
  assert.equal(smsMetrics('A'.repeat(460)).valid, false);
  assert.equal(smsMetrics('✓'.repeat(71)).segments, 2);
});

test('automation rule trigger and timing combinations are constrained', () => {
  assert.equal(validateRule({ appointmentType: 'all', triggerType: 'manual_appointment_created', offsetMinutes: 0, channel: 'email' }), null);
  assert.match(validateRule({ appointmentType: 'all', triggerType: 'manual_appointment_created', offsetMinutes: -60, channel: 'email' }), /immediately/i);
  assert.match(validateRule({ appointmentType: 'all', triggerType: 'before_appointment', offsetMinutes: 0, channel: 'sms' }), /before/i);
  assert.equal(timingLabel('before_appointment', -1440), '1 day before');
});
