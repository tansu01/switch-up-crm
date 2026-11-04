const STATUSES = [
  'Legacy lead', 'New lead', 'Intro call booked', 'Intro call attended',
  'Intro call cancelled', 'Intro call no-show', 'Follow-up required', 'Session scheduled',
  'Ongoing client', 'Closed or inactive',
];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const SOURCES = ['manual', 'calendly', 'legacy_spreadsheet', 'ignite_import'];

function text(value, max = 500) {
  return String(value || '').trim().slice(0, max);
}

function nullable(value, max = 500) {
  const result = text(value, max);
  return result || null;
}

function email(value) {
  const result = text(value, 254).toLowerCase();
  if (!result) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result) ? result : null;
}

function choice(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

function positiveInteger(value) {
  const number = Number.parseInt(value, 10);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

module.exports = { STATUSES, PRIORITIES, SOURCES, text, nullable, email, choice, positiveInteger };
