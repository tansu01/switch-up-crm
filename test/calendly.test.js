const test = require('node:test');
const assert = require('node:assert/strict');
const { safeUrl } = require('../src/integrations/calendly-api');
const {
  normalizeEmail,
  normalizePhone,
  utcSqlFromIso,
  mapBooking,
} = require('../src/integrations/calendly-normalize');
const { DateTime } = require('luxon');
const {
  selectIntroEventType,
  classifyNewCalendlyClient,
  statusAfterCalendlyReconciliation,
} = require('../src/integrations/calendly-sync');

test('Calendly API URLs cannot leave the official API origin', () => {
  assert.equal(safeUrl('/users/me').origin, 'https://api.calendly.com');
  assert.throws(() => safeUrl('https://example.com/users/me'), /unexpected URL origin/);
});

test('Calendly contact values are normalised without inventing malformed data', () => {
  assert.equal(normalizeEmail(' Person@Example.COM '), 'person@example.com');
  assert.equal(normalizeEmail('not-an-email'), null);
  assert.equal(normalizePhone('614 1234 5678'), '+61412345678');
  assert.equal(normalizePhone('0412 345 678'), '+61412345678');
  assert.equal(normalizePhone('617 3210 9876'), '+61732109876');
  assert.equal(normalizePhone('07 3210 9876'), '+61732109876');
  assert.equal(normalizePhone('unknown'), null);
});

test('Calendly offset timestamps preserve their instant in UTC', () => {
  assert.equal(utcSqlFromIso('2026-11-04T09:30:00+10:00'), '2026-11-03 23:30:00.000');
  assert.equal(utcSqlFromIso('invalid'), null);
});

test('Calendly invitee mapping preserves Issue and reschedule references', () => {
  const mapped = mapBooking({
    uri: 'https://api.calendly.com/scheduled_events/event-1',
    event_type: 'https://api.calendly.com/event_types/type-1',
    status: 'canceled',
    start_time: '2026-11-05T00:00:00Z',
    end_time: '2026-11-05T00:10:00Z',
    location: { join_url: 'https://meet.example.test/abc' },
  }, {
    uri: 'https://api.calendly.com/scheduled_events/event-1/invitees/invitee-1',
    status: 'canceled',
    email: 'Client@Example.com',
    name: 'Client Name',
    created_at: '2026-11-01T08:00:00+10:00',
    timezone: 'Australia/Brisbane',
    new_invitee: 'https://api.calendly.com/scheduled_events/event-2/invitees/invitee-2',
    questions_and_answers: [{ question: 'Issue', answer: 'Stopping smoking' }],
  }, 'https://api.calendly.com/event_types/type-1', true);
  assert.equal(mapped.email, 'client@example.com');
  assert.equal(mapped.fullNameOriginal, 'Client Name');
  assert.equal(mapped.issueAnswer, 'Stopping smoking');
  assert.equal(mapped.bookingState, 'rescheduled');
  assert.equal(mapped.payload.sync.baseline, true);
});

test('Calendly outbound-call location supplies the native invitee phone number', () => {
  const mapped = mapBooking({
    uri: 'https://api.calendly.com/scheduled_events/event-phone',
    event_type: 'https://api.calendly.com/event_types/type-1',
    status: 'active',
    start_time: '2026-11-05T00:00:00Z',
    end_time: '2026-11-05T00:10:00Z',
    location: { type: 'outbound_call', location: '+61 412 345 678' },
  }, {
    uri: 'https://api.calendly.com/scheduled_events/event-phone/invitees/invitee-1',
    status: 'active',
    email: 'client@example.com',
    created_at: '2026-11-01T08:00:00+10:00',
    questions_and_answers: [],
  }, 'https://api.calendly.com/event_types/type-1', false);

  assert.equal(mapped.phoneOriginal, '+61 412 345 678');
  assert.equal(mapped.phoneNormalized, '+61412345678');
});

test('Intro event type selection prefers the configured or known scheduling event', () => {
  const types = [
    { uri: 'type-a', name: 'Other', scheduling_url: 'https://calendly.com/example/other' },
    { uri: 'type-b', name: 'Info call from Luke', scheduling_url: 'https://calendly.com/example/schedulecall' },
  ];
  assert.equal(selectIntroEventType(types, 'type-a').uri, 'type-a');
  assert.equal(selectIntroEventType(types, '').uri, 'type-b');
  assert.throws(() => selectIntroEventType(types, 'missing'), /not an active event type/);
});

test('Historical Calendly baseline clients are legacy while normal bookings stay current', () => {
  const now = DateTime.fromISO('2026-11-04T00:00:00Z');
  const historical = classifyNewCalendlyClient({
    bookingState: 'scheduled',
    bookedAt: '2025-09-20 03:35:11.779',
    startsAt: '2025-09-21 03:35:11.779',
  }, { baseline: true, now });
  assert.deepEqual(historical, {
    status: 'Legacy lead',
    priority: 'low',
    isLegacy: 1,
    originalCreatedAt: '2025-09-20 03:35:11.779',
  });

  const current = classifyNewCalendlyClient({
    bookingState: 'scheduled',
    bookedAt: '2026-11-04 01:00:00.000',
    startsAt: '2026-11-05 01:00:00.000',
  }, { baseline: false, now });
  assert.equal(current.status, 'Intro call booked');
  assert.equal(current.priority, 'normal');
  assert.equal(current.isLegacy, 0);
});

test('Calendly cancellation changes booked status only when no upcoming intro remains', () => {
  assert.equal(statusAfterCalendlyReconciliation('Intro call booked', {
    hasUpcoming: false,
    sawCancellation: true,
  }), 'Intro call cancelled');
  assert.equal(statusAfterCalendlyReconciliation('Intro call booked', {
    hasUpcoming: true,
    sawCancellation: true,
  }), 'Intro call booked');
  assert.equal(statusAfterCalendlyReconciliation('Ongoing client', {
    hasUpcoming: false,
    sawCancellation: true,
  }), 'Ongoing client');
  assert.equal(statusAfterCalendlyReconciliation('Intro call cancelled', {
    hasUpcoming: true,
    sawCancellation: false,
  }), 'Intro call booked');
});

