const { DateTime } = require('luxon');
const config = require('../config');
const { getPool } = require('../db');
const { CalendlyApi, CalendlyApiError } = require('./calendly-api');
const { mapBooking, normalizeEmail } = require('./calendly-normalize');

const LOCK_NAME = 'switch_up_calendly_sync';
const INTRO_BOOKED_STATUSES = new Set(['Legacy lead', 'New lead', 'Intro call cancelled', 'Intro call no-show', 'Follow-up required']);

function sqlValue(value) {
  if (!value) return null;
  if (value instanceof Date) return DateTime.fromJSDate(value, { zone: 'utc' }).toFormat('yyyy-LL-dd HH:mm:ss.SSS');
  return String(value).slice(0, 23);
}

function sameValue(left, right) {
  return (left ?? null) === (right ?? null);
}

function eventTypeMatches(event, eventTypeUri) {
  return event.event_type === eventTypeUri;
}

async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

function selectIntroEventType(eventTypes, configuredUri) {
  if (configuredUri) {
    const configured = eventTypes.find((eventType) => eventType.uri === configuredUri);
    if (!configured) throw new Error('CALENDLY_INTRO_EVENT_TYPE_URI is not an active event type for this account.');
    return configured;
  }
  const preferred = eventTypes.filter((eventType) => {
    const name = String(eventType.name || '').toLowerCase();
    const url = String(eventType.scheduling_url || '').toLowerCase();
    return name === 'info call from luke' || url.endsWith('/schedulecall');
  });
  if (preferred.length === 1) return preferred[0];
  if (eventTypes.length === 1) return eventTypes[0];
  throw new Error('Unable to identify one Calendly Intro Call event type. Set CALENDLY_INTRO_EVENT_TYPE_URI.');
}

async function fetchBookings(api, { baseline, now = DateTime.utc() }) {
  const user = await api.currentUser();
  const eventTypes = await api.eventTypes(user.uri);
  const introEventType = selectIntroEventType(eventTypes, config.integrations.calendlyIntroEventTypeUri);
  const minStartTime = now.minus({ days: baseline ? config.integrations.calendlyHistoryDays : 30 }).toISO();
  const maxStartTime = now.plus({ days: config.integrations.calendlyFutureDays }).toISO();
  const events = [];
  for (const status of ['active', 'canceled']) {
    events.push(...await api.scheduledEvents({ userUri: user.uri, status, minStartTime, maxStartTime }));
  }
  const bookings = [];
  const unmappedEvents = [];
  const mapped = await mapWithConcurrency(events, 2, async (event) => {
    if (!eventTypeMatches(event, introEventType.uri)) {
      unmappedEvents.push(event);
      return [];
    }
    const invitees = await api.invitees(event.uri);
    return invitees.map((invitee) => mapBooking(event, invitee, introEventType.uri, baseline));
  });
  bookings.push(...mapped.flat());
  return {
    user,
    organizationUri: config.integrations.calendlyOrganizationUri || user.current_organization || '',
    introEventType,
    bookings,
    unmappedEvents,
    revalidationFailures: [],
    window: { minStartTime, maxStartTime },
  };
}

async function refreshStoredAppointments(api, connection, fetched, baseline) {
  if (baseline) return;
  const seen = new Set(fetched.bookings.map((booking) => booking.inviteeUri));
  const [stored] = await connection.query(`SELECT calendly_event_uri,calendly_invitee_uri
    FROM appointments WHERE booking_source='calendly' AND booking_state='scheduled'
      AND starts_at >= UTC_TIMESTAMP(6) - INTERVAL 1 DAY
      AND calendly_event_uri IS NOT NULL AND calendly_invitee_uri IS NOT NULL`);
  for (const appointment of stored) {
    if (seen.has(appointment.calendly_invitee_uri)) continue;
    try {
      const [event, invitee] = await Promise.all([
        api.scheduledEvent(appointment.calendly_event_uri),
        api.invitee(appointment.calendly_invitee_uri),
      ]);
      if (eventTypeMatches(event, fetched.introEventType.uri)) {
        const booking = mapBooking(event, invitee, fetched.introEventType.uri, false);
        fetched.bookings.push(booking);
        seen.add(booking.inviteeUri);
      }
    } catch (error) {
      fetched.revalidationFailures.push({
        inviteeUri: appointment.calendly_invitee_uri,
        status: error instanceof CalendlyApiError ? error.status : null,
        reason: error instanceof CalendlyApiError && error.status === 404 ? 'not_found' : 'api_error',
      });
    }
  }
}

async function addIssue(connection, runId, externalReference, issueType, details) {
  await connection.execute(`INSERT INTO sync_issues
    (sync_run_id,integration,external_reference,issue_type,details)
    VALUES (?,'calendly',?,?,?)`, [runId, externalReference, issueType, JSON.stringify(details || {})]);
}

async function findClient(connection, booking) {
  const [identity] = await connection.execute(`SELECT client_id FROM client_source_identities
    WHERE source_system = 'calendly_invitee' AND external_contact_id = ? LIMIT 1`, [booking.inviteeUri]);
  if (identity.length) return { clientId: identity[0].client_id, match: 'invitee_identity' };
  if (!booking.email) return { clientId: null, match: 'none' };
  const [emailMatches] = await connection.execute(`SELECT DISTINCT c.id
    FROM clients c LEFT JOIN client_contacts cc ON cc.client_id = c.id AND cc.contact_type = 'email'
    WHERE LOWER(TRIM(c.primary_email)) = ? OR cc.normalized_value = ?`, [booking.email, booking.email]);
  if (emailMatches.length === 1) return { clientId: emailMatches[0].id, match: 'email' };
  if (emailMatches.length > 1) return { clientId: null, match: 'ambiguous_email', candidates: emailMatches.length };
  return { clientId: null, match: 'none' };
}

function classifyNewCalendlyClient(booking, { baseline, now }) {
  const isUpcoming = booking.bookingState === 'scheduled'
    && DateTime.fromSQL(booking.startsAt, { zone: 'utc' }) > now;
  const isHistoricalBaseline = Boolean(baseline) && !isUpcoming;
  return {
    status: isHistoricalBaseline ? 'Legacy lead' : (isUpcoming ? 'Intro call booked' : 'New lead'),
    priority: isHistoricalBaseline ? 'low' : 'normal',
    isLegacy: isHistoricalBaseline ? 1 : 0,
    originalCreatedAt: booking.bookedAt || null,
  };
}

function statusAfterCalendlyReconciliation(currentStatus, { hasUpcoming, sawCancellation }) {
  if (hasUpcoming && INTRO_BOOKED_STATUSES.has(currentStatus)) return 'Intro call booked';
  if (!hasUpcoming && sawCancellation && currentStatus === 'Intro call booked') return 'Intro call cancelled';
  return currentStatus;
}

async function reconcileCancelledClientStatus(connection, clientId) {
  const [rows] = await connection.execute('SELECT status FROM clients WHERE id=? LIMIT 1 FOR UPDATE', [clientId]);
  if (!rows.length) return;
  const [[upcoming]] = await connection.execute(`SELECT COUNT(*) AS count FROM appointments
    WHERE client_id=? AND appointment_type='intro_call' AND booking_state='scheduled'
      AND starts_at >= UTC_TIMESTAMP(6)`, [clientId]);
  const currentStatus = rows[0].status;
  const nextStatus = statusAfterCalendlyReconciliation(currentStatus, {
    hasUpcoming: Number(upcoming.count) > 0,
    sawCancellation: true,
  });
  if (nextStatus === currentStatus) return;
  await connection.execute('UPDATE clients SET status=? WHERE id=?', [nextStatus, clientId]);
  await connection.execute(`INSERT INTO client_status_history
    (client_id,previous_status,new_status,origin,notes)
    VALUES (?,?,?,'system','Calendly intro call cancelled with no other upcoming intro call')`,
  [clientId, currentStatus, nextStatus]);
}

async function createClient(connection, booking, now, baseline) {
  const classification = classifyNewCalendlyClient(booking, { baseline, now });
  const [result] = await connection.execute(`INSERT INTO clients
    (first_name,last_name,full_name_original,primary_email,primary_phone,issue_summary,source,priority,status,is_legacy,email_preference,sms_preference,original_created_at)
    VALUES (?,?,?,?,?,?,'calendly',?,?,?,'unknown','unknown',?)`, [
    booking.firstName, booking.lastName, booking.fullNameOriginal, booking.email,
    booking.phoneNormalized || booking.phoneOriginal, booking.issueAnswer,
    classification.priority, classification.status, classification.isLegacy, classification.originalCreatedAt,
  ]);
  await connection.execute(`INSERT INTO client_status_history
    (client_id,new_status,origin,notes) VALUES (?,?,'system',?)`, [
    result.insertId,
    classification.status,
    classification.isLegacy ? 'Created as a historical lead from the Calendly baseline' : 'Created from Calendly booking',
  ]);
  return { clientId: result.insertId, created: true };
}

async function updateClient(connection, clientId, booking, { baseline, now }) {
  const [rows] = await connection.execute('SELECT * FROM clients WHERE id = ? FOR UPDATE', [clientId]);
  if (!rows.length) throw new Error('Matched Calendly client no longer exists.');
  const client = rows[0];
  const isUpcoming = booking.bookingState === 'scheduled'
    && DateTime.fromSQL(booking.startsAt, { zone: 'utc' }) > now;
  const promote = !baseline && booking.bookingState === 'scheduled' && client.is_legacy;
  const nextStatus = isUpcoming && INTRO_BOOKED_STATUSES.has(client.status) ? 'Intro call booked' : client.status;
  await connection.execute(`UPDATE clients SET
    first_name=COALESCE(first_name,?), last_name=COALESCE(last_name,?),
    full_name_original=COALESCE(full_name_original,?), primary_email=COALESCE(primary_email,?),
    primary_phone=COALESCE(primary_phone,?), issue_summary=COALESCE(issue_summary,?),
    original_created_at=COALESCE(original_created_at,?),
    priority=CASE WHEN ? THEN 'normal' ELSE priority END,
    is_legacy=CASE WHEN ? THEN 0 ELSE is_legacy END,
    status=? WHERE id=?`, [
    booking.firstName, booking.lastName, booking.fullNameOriginal, booking.email,
    booking.phoneNormalized || booking.phoneOriginal, booking.issueAnswer, booking.bookedAt,
    promote ? 1 : 0, promote ? 1 : 0, nextStatus, clientId,
  ]);
  if (nextStatus !== client.status) {
    await connection.execute(`INSERT INTO client_status_history
      (client_id,previous_status,new_status,origin,notes) VALUES (?,?,?,'system','Calendly intro call booked')`,
    [clientId, client.status, nextStatus]);
  }
  return { clientId, created: false };
}

async function ensureClientLinks(connection, clientId, booking) {
  await connection.execute(`INSERT IGNORE INTO client_source_identities
    (client_id,source_system,external_contact_id,raw_metadata) VALUES (?,'calendly_invitee',?,?)`,
  [clientId, booking.inviteeUri, JSON.stringify({ event_uri: booking.eventUri })]);
  if (booking.email) {
    await connection.execute(`INSERT INTO client_contacts
      (client_id,contact_type,original_value,normalized_value,is_primary,is_valid,permission_state)
      SELECT ?,'email',?,?,(primary_email IS NULL OR LOWER(TRIM(primary_email)) = ?),1,'unknown'
      FROM clients WHERE id=? AND NOT EXISTS (
        SELECT 1 FROM client_contacts WHERE client_id=? AND contact_type='email' AND normalized_value=?
      )`, [clientId, booking.email, booking.email, booking.email, clientId, clientId, booking.email]);
  }
  if (booking.phoneOriginal) {
    await connection.execute(`INSERT INTO client_contacts
      (client_id,contact_type,original_value,normalized_value,is_primary,is_valid,permission_state)
      SELECT ?,'phone',?,?,(primary_phone IS NULL OR primary_phone IN (?,?)),?,'unknown'
      FROM clients WHERE id=? AND NOT EXISTS (
        SELECT 1 FROM client_contacts WHERE client_id=? AND contact_type='phone'
          AND (normalized_value=? OR original_value=?)
      )`, [clientId, booking.phoneOriginal, booking.phoneNormalized, booking.phoneOriginal,
      booking.phoneNormalized, booking.phoneNormalized ? 1 : 0, clientId, clientId,
      booking.phoneNormalized, booking.phoneOriginal]);
  }
}

async function upsertAppointment(connection, clientId, booking, baseline) {
  const [rows] = await connection.execute('SELECT * FROM appointments WHERE calendly_invitee_uri = ? LIMIT 1 FOR UPDATE', [booking.inviteeUri]);
  if (!rows.length) {
    const [result] = await connection.execute(`INSERT INTO appointments
      (client_id,appointment_type,booking_source,booked_at,starts_at,ends_at,invitee_timezone,
       booking_state,attendance_outcome,meeting_link,issue_answer,calendly_event_uri,
       calendly_invitee_uri,calendly_event_type_uri,calendly_cancel_url,
       calendly_reschedule_url,calendly_payload)
      VALUES (?,'intro_call','calendly',?,?,?,?,?,'unknown',?,?,?,?,?,?,?,?)`, [
      clientId, booking.bookedAt, booking.startsAt, booking.endsAt, booking.inviteeTimezone,
      booking.bookingState, booking.payload.event.location?.join_url || null, booking.issueAnswer,
      booking.eventUri, booking.inviteeUri, booking.eventTypeUri, booking.cancelUrl,
      booking.rescheduleUrl, JSON.stringify(booking.payload),
    ]);
    await connection.execute(`INSERT INTO interactions
      (client_id,appointment_id,occurred_at,activity_type,notes,origin,metadata)
      VALUES (?,?,?,'appointment_created',?,'system',?)`, [
      clientId, result.insertId, booking.bookedAt || booking.startsAt,
      baseline ? 'Calendly intro call imported during initial baseline' : 'Calendly intro call captured',
      JSON.stringify({ baseline: Boolean(baseline), booking_source: 'calendly' }),
    ]);
    return { appointmentId: result.insertId, created: true, updated: false };
  }
  const existing = rows[0];
  const changed = !sameValue(existing.booking_state, booking.bookingState)
    || !sameValue(sqlValue(existing.starts_at), booking.startsAt)
    || !sameValue(sqlValue(existing.ends_at), booking.endsAt)
    || !sameValue(existing.invitee_timezone, booking.inviteeTimezone)
    || !sameValue(existing.calendly_cancel_url, booking.cancelUrl)
    || !sameValue(existing.calendly_reschedule_url, booking.rescheduleUrl);
  if (!changed) return { appointmentId: existing.id, created: false, updated: false };
  await connection.execute(`UPDATE appointments SET client_id=?,booked_at=?,starts_at=?,ends_at=?,
    invitee_timezone=?,booking_state=?,meeting_link=?,issue_answer=?,calendly_event_uri=?,
    calendly_event_type_uri=?,calendly_cancel_url=?,calendly_reschedule_url=?,calendly_payload=?
    WHERE id=?`, [clientId, booking.bookedAt, booking.startsAt, booking.endsAt,
    booking.inviteeTimezone, booking.bookingState, booking.payload.event.location?.join_url || null,
    booking.issueAnswer, booking.eventUri, booking.eventTypeUri, booking.cancelUrl,
    booking.rescheduleUrl, JSON.stringify(booking.payload), existing.id]);
  if (existing.booking_state !== booking.bookingState) {
    await connection.execute(`INSERT INTO interactions
      (client_id,appointment_id,occurred_at,activity_type,notes,origin,metadata)
      VALUES (?,?,UTC_TIMESTAMP(6),'appointment_updated',?,'system',?)`, [
      clientId, existing.id, `Calendly appointment changed to ${booking.bookingState}`,
      JSON.stringify({ previous_state: existing.booking_state, new_state: booking.bookingState }),
    ]);
  }
  if (['cancelled', 'rescheduled'].includes(booking.bookingState)) {
    await connection.execute(`UPDATE message_jobs SET state='cancelled',last_error='Appointment cancelled or rescheduled in Calendly'
      WHERE appointment_id=? AND state IN ('queued','retrying','deferred')`, [existing.id]);
  }
  return { appointmentId: existing.id, created: false, updated: true };
}

async function reconcile(connection, runId, fetched, { baseline, now }) {
  const summary = {
    seen: fetched.bookings.length,
    created: 0,
    updated: 0,
    flagged: 0,
    clientsCreated: 0,
    clientsMatched: 0,
    skippedUnmappedEvents: fetched.unmappedEvents.length,
  };
  const cancelledClientIds = new Set();
  for (const failure of fetched.revalidationFailures) {
    summary.flagged += 1;
    await addIssue(connection, runId, failure.inviteeUri, 'appointment_revalidation_failed', {
      reason: failure.reason,
      status: failure.status,
    });
  }
  const appointmentByInvitee = new Map();
  for (const booking of fetched.bookings) {
    if (!booking.startsAt || !booking.endsAt || !booking.inviteeUri) {
      summary.flagged += 1;
      await addIssue(connection, runId, booking.inviteeUri || booking.eventUri, 'invalid_booking_data', { missing_required_fields: true });
      continue;
    }
    const [existingAppointments] = await connection.execute('SELECT client_id FROM appointments WHERE calendly_invitee_uri = ? LIMIT 1', [booking.inviteeUri]);
    let clientId = existingAppointments[0]?.client_id || null;
    if (!clientId) {
      const match = await findClient(connection, booking);
      if (match.match === 'ambiguous_email') {
        summary.flagged += 1;
        await addIssue(connection, runId, booking.inviteeUri, 'ambiguous_client_match', { candidate_count: match.candidates });
        continue;
      }
      clientId = match.clientId;
    }
    let clientResult;
    if (!clientId) {
      clientResult = await createClient(connection, booking, now, baseline);
      summary.clientsCreated += 1;
    } else {
      clientResult = await updateClient(connection, clientId, booking, { baseline, now });
      summary.clientsMatched += 1;
    }
    await ensureClientLinks(connection, clientResult.clientId, booking);
    const appointment = await upsertAppointment(connection, clientResult.clientId, booking, baseline);
    if (['cancelled', 'rescheduled'].includes(booking.bookingState)) {
      cancelledClientIds.add(clientResult.clientId);
    }
    appointmentByInvitee.set(booking.inviteeUri, appointment.appointmentId);
    if (appointment.created) summary.created += 1;
    if (appointment.updated) summary.updated += 1;
  }
  for (const booking of fetched.bookings) {
    if (!booking.newInviteeUri) continue;
    const oldId = appointmentByInvitee.get(booking.inviteeUri);
    let newId = appointmentByInvitee.get(booking.newInviteeUri);
    if (!newId) {
      const [rows] = await connection.execute('SELECT id FROM appointments WHERE calendly_invitee_uri = ? LIMIT 1', [booking.newInviteeUri]);
      newId = rows[0]?.id;
    }
    if (oldId && newId && oldId !== newId) {
      await connection.execute(`UPDATE appointments SET booking_state='rescheduled',superseded_by_id=? WHERE id=?`, [newId, oldId]);
    }
  }
  for (const clientId of cancelledClientIds) {
    await reconcileCancelledClientStatus(connection, clientId);
  }
  return summary;
}

async function getSetting(connection, key) {
  const [rows] = await connection.execute('SELECT setting_value FROM app_settings WHERE setting_key=? LIMIT 1', [key]);
  return rows[0]?.setting_value || null;
}

async function setSetting(connection, key, value) {
  await connection.execute(`INSERT INTO app_settings (setting_key,setting_value) VALUES (?,?)
    ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value)`, [key, value]);
}

async function runCalendlySync({ baseline = false, dryRun = false, api = null, now = DateTime.utc() } = {}) {
  if (!baseline && !dryRun && !config.integrations.calendlyEnabled) {
    return { skipped: true, reason: 'Calendly sync is disabled.' };
  }
  const connection = await getPool().getConnection();
  let runId = null;
  let lockAcquired = false;
  try {
    const [[lock]] = await connection.query('SELECT GET_LOCK(?,0) AS acquired', [LOCK_NAME]);
    lockAcquired = Number(lock.acquired) === 1;
    if (!lockAcquired) return { skipped: true, reason: 'Another Calendly sync is already running.' };
    const baselineCompleted = await getSetting(connection, 'calendly_baseline_completed_at');
    if (!baseline && !baselineCompleted) throw new Error('Calendly baseline has not been completed. Run with --baseline first.');
    if (baseline && baselineCompleted) throw new Error('Calendly baseline is already complete.');
    if (!dryRun) {
      const [result] = await connection.execute(`INSERT INTO sync_runs (integration,state,cursor_data)
        VALUES ('calendly','running',?)`, [JSON.stringify({ baseline, dry_run: false })]);
      runId = result.insertId;
    }
    const client = api || new CalendlyApi(config.integrations.calendlyToken());
    const fetched = await fetchBookings(client, { baseline, now });
    await refreshStoredAppointments(client, connection, fetched, baseline);
    await connection.beginTransaction();
    const summary = await reconcile(connection, runId, fetched, { baseline, now });
    await setSetting(connection, 'calendly_user_uri', fetched.user.uri);
    await setSetting(connection, 'calendly_organization_uri', fetched.organizationUri);
    await setSetting(connection, 'calendly_intro_event_type_uri', fetched.introEventType.uri);
    if (baseline) await setSetting(connection, 'calendly_baseline_completed_at', now.toISO());
    if (dryRun) {
      await connection.rollback();
    } else {
      await connection.execute(`UPDATE sync_runs SET completed_at=UTC_TIMESTAMP(6),state='completed',
        records_seen=?,records_created=?,records_updated=?,records_flagged=?,cursor_data=? WHERE id=?`, [
        summary.seen, summary.created, summary.updated, summary.flagged,
        JSON.stringify({ baseline, window: fetched.window, clients_created: summary.clientsCreated,
          clients_matched: summary.clientsMatched, skipped_unmapped_events: summary.skippedUnmappedEvents }), runId,
      ]);
      await connection.commit();
    }
    return { skipped: false, baseline, dryRun, summary, eventTypeName: fetched.introEventType.name };
  } catch (error) {
    try { await connection.rollback(); } catch {}
    if (runId) {
      await connection.execute(`UPDATE sync_runs SET completed_at=UTC_TIMESTAMP(6),state='failed',error_summary=? WHERE id=?`,
      [String(error.message || error).slice(0, 1000), runId]);
    }
    throw error;
  } finally {
    if (lockAcquired) await connection.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]).catch(() => {});
    connection.release();
  }
}

module.exports = {
  runCalendlySync,
  fetchBookings,
  reconcile,
  refreshStoredAppointments,
  selectIntroEventType,
  eventTypeMatches,
  mapWithConcurrency,
  classifyNewCalendlyClient,
  statusAfterCalendlyReconciliation,
};
