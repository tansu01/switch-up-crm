const { DateTime } = require('luxon');
const config = require('../config');

function utcSql(value = DateTime.utc()) {
  const date = DateTime.isDateTime(value) ? value : DateTime.fromJSDate(value, { zone: 'utc' });
  return date.toUTC().toFormat('yyyy-LL-dd HH:mm:ss.SSS');
}

function brisbaneInputToUtc(value) {
  if (!value) return null;
  const parsed = DateTime.fromISO(value, { zone: config.businessTimezone });
  return parsed.isValid ? utcSql(parsed) : null;
}

function displayBrisbane(value, fallback = 'Not set') {
  if (!value) return fallback;
  const parsed = value instanceof Date
    ? DateTime.fromJSDate(value, { zone: 'utc' })
    : DateTime.fromSQL(String(value), { zone: 'utc' });
  if (!parsed.isValid) return fallback;
  return parsed.setZone(config.businessTimezone).toFormat("d LLL yyyy, h:mm a 'AEST'");
}

function inputBrisbane(value) {
  if (!value) return '';
  const parsed = value instanceof Date
    ? DateTime.fromJSDate(value, { zone: 'utc' })
    : DateTime.fromSQL(String(value), { zone: 'utc' });
  return parsed.isValid ? parsed.setZone(config.businessTimezone).toFormat("yyyy-LL-dd'T'HH:mm") : '';
}

module.exports = { utcSql, brisbaneInputToUtc, displayBrisbane, inputBrisbane };
