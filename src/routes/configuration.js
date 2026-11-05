const express = require('express');
const { getPool, withTransaction } = require('../db');
const { requireCsrf } = require('../lib/sessions');
const { text, positiveInteger } = require('../lib/validation');
const { rebuildFutureManualAppointmentJobs } = require('../lib/message-jobs');
const {
  PLACEHOLDERS, APPOINTMENT_TYPES, CHANNELS, TRIGGERS, TIMINGS,
  invalidPlaceholders, smsMetrics, validateRule, timingLabel,
} = require('../lib/automations');
const config = require('../config');

const router = express.Router();

async function configurationData() {
  const [rules] = await getPool().query(`SELECT r.*,t.name AS template_name
    FROM automation_rules r JOIN message_templates t ON t.id=r.template_id ORDER BY r.id`);
  const [templates] = await getPool().query('SELECT * FROM message_templates ORDER BY channel,name');
  const [syncRuns] = await getPool().query('SELECT * FROM sync_runs ORDER BY started_at DESC LIMIT 10');
  const [settingRows] = await getPool().query(`SELECT setting_key,setting_value FROM app_settings
    WHERE setting_key IN ('calendly_baseline_completed_at','calendly_intro_event_type_uri','calendly_sync_interval_minutes','email_signature')`);
  const settings = Object.fromEntries(settingRows.map((row) => [row.setting_key, row.setting_value]));
  const [issues] = await getPool().query(`SELECT issue_type,created_at FROM sync_issues
    WHERE integration='calendly' AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 10`);
  const [importBatches] = await getPool().query('SELECT * FROM import_batches ORDER BY created_at DESC LIMIT 10');
  return {
    title: 'Configuration', rules, templates, syncRuns, issues, importBatches, settings,
    integrations: config.integrations, placeholders: PLACEHOLDERS, appointmentTypes: APPOINTMENT_TYPES,
    channels: CHANNELS, triggers: TRIGGERS, timings: TIMINGS, timingLabel,
  };
}

router.get('/', async (req, res, next) => {
  try { return res.render('configuration', await configurationData()); }
  catch (error) { return next(error); }
});

router.post('/signature', requireCsrf, async (req, res, next) => {
  try {
    const signature = text(req.body.email_signature, 5000);
    const invalid = invalidPlaceholders(signature);
    if (invalid.length) return res.redirect(`/configuration?notice=${encodeURIComponent(`Unknown signature placeholder: ${invalid.join(', ')}`)}&noticeType=error#email-signature`);
    await getPool().execute(`INSERT INTO app_settings (setting_key,setting_value) VALUES ('email_signature',?)
      ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value)`, [signature]);
    return res.redirect(`/configuration?notice=${encodeURIComponent('Email signature saved')}#email-signature`);
  } catch (error) { return next(error); }
});

router.post('/templates/:id', requireCsrf, async (req, res, next) => {
  try {
    const id = positiveInteger(req.params.id); if (!id) return res.sendStatus(404);
    const [[existing]] = await getPool().execute('SELECT * FROM message_templates WHERE id=? LIMIT 1', [id]);
    if (!existing) return res.sendStatus(404);
    const name = text(req.body.name, 160); const subject = text(req.body.subject_template, 500);
    const body = text(req.body.body_template, existing.channel === 'sms' ? 1000 : 20000);
    if (!name || !body || (existing.channel === 'email' && !subject)) {
      return res.redirect(`/configuration?notice=${encodeURIComponent('Template name, body and email subject are required')}&noticeType=error#template-${id}`);
    }
    const invalid = invalidPlaceholders(subject, body);
    if (invalid.length) return res.redirect(`/configuration?notice=${encodeURIComponent(`Unknown placeholder: ${invalid.join(', ')}`)}&noticeType=error#template-${id}`);
    if (existing.channel === 'sms' && !smsMetrics(body).valid) {
      return res.redirect(`/configuration?notice=${encodeURIComponent('SMS templates are limited to three message segments')}&noticeType=error#template-${id}`);
    }
    await withTransaction(async (connection) => {
      await connection.execute(`UPDATE message_templates SET name=?,subject_template=?,body_template=?,active=? WHERE id=?`,
        [name, existing.channel === 'email' ? subject : null, body, req.body.active ? 1 : 0, id]);
      await rebuildFutureManualAppointmentJobs(connection);
    });
    return res.redirect(`/configuration?notice=${encodeURIComponent('Template saved; future manual appointment jobs rebuilt')}#template-${id}`);
  } catch (error) { return next(error); }
});

router.post('/rules/:id', requireCsrf, async (req, res, next) => {
  try {
    const id = positiveInteger(req.params.id); if (!id) return res.sendStatus(404);
    const name = text(req.body.name, 160); const appointmentType = String(req.body.appointment_type || '');
    const triggerType = String(req.body.trigger_type || ''); const channel = String(req.body.channel || '');
    const offsetMinutes = Number(req.body.offset_minutes); const templateId = positiveInteger(req.body.template_id);
    const validationError = validateRule({ appointmentType, triggerType, offsetMinutes, channel });
    if (!name || !templateId || validationError) return res.redirect(`/configuration?notice=${encodeURIComponent(validationError || 'Complete all rule fields')}&noticeType=error#rule-${id}`);
    if (triggerType === 'booking_captured' && req.body.enabled) {
      return res.redirect(`/configuration?notice=${encodeURIComponent('Calendly confirmations remain handled by Calendly')}&noticeType=error#rule-${id}`);
    }
    await withTransaction(async (connection) => {
      const [[template]] = await connection.execute('SELECT channel FROM message_templates WHERE id=? LIMIT 1', [templateId]);
      if (!template || template.channel !== channel) throw Object.assign(new Error('Choose a template matching the rule channel.'), { status: 422 });
      const [duplicates] = await connection.execute(`SELECT id FROM automation_rules WHERE id<>? AND appointment_type=?
        AND trigger_type=? AND offset_minutes=? AND channel=? LIMIT 1`, [id, appointmentType, triggerType, offsetMinutes, channel]);
      if (duplicates.length) throw Object.assign(new Error('A rule already exists for this appointment type, trigger, timing and channel.'), { status: 422 });
      await connection.execute(`UPDATE automation_rules SET name=?,enabled=?,appointment_type=?,trigger_type=?,offset_minutes=?,channel=?,template_id=? WHERE id=?`,
        [name, req.body.enabled ? 1 : 0, appointmentType, triggerType, offsetMinutes, channel, templateId, id]);
      await rebuildFutureManualAppointmentJobs(connection);
    });
    return res.redirect(`/configuration?notice=${encodeURIComponent('Automation rule saved; future manual appointment jobs rebuilt')}#rule-${id}`);
  } catch (error) {
    if (error.status === 422 || error.code === 'ER_DUP_ENTRY') return res.redirect(`/configuration?notice=${encodeURIComponent(error.message || 'A duplicate rule already exists')}&noticeType=error#rule-${req.params.id}`);
    return next(error);
  }
});

module.exports = router;
