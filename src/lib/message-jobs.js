const { DateTime } = require('luxon');
const config = require('../config');
const { utcSql } = require('./time');

const MANUAL_RULE_KEYS = ['manual_appointment_confirmation', 'appointment_sms_1h'];
const TERMINAL_STATES = new Set(['provider_accepted', 'sent', 'delivered', 'delivery_unknown']);

function planManualJob({ channel, destination, startsAt, ruleEnabled, templateActive, now = DateTime.utc() }) {
  const appointmentStart = DateTime.fromSQL(String(startsAt), { zone: 'utc' });
  const scheduled = channel === 'sms' ? appointmentStart.minus({ minutes: 60 }) : now;
  if (!destination) return { state: 'skipped', scheduledFor: utcSql(scheduled), reason: `Missing ${channel} destination` };
  if (channel === 'sms' && scheduled <= now) {
    return { state: 'skipped', scheduledFor: utcSql(scheduled), reason: 'Appointment is inside the one-hour SMS reminder window' };
  }
  const providerEnabled = channel === 'email' ? config.integrations.emailEnabled : config.integrations.smsEnabled;
  if (!ruleEnabled || !templateActive || !providerEnabled) {
    return { state: 'deferred', scheduledFor: utcSql(scheduled), reason: `${channel.toUpperCase()} delivery is disabled pending approval` };
  }
  return { state: 'queued', scheduledFor: utcSql(scheduled), reason: null };
}

async function rebuildManualAppointmentJobs(connection, { appointmentId, clientId, startsAt, now = DateTime.utc() }) {
  const [[client]] = await connection.execute('SELECT primary_email,primary_phone FROM clients WHERE id=? LIMIT 1', [clientId]);
  if (!client) throw Object.assign(new Error('Client not found'), { status: 404 });
  const [rules] = await connection.query(`SELECT r.id,r.rule_key,r.enabled,r.channel,t.active AS template_active
    FROM automation_rules r JOIN message_templates t ON t.id=r.template_id
    WHERE r.rule_key IN ('manual_appointment_confirmation','appointment_sms_1h')`);
  const results = [];
  for (const rule of rules) {
    const destination = rule.channel === 'email' ? client.primary_email : client.primary_phone;
    const plan = planManualJob({
      channel: rule.channel,
      destination,
      startsAt,
      ruleEnabled: Boolean(rule.enabled),
      templateActive: Boolean(rule.template_active),
      now,
    });
    const [existingRows] = await connection.execute('SELECT id,state FROM message_jobs WHERE appointment_id=? AND rule_id=? LIMIT 1 FOR UPDATE', [appointmentId, rule.id]);
    const existing = existingRows[0];
    if (existing && TERMINAL_STATES.has(existing.state)) {
      results.push({ channel: rule.channel, state: existing.state, preserved: true });
      continue;
    }
    if (existing) {
      await connection.execute(`UPDATE message_jobs SET recipient=?,scheduled_for=?,state=?,attempt_count=0,
        locked_at=NULL,lock_token=NULL,last_error=? WHERE id=?`,
      [destination || null, plan.scheduledFor, plan.state, plan.reason, existing.id]);
    } else {
      await connection.execute(`INSERT INTO message_jobs
        (appointment_id,client_id,rule_id,channel,recipient,scheduled_for,state,last_error)
        VALUES (?,?,?,?,?,?,?,?)`,
      [appointmentId, clientId, rule.id, rule.channel, destination || null, plan.scheduledFor, plan.state, plan.reason]);
    }
    results.push({ channel: rule.channel, state: plan.state, preserved: false });
  }
  return results;
}

async function cancelManualAppointmentJobs(connection, appointmentId) {
  await connection.execute(`UPDATE message_jobs SET state='cancelled',last_error='Manual appointment cancelled'
    WHERE appointment_id=? AND state IN ('queued','retrying','deferred')`, [appointmentId]);
}

module.exports = {
  MANUAL_RULE_KEYS,
  planManualJob,
  rebuildManualAppointmentJobs,
  cancelManualAppointmentJobs,
};
