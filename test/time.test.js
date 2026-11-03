const test = require('node:test');
const assert = require('node:assert/strict');
const { brisbaneInputToUtc, displayBrisbane, inputBrisbane } = require('../src/lib/time');

test('Brisbane manual appointment input stores the canonical UTC instant', () => {
  assert.equal(brisbaneInputToUtc('2026-01-15T09:30'), '2026-01-14 23:30:00.000');
});

test('UTC timestamps display in Brisbane without Sydney daylight saving', () => {
  assert.equal(displayBrisbane('2026-01-14 23:30:00.000'), '15 Jan 2026, 9:30 AM AEST');
  assert.equal(inputBrisbane(new Date('2026-01-14T23:30:00.000Z')), '2026-01-15T09:30');
});
