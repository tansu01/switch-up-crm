const PLACEHOLDERS = Object.freeze([
  'first_name', 'last_name', 'full_name', 'appointment_type',
  'appointment_date', 'appointment_time', 'timezone', 'location',
  'meeting_link', 'cancel_link', 'reschedule_link',
]);

const APPOINTMENT_TYPES = Object.freeze(['all', 'intro_call', 'session']);
const CHANNELS = Object.freeze(['email', 'sms']);
const TRIGGERS = Object.freeze(['booking_captured', 'manual_appointment_created', 'before_appointment']);
const TIMINGS = Object.freeze([0, -15, -30, -60, -120, -1440, -2880, -10080]);
const SMS_MAX_SEGMENTS = 3;

const GSM_BASIC = new Set("@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà".split(''));
const GSM_EXTENDED = new Set('^{}\\[~]|€'.split(''));

function placeholdersIn(value) {
  return [...String(value || '').matchAll(/\{\{\s*([a-z_]+)\s*\}\}/giu)].map((match) => match[1].toLowerCase());
}

function invalidPlaceholders(...values) {
  return [...new Set(values.flatMap(placeholdersIn).filter((name) => !PLACEHOLDERS.includes(name)))];
}

function renderTemplate(value, data = {}) {
  return String(value || '').replace(/\{\{\s*([a-z_]+)\s*\}\}/giu, (match, name) => (
    Object.hasOwn(data, name.toLowerCase()) ? String(data[name.toLowerCase()] || '') : match
  ));
}

function smsMetrics(value) {
  const characters = [...String(value || '')];
  let encoding = 'GSM-7'; let units = 0;
  for (const character of characters) {
    if (GSM_BASIC.has(character)) units += 1;
    else if (GSM_EXTENDED.has(character)) units += 2;
    else { encoding = 'Unicode'; break; }
  }
  if (encoding === 'Unicode') units = characters.length;
  const singleLimit = encoding === 'GSM-7' ? 160 : 70;
  const multipartLimit = encoding === 'GSM-7' ? 153 : 67;
  const segments = units === 0 ? 0 : units <= singleLimit ? 1 : Math.ceil(units / multipartLimit);
  return { characters: characters.length, units, encoding, segments, limit: segments <= 1 ? singleLimit : multipartLimit, valid: segments <= SMS_MAX_SEGMENTS };
}

function validateRule({ appointmentType, triggerType, offsetMinutes, channel }) {
  if (!APPOINTMENT_TYPES.includes(appointmentType)) return 'Choose a valid appointment type.';
  if (!TRIGGERS.includes(triggerType)) return 'Choose a valid trigger.';
  if (!CHANNELS.includes(channel)) return 'Choose a valid channel.';
  if (!TIMINGS.includes(offsetMinutes)) return 'Choose a valid timing.';
  if (['booking_captured', 'manual_appointment_created'].includes(triggerType) && offsetMinutes !== 0) return 'Booking and appointment creation triggers must send immediately.';
  if (triggerType === 'before_appointment' && offsetMinutes >= 0) return 'Appointment reminders must be scheduled before the appointment.';
  return null;
}

function timingLabel(triggerType, offsetMinutes) {
  if (triggerType === 'booking_captured') return 'Immediately after Calendly capture';
  if (triggerType === 'manual_appointment_created') return 'Immediately after manual appointment creation';
  const minutes = Math.abs(Number(offsetMinutes));
  if (minutes < 60) return `${minutes} minutes before`;
  const hours = minutes / 60;
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} before`;
  const days = hours / 24;
  return `${days} ${days === 1 ? 'day' : 'days'} before`;
}

module.exports = {
  PLACEHOLDERS, APPOINTMENT_TYPES, CHANNELS, TRIGGERS, TIMINGS, SMS_MAX_SEGMENTS,
  invalidPlaceholders, renderTemplate, smsMetrics, validateRule, timingLabel,
};
