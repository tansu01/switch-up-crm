const test = require('node:test');
const assert = require('node:assert/strict');
const { email, choice, positiveInteger } = require('../src/lib/validation');

test('email validation normalises valid addresses and rejects malformed values', () => {
  assert.equal(email(' Admin@Example.COM '), 'admin@example.com');
  assert.equal(email('not-an-email'), null);
});

test('choice and identifiers reject unrecognised input', () => {
  assert.equal(choice('high', ['low', 'high'], 'low'), 'high');
  assert.equal(choice('urgent', ['low', 'high'], 'low'), 'low');
  assert.equal(positiveInteger('42'), 42);
  assert.equal(positiveInteger('-1'), null);
});
