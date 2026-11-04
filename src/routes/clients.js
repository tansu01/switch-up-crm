const express = require('express');
const { getPool, withTransaction } = require('../db');
const { brisbaneInputToUtc } = require('../lib/time');
const { rebuildManualAppointmentJobs, cancelManualAppointmentJobs } = require('../lib/message-jobs');
const { requireCsrf } = require('../lib/sessions');
const { STATUSES, PRIORITIES, SOURCES, text, nullable, email, choice, positiveInteger } = require('../lib/validation');

const router = express.Router();
const PAGE_SIZE = 25;

function clientName(row) {
  return [row.first_name, row.last_name].filter(Boolean).join(' ') || row.full_name_original || 'Unnamed client';
}

function paginationItems(page, pages) {
  const values = new Set([1, pages]);
  for (let number = Math.max(1, page - 2); number <= Math.min(pages, page + 2); number += 1) values.add(number);
  const sorted = [...values].sort((a, b) => a - b); const result = [];
  sorted.forEach((number, index) => { if (index && number - sorted[index - 1] > 1) result.push(null); result.push(number); });
  return result;
}

router.get('/', async (req, res, next) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page || '1', 10) || 1);
    const search = text(req.query.search, 200);
    const status = STATUSES.includes(req.query.status) ? req.query.status : '';
    const priority = PRIORITIES.includes(req.query.priority) ? req.query.priority : '';
    const source = SOURCES.includes(req.query.source) ? req.query.source : '';
    const tag = text(req.query.tag, 120).toLocaleLowerCase('en-AU');
    const legacy = ['current', 'legacy'].includes(req.query.legacy) ? req.query.legacy : '';
    const where = ['c.archived_at IS NULL']; const params = [];
    if (search) { where.push(`(c.first_name LIKE ? OR c.last_name LIKE ? OR c.primary_email LIKE ? OR c.primary_phone LIKE ? OR c.business_name LIKE ? OR c.company_name LIKE ? OR EXISTS (SELECT 1 FROM client_tags cts JOIN tags ts ON ts.id=cts.tag_id WHERE cts.client_id=c.id AND ts.name LIKE ?))`); for (let i = 0; i < 7; i += 1) params.push(`%${search}%`); }
    if (status) { where.push('c.status = ?'); params.push(status); }
    if (priority) { where.push('c.priority = ?'); params.push(priority); }
    if (source) { where.push('c.source = ?'); params.push(source); }
    if (tag) { where.push(`EXISTS (SELECT 1 FROM client_tags ctf JOIN tags tf ON tf.id=ctf.tag_id WHERE ctf.client_id=c.id AND tf.normalized_name=?)`); params.push(tag); }
    if (legacy) { where.push(`c.is_legacy = ${legacy === 'legacy' ? 1 : 0}`); }
    const [countRows] = await getPool().execute(`SELECT COUNT(*) AS total FROM clients c WHERE ${where.join(' AND ')}`, params);
    const total = Number(countRows[0].total); const pages = Math.max(1, Math.ceil(total / PAGE_SIZE)); const safePage = Math.min(page, pages);
    const [clients] = await getPool().execute(`SELECT c.*,
      (SELECT MIN(f.due_at) FROM follow_ups f WHERE f.client_id = c.id AND f.state = 'open') AS next_follow_up,
      (SELECT MIN(a.starts_at) FROM appointments a WHERE a.client_id = c.id AND a.booking_state = 'scheduled' AND a.starts_at >= UTC_TIMESTAMP(6)) AS next_appointment,
      (SELECT GROUP_CONCAT(t.name ORDER BY t.name SEPARATOR ', ') FROM client_tags ct JOIN tags t ON t.id=ct.tag_id WHERE ct.client_id=c.id) AS tag_names
      FROM clients c WHERE ${where.join(' AND ')}
      ORDER BY c.is_legacy ASC,
        CASE c.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 ELSE 4 END,
        (next_follow_up IS NULL) ASC, next_follow_up ASC, c.updated_at DESC
      LIMIT ? OFFSET ?`, [...params, PAGE_SIZE, (safePage - 1) * PAGE_SIZE]);
    const [tags] = await getPool().query('SELECT name,normalized_name FROM tags ORDER BY name');
    return res.render('client-index', { title: 'Clients', clients, clientName, filters: { search, status, priority, source, legacy, tag }, statuses: STATUSES, priorities: PRIORITIES, sources: SOURCES, tags, page: safePage, pages, pagination: paginationItems(safePage, pages), total });
  } catch (error) { return next(error); }
});

router.get('/new', (req, res) => res.render('client-form', { title: 'Add client', record: {}, statuses: STATUSES, priorities: PRIORITIES, sources: SOURCES, error: null }));

router.post('/', requireCsrf, async (req, res, next) => {
  const firstName = nullable(req.body.first_name, 120); const lastName = nullable(req.body.last_name, 120);
  const primaryEmail = email(req.body.primary_email); const primaryPhone = nullable(req.body.primary_phone, 40);
  if (!firstName && !lastName && !primaryEmail && !primaryPhone) return res.status(422).render('client-form', { title: 'Add client', record: req.body, statuses: STATUSES, priorities: PRIORITIES, sources: SOURCES, error: 'Add a name, email or phone number.' });
  try {
    const id = await withTransaction(async (connection) => {
      const status = choice(req.body.status, STATUSES, 'New lead');
      const source = choice(req.body.source, SOURCES, 'manual');
      const priority = choice(req.body.priority, PRIORITIES, source.includes('import') ? 'low' : 'normal');
      const [result] = await connection.execute(`INSERT INTO clients
        (first_name,last_name,primary_email,primary_phone,issue_summary,business_name,company_name,source,priority,status,is_legacy,email_preference,sms_preference,do_not_contact)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [firstName,lastName,primaryEmail,primaryPhone,nullable(req.body.issue_summary,10000),nullable(req.body.business_name,255),nullable(req.body.company_name,255),source,priority,status,source.includes('import') ? 1 : 0,choice(req.body.email_preference,['unknown','allowed','declined'],'unknown'),choice(req.body.sms_preference,['unknown','allowed','declined'],'unknown'),req.body.do_not_contact ? 1 : 0]);
      await connection.execute('INSERT INTO client_status_history (client_id,new_status,origin,admin_id,notes) VALUES (?,?,?,?,?)', [result.insertId,status,'admin',req.admin.id,'Client created']);
      await connection.execute(`INSERT INTO interactions (client_id,occurred_at,activity_type,notes,origin,admin_id) VALUES (?,UTC_TIMESTAMP(6),'client_created','Client added manually','admin',?)`, [result.insertId,req.admin.id]);
      return result.insertId;
    });
    return res.redirect(`/clients/${id}?notice=${encodeURIComponent('Client created')}`);
  } catch (error) { return next(error); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const id = positiveInteger(req.params.id); if (!id) return res.sendStatus(404);
    const [clients] = await getPool().execute('SELECT * FROM clients WHERE id = ? LIMIT 1', [id]); if (!clients.length) return res.sendStatus(404);
    const [appointments] = await getPool().execute('SELECT * FROM appointments WHERE client_id = ? ORDER BY starts_at DESC', [id]);
    const [messageJobs] = await getPool().execute(`SELECT appointment_id,channel,state,scheduled_for,last_error
      FROM message_jobs WHERE client_id=? ORDER BY scheduled_for`, [id]);
    const jobsByAppointment = messageJobs.reduce((result, job) => {
      (result[job.appointment_id] ||= []).push(job);
      return result;
    }, {});
    const [followUps] = await getPool().execute('SELECT * FROM follow_ups WHERE client_id = ? ORDER BY state ASC, due_at ASC', [id]);
    const [tags] = await getPool().execute(`SELECT t.name,ct.original_text,ct.source FROM client_tags ct JOIN tags t ON t.id=ct.tag_id WHERE ct.client_id=? ORDER BY t.name`, [id]);
    const [contacts] = await getPool().execute(`SELECT contact_type,original_value,normalized_value,is_primary,is_valid,permission_state FROM client_contacts WHERE client_id=? ORDER BY contact_type,is_primary DESC,id`, [id]);
    const [timeline] = await getPool().execute(`SELECT 'interaction' AS item_type,id,occurred_at AS event_at,activity_type AS label,notes,outcome,channel FROM interactions WHERE client_id = ?
      UNION ALL SELECT 'status',id,changed_at,CONCAT('Status: ',new_status),notes,NULL,NULL FROM client_status_history WHERE client_id = ?
      ORDER BY event_at DESC LIMIT 100`, [id,id]);
    return res.render('client-show', { title: clientName(clients[0]), record: clients[0], clientName, appointments, jobsByAppointment, followUps, timeline, tags, contacts, statuses: STATUSES });
  } catch (error) { return next(error); }
});

router.post('/:id/status', requireCsrf, async (req, res, next) => {
  try {
    const id = positiveInteger(req.params.id); const newStatus = choice(req.body.status, STATUSES, null); if (!id || !newStatus) return res.sendStatus(400);
    await withTransaction(async (connection) => {
      const [rows] = await connection.execute('SELECT status FROM clients WHERE id = ? FOR UPDATE', [id]); if (!rows.length) throw Object.assign(new Error('Not found'), { status: 404 });
      if (rows[0].status !== newStatus) { await connection.execute('UPDATE clients SET status = ? WHERE id = ?', [newStatus,id]); await connection.execute('INSERT INTO client_status_history (client_id,previous_status,new_status,origin,admin_id) VALUES (?,?,?,?,?)', [id,rows[0].status,newStatus,'admin',req.admin.id]); }
    });
    return res.redirect(`/clients/${id}?notice=${encodeURIComponent('Status updated')}`);
  } catch (error) { return next(error); }
});

router.post('/:id/interactions', requireCsrf, async (req, res, next) => {
  try {
    const id = positiveInteger(req.params.id); const notes = nullable(req.body.notes,10000); if (!id || !notes) return res.sendStatus(400);
    const occurredAt = brisbaneInputToUtc(req.body.occurred_at); if (!occurredAt) return res.sendStatus(400);
    await getPool().execute(`INSERT INTO interactions (client_id,occurred_at,activity_type,channel,notes,outcome,origin,admin_id) VALUES (?,?,?,?,?,?, 'admin',?)`, [id,occurredAt,choice(req.body.activity_type,['call','email','note'],'note'),choice(req.body.channel,['phone','email','internal'],null),notes,nullable(req.body.outcome,255),req.admin.id]);
    return res.redirect(`/clients/${id}?notice=${encodeURIComponent('Interaction recorded')}`);
  } catch (error) { return next(error); }
});

router.post('/:id/follow-ups', requireCsrf, async (req, res, next) => {
  try {
    const id = positiveInteger(req.params.id); const dueAt = brisbaneInputToUtc(req.body.due_at); const action = nullable(req.body.action,120); if (!id || !dueAt || !action) return res.sendStatus(400);
    await getPool().execute('INSERT INTO follow_ups (client_id,action,due_at,notes,created_by_admin_id) VALUES (?,?,?,?,?)', [id,action,dueAt,nullable(req.body.notes,10000),req.admin.id]);
    return res.redirect(`/clients/${id}?notice=${encodeURIComponent('Follow-up added')}`);
  } catch (error) { return next(error); }
});

router.post('/:id/appointments', requireCsrf, async (req, res, next) => {
  try {
    const id = positiveInteger(req.params.id); const startsAt = brisbaneInputToUtc(req.body.starts_at); const endsAt = brisbaneInputToUtc(req.body.ends_at); if (!id || !startsAt || !endsAt || endsAt <= startsAt) return res.sendStatus(400);
    await withTransaction(async (connection) => {
      const type = choice(req.body.appointment_type,['intro_call','session'],'session');
      const [result] = await connection.execute(`INSERT INTO appointments (client_id,appointment_type,booking_source,booked_at,starts_at,ends_at,invitee_timezone,booking_state,location,meeting_link,notes) VALUES (?,?, 'manual',UTC_TIMESTAMP(6),?,?, 'Australia/Brisbane','scheduled',?,?,?)`, [id,type,startsAt,endsAt,nullable(req.body.location,500),nullable(req.body.meeting_link,1000),nullable(req.body.notes,10000)]);
      await connection.execute(`INSERT INTO interactions (client_id,appointment_id,occurred_at,activity_type,notes,origin,admin_id) VALUES (?,?,UTC_TIMESTAMP(6),'appointment_created',?,'admin',?)`, [id,result.insertId,`Manual ${type === 'intro_call' ? 'intro call' : 'session'} scheduled`,req.admin.id]);
      await rebuildManualAppointmentJobs(connection, { appointmentId: result.insertId, clientId: id, startsAt });
    });
    return res.redirect(`/clients/${id}?notice=${encodeURIComponent('Appointment added; email and SMS jobs prepared with delivery disabled')}`);
  } catch (error) { return next(error); }
});

router.post('/:id/appointments/:appointmentId', requireCsrf, async (req, res, next) => {
  try {
    const id = positiveInteger(req.params.id); const appointmentId = positiveInteger(req.params.appointmentId);
    const startsAt = brisbaneInputToUtc(req.body.starts_at); const endsAt = brisbaneInputToUtc(req.body.ends_at);
    if (!id || !appointmentId || !startsAt || !endsAt || endsAt <= startsAt) return res.sendStatus(400);
    await withTransaction(async (connection) => {
      const [rows] = await connection.execute(`SELECT id FROM appointments
        WHERE id=? AND client_id=? AND booking_source='manual' LIMIT 1 FOR UPDATE`, [appointmentId, id]);
      if (!rows.length) throw Object.assign(new Error('Manual appointment not found'), { status: 404 });
      const type = choice(req.body.appointment_type,['intro_call','session'],'session');
      await connection.execute(`UPDATE appointments SET appointment_type=?,starts_at=?,ends_at=?,booking_state='scheduled',
        location=?,meeting_link=?,notes=? WHERE id=?`, [type,startsAt,endsAt,nullable(req.body.location,500),
        nullable(req.body.meeting_link,1000),nullable(req.body.notes,10000),appointmentId]);
      await connection.execute(`INSERT INTO interactions
        (client_id,appointment_id,occurred_at,activity_type,notes,origin,admin_id)
        VALUES (?,?,UTC_TIMESTAMP(6),'appointment_updated','Manual appointment updated','admin',?)`, [id,appointmentId,req.admin.id]);
      await rebuildManualAppointmentJobs(connection, { appointmentId, clientId: id, startsAt });
    });
    return res.redirect(`/clients/${id}?notice=${encodeURIComponent('Appointment updated; unsent message jobs rebuilt')}`);
  } catch (error) { return next(error); }
});

router.post('/:id/appointments/:appointmentId/cancel', requireCsrf, async (req, res, next) => {
  try {
    const id = positiveInteger(req.params.id); const appointmentId = positiveInteger(req.params.appointmentId);
    if (!id || !appointmentId) return res.sendStatus(400);
    await withTransaction(async (connection) => {
      const [rows] = await connection.execute(`SELECT id FROM appointments
        WHERE id=? AND client_id=? AND booking_source='manual' LIMIT 1 FOR UPDATE`, [appointmentId, id]);
      if (!rows.length) throw Object.assign(new Error('Manual appointment not found'), { status: 404 });
      await connection.execute("UPDATE appointments SET booking_state='cancelled' WHERE id=?", [appointmentId]);
      await cancelManualAppointmentJobs(connection, appointmentId);
      await connection.execute(`INSERT INTO interactions
        (client_id,appointment_id,occurred_at,activity_type,notes,origin,admin_id)
        VALUES (?,?,UTC_TIMESTAMP(6),'appointment_updated','Manual appointment cancelled','admin',?)`, [id,appointmentId,req.admin.id]);
    });
    return res.redirect(`/clients/${id}?notice=${encodeURIComponent('Appointment cancelled; unsent message jobs cancelled')}`);
  } catch (error) { return next(error); }
});

module.exports = router;
