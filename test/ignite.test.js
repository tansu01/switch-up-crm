const test = require('node:test');
const assert = require('node:assert/strict');
const { mapIgniteRow, classifyRows, normaliseTag } = require('../src/imports/ignite');

function row(overrides = {}) {
  return { 'Contact Id': 'contact-1', 'First Name': 'Ian', 'Last Name': '', 'Business Name': '', 'Company Name': '', Phone: '61405401725', Email: 'IAN@example.com', Created: '2024-02-15T07:21:03+11:00', 'Last Activity': '2024-02-16T16:15:18+11:00', Tags: 'booked call, all20feb2024', 'Additional Emails': '', 'Additional Phones': '', ...overrides };
}

test('Ignite mapping preserves offsets and historical tags without status inference', () => {
  const result = mapIgniteRow(row(), 'Sheet1!2');
  assert.equal(result.mapped.email, 'ian@example.com'); assert.equal(result.mapped.phone, '+61405401725');
  assert.equal(result.mapped.originalCreatedAt, '2024-02-14 20:21:03.000');
  assert.deepEqual(result.mapped.tags.map((tag) => tag.normalized), ['booked call', 'all20feb2024']); assert.deepEqual(result.reasons, []);
});

test('Ignite rows without a usable identity remain staged for review', () => {
  const mapped = mapIgniteRow(row({ 'First Name': '', Email: '', Phone: '' }), 'Sheet1!2');
  assert.ok(mapped.reasons.includes('missing_contact_identity'));
});

test('Duplicate emails hold later rows for review and shared phones are flagged', () => {
  const first = mapIgniteRow(row(), 'Sheet1!2'); const second = mapIgniteRow(row({ 'Contact Id': 'contact-2' }), 'Sheet1!3');
  const classified = classifyRows([{ raw: row(), ...first, warnings: [] }, { raw: row(), ...second, warnings: [] }]);
  assert.equal(classified[0].state, 'ready_warning'); assert.equal(classified[1].state, 'pending_review');
  assert.ok(classified[1].reasons.includes('duplicate_email_in_batch'));
});

test('Tag normalisation is case-insensitive and whitespace-safe', () => { assert.equal(normaliseTag('  Booked   Call '), 'booked call'); });
