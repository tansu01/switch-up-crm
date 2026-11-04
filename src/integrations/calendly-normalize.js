const { DateTime } = require('luxon');

function normalizeEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

function normalizePhone(value) {
  const original = String(value || '').trim();
  if (!original) return null;
  let compact = original.replace(/[^\d+]/g, '');
  if (compact.startsWith('00')) compact = `+${compact.slice(2)}`;
  if (/^61[2-478]\d{8}$/.test(compact)) compact = `+${compact}`;
  if (/^0[2-478]\d{8}$/.test(compact)) compact = `+61${compact.slice(1)}`;
  return /^\+[1-9]\d{7,14}$/.test(compact) ? compact : null;
}

function utcSqlFromIso(value) {
  const parsed = DateTime.fromISO(String(value || ''), { setZone: true });
  return parsed.isValid ? parsed.toUTC().toFormat('yyyy-LL-dd HH:mm:ss.SSS') : null;
}

function answerFor(invitee, matcher) {
  const answers = Array.isArray(invitee.questions_and_answers) ? invitee.questions_and_answers : [];
  const found = answers.find((item) => matcher(String(item.question || '').trim().toLowerCase()));
  return found && String(found.answer || '').trim() ? String(found.answer).trim() : null;
}

function mapBooking(event, invitee, eventTypeUri, baseline) {
  const email = normalizeEmail(invitee.email);
  const issueAnswer = answerFor(invitee, (question) => question === 'issue' || question.includes('issue'));
  const answerPhone = answerFor(invitee, (question) => question.includes('phone') || question.includes('mobile'));
  const outboundCallPhone = event.location?.type === 'outbound_call' ? event.location.location : null;
  const phoneOriginal = answerPhone || invitee.text_reminder_number || outboundCallPhone || null;
  const hasSeparateNames = Boolean(invitee.first_name || invitee.last_name);
  const canceled = event.status === 'canceled' || invitee.status === 'canceled';
  const bookingState = canceled ? (invitee.new_invitee ? 'rescheduled' : 'cancelled') : 'scheduled';
  return {
    eventUri: event.uri,
    inviteeUri: invitee.uri,
    eventTypeUri: event.event_type || eventTypeUri,
    firstName: invitee.first_name ? String(invitee.first_name).trim() : null,
    lastName: invitee.last_name ? String(invitee.last_name).trim() : null,
    fullNameOriginal: hasSeparateNames ? null : (String(invitee.name || '').trim() || null),
    email,
    phoneOriginal,
    phoneNormalized: normalizePhone(phoneOriginal),
    issueAnswer,
    bookedAt: utcSqlFromIso(invitee.created_at),
    startsAt: utcSqlFromIso(event.start_time),
    endsAt: utcSqlFromIso(event.end_time),
    inviteeTimezone: invitee.timezone || null,
    bookingState,
    cancelUrl: invitee.cancel_url || null,
    rescheduleUrl: invitee.reschedule_url || null,
    oldInviteeUri: invitee.old_invitee || null,
    newInviteeUri: invitee.new_invitee || null,
    payload: { event, invitee, sync: { baseline: Boolean(baseline) } },
  };
}

module.exports = { normalizeEmail, normalizePhone, utcSqlFromIso, answerFor, mapBooking };
