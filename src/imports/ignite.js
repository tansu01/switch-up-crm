const crypto = require('node:crypto');
const fs = require('node:fs');
const { getPool } = require('../db');
const { normalizeEmail, normalizePhone, utcSqlFromIso } = require('../integrations/calendly-normalize');

const LOCK_NAME = 'switch_up_ignite_import';

function clean(value, max = 10000) {
  const result = String(value || '').trim();
  return result ? result.slice(0, max) : null;
}

function splitValues(value) {
  return String(value || '').split(/[;,\n]+/).map((item) => item.trim()).filter(Boolean);
}

function splitTags(value) {
  return String(value || '').split(/[,\n]+/).map((item) => item.trim()).filter(Boolean);
}

function normaliseTag(value) {
  return String(value || '').trim().toLocaleLowerCase('en-AU').replace(/\s+/g, ' ').slice(0, 120);
}

function mapIgniteRow(raw, sourceRowReference) {
  const emailOriginal = clean(raw.Email, 500);
  const phoneOriginal = clean(raw.Phone, 500);
  const additionalEmails = splitValues(raw['Additional Emails']).map((original) => ({ original, normalized: normalizeEmail(original) }));
  const additionalPhones = splitValues(raw['Additional Phones']).map((original) => ({ original, normalized: normalizePhone(original) }));
  const mapped = {
    sourceRowReference,
    contactId: clean(raw['Contact Id'], 255),
    firstName: clean(raw['First Name'], 120),
    lastName: clean(raw['Last Name'], 120),
    businessName: clean(raw['Business Name'], 255),
    companyName: clean(raw['Company Name'], 255),
    emailOriginal,
    email: normalizeEmail(emailOriginal),
    phoneOriginal,
    phone: normalizePhone(phoneOriginal),
    originalCreatedText: clean(raw.Created, 255),
    originalCreatedAt: utcSqlFromIso(raw.Created),
    originalLastActivityText: clean(raw['Last Activity'], 255),
    originalLastActivityAt: raw['Last Activity'] ? utcSqlFromIso(raw['Last Activity']) : null,
    tags: splitTags(raw.Tags).map((original) => ({ original, normalized: normaliseTag(original) })),
    additionalEmails,
    additionalPhones,
  };
  const reasons = [];
  if (!mapped.contactId) reasons.push('missing_contact_id');
  if (emailOriginal && !mapped.email) reasons.push('invalid_primary_email');
  if (phoneOriginal && !mapped.phone) reasons.push('invalid_primary_phone');
  if (mapped.originalCreatedText && !mapped.originalCreatedAt) reasons.push('invalid_created_timestamp');
  if (mapped.originalLastActivityText && !mapped.originalLastActivityAt) reasons.push('invalid_last_activity_timestamp');
  for (const item of additionalEmails) if (!item.normalized) reasons.push('invalid_additional_email');
  for (const item of additionalPhones) if (!item.normalized) reasons.push('invalid_additional_phone');
  if (!mapped.firstName && !mapped.lastName && !mapped.businessName && !mapped.companyName && !mapped.email && !mapped.phone) reasons.push('missing_contact_identity');
  return { mapped, reasons };
}

function classifyRows(rows) {
  const emailRows = new Map();
  const phoneRows = new Map();
  for (let index = 0; index < rows.length; index += 1) {
    const item = rows[index];
    if (item.mapped.email) {
      if (!emailRows.has(item.mapped.email)) emailRows.set(item.mapped.email, []);
      emailRows.get(item.mapped.email).push(index);
    }
    if (item.mapped.phone) {
      if (!phoneRows.has(item.mapped.phone)) phoneRows.set(item.mapped.phone, []);
      phoneRows.get(item.mapped.phone).push(index);
    }
  }
  for (const indexes of emailRows.values()) {
    if (indexes.length < 2) continue;
    indexes.slice(1).forEach((index) => rows[index].reasons.push('duplicate_email_in_batch'));
    rows[indexes[0]].warnings.push('duplicate_email_candidate');
  }
  for (const indexes of phoneRows.values()) {
    if (indexes.length < 2) continue;
    indexes.forEach((index) => rows[index].warnings.push('shared_phone_in_batch'));
  }
  return rows.map((item) => ({ ...item, state: item.reasons.length ? 'pending_review' : (item.warnings.length ? 'ready_warning' : 'ready') }));
}

function readPreparedFile(filename) {
  const document = JSON.parse(fs.readFileSync(filename, 'utf8'));
  if (!Array.isArray(document.rows)) throw new Error('Prepared Ignite import must contain a rows array.');
  return document;
}

async function insertStagingRows(connection, batchId, rows) {
  const chunkSize = 100;
  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    const chunk = rows.slice(offset, offset + chunkSize);
    const placeholders = chunk.map(() => '(?,?,?,?,?,?)').join(',');
    const values = chunk.flatMap((item) => [batchId, item.mapped.sourceRowReference, JSON.stringify(item.raw), JSON.stringify(item.mapped), item.state, [...item.reasons, ...item.warnings].join(', ') || null]);
    await connection.query(`INSERT INTO import_staging_rows
      (import_batch_id,source_row_reference,raw_data,mapped_data,state,review_notes)
      VALUES ${placeholders}`, values);
  }
}

async function stageIgniteFile(filename) {
  const document = readPreparedFile(filename);
  const mappedRows = document.rows.map((raw, index) => {
    const sourceRowReference = clean(raw.__source_row, 255) || `Sheet1!${index + 2}`;
    const mapped = mapIgniteRow(raw, sourceRowReference);
    return { raw, ...mapped, warnings: [] };
  });
  const rows = classifyRows(mappedRows);
  const summary = rows.reduce((result, row) => { result[row.state] = (result[row.state] || 0) + 1; return result; }, {});
  const batchReference = crypto.randomUUID();
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const [batch] = await connection.execute(`INSERT INTO import_batches
      (batch_reference,source_system,filename,state,total_rows,unresolved_rows)
      VALUES (?,'ignite_import',?,'staged',?,?)`, [batchReference, clean(document.filename, 500) || clean(filename, 500), rows.length, summary.pending_review || 0]);
    await insertStagingRows(connection, batch.insertId, rows);
    await connection.commit();
    return { batchReference, totalRows: rows.length, ...summary };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
}

function addToLookup(map, key, clientId) {
  if (!key) return;
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(Number(clientId));
}

async function loadLookups(connection) {
  const [identities] = await connection.query(`SELECT external_contact_id,client_id FROM client_source_identities WHERE source_system='ignite'`);
  const [clients] = await connection.query('SELECT id,primary_email,primary_phone FROM clients');
  const [contacts] = await connection.query(`SELECT client_id,contact_type,normalized_value FROM client_contacts WHERE normalized_value IS NOT NULL`);
  const [tags] = await connection.query('SELECT id,normalized_name FROM tags');
  const [clientTags] = await connection.query('SELECT client_id,tag_id FROM client_tags');
  const identity = new Map(identities.map((row) => [row.external_contact_id, Number(row.client_id)]));
  const email = new Map(); const phone = new Map();
  for (const client of clients) { addToLookup(email, normalizeEmail(client.primary_email), client.id); addToLookup(phone, normalizePhone(client.primary_phone), client.id); }
  for (const contact of contacts) addToLookup(contact.contact_type === 'email' ? email : phone, contact.normalized_value, contact.client_id);
  return {
    identity, email, phone,
    tags: new Map(tags.map((row) => [row.normalized_name, Number(row.id)])),
    contactKeys: new Set(contacts.map((row) => `${row.client_id}|${row.contact_type}|${row.normalized_value}`)),
    clientTagKeys: new Set(clientTags.map((row) => `${row.client_id}|${row.tag_id}`)),
  };
}

async function bulkValues(connection, prefix, rows, suffix = '') {
  if (!rows.length) return null;
  const width = rows[0].length;
  const placeholders = rows.map(() => `(${Array(width).fill('?').join(',')})`).join(',');
  return connection.query(`${prefix} ${placeholders} ${suffix}`, rows.flat());
}

async function updateExistingClients(connection, plans) {
  if (!plans.length) return;
  const selects = plans.map(() => `SELECT ? id,? first_name,? last_name,? primary_email,? primary_phone,
    ? business_name,? company_name,? original_created_at,? original_last_activity_at`).join(' UNION ALL ');
  const values = plans.flatMap(({ clientId, mapped }) => [clientId, mapped.firstName, mapped.lastName,
    mapped.email, mapped.phone, mapped.businessName, mapped.companyName, mapped.originalCreatedAt,
    mapped.originalLastActivityAt]);
  await connection.query(`UPDATE clients c JOIN (${selects}) v ON v.id=c.id SET
    c.first_name=COALESCE(c.first_name,v.first_name),c.last_name=COALESCE(c.last_name,v.last_name),
    c.primary_email=COALESCE(c.primary_email,v.primary_email),c.primary_phone=COALESCE(c.primary_phone,v.primary_phone),
    c.business_name=COALESCE(c.business_name,v.business_name),c.company_name=COALESCE(c.company_name,v.company_name),
    c.original_created_at=COALESCE(c.original_created_at,v.original_created_at),
    c.original_last_activity_at=COALESCE(c.original_last_activity_at,v.original_last_activity_at)`, values);
}

async function ensureChunkTags(connection, plans, lookup) {
  const missing = new Map();
  for (const plan of plans) for (const tag of plan.mapped.tags) {
    if (tag.normalized && !lookup.tags.has(tag.normalized)) missing.set(tag.normalized, tag.original.slice(0, 120));
  }
  if (!missing.size) return;
  await bulkValues(connection, 'INSERT INTO tags (normalized_name,name) VALUES',
    [...missing].map(([normalized, name]) => [normalized, name]), 'ON DUPLICATE KEY UPDATE name=VALUES(name)');
  const names = [...missing.keys()];
  const [rows] = await connection.query(`SELECT id,normalized_name FROM tags WHERE normalized_name IN (${names.map(() => '?').join(',')})`, names);
  for (const row of rows) lookup.tags.set(row.normalized_name, Number(row.id));
}

async function updateStagingRows(connection, successes, pending) {
  for (const state of ['imported', 'updated']) {
    const rows = successes.filter((item) => item.outcome === state);
    if (!rows.length) continue;
    const cases = rows.map(() => 'WHEN ? THEN ?').join(' ');
    await connection.query(`UPDATE import_staging_rows SET state=?,matched_client_id=CASE id ${cases} END
      WHERE id IN (${rows.map(() => '?').join(',')})`, [state, ...rows.flatMap((item) => [item.row.id, item.clientId]), ...rows.map((item) => item.row.id)]);
  }
  if (pending.length) {
    const cases = pending.map(() => 'WHEN ? THEN ?').join(' ');
    await connection.query(`UPDATE import_staging_rows SET state='pending_review',review_notes=CASE id ${cases} END
      WHERE id IN (${pending.map(() => '?').join(',')})`, [...pending.flatMap((item) => [item.row.id, item.reason]), ...pending.map((item) => item.row.id)]);
  }
}

async function commitChunk(connection, rows, lookup) {
  const successes = []; const pending = []; const newPlans = []; const existingPlans = [];
  const plannedPhones = new Set();
  for (const row of rows) {
    const mapped = typeof row.mapped_data === 'string' ? JSON.parse(row.mapped_data) : row.mapped_data;
    const raw = typeof row.raw_data === 'string' ? JSON.parse(row.raw_data) : row.raw_data;
    let clientId = lookup.identity.get(mapped.contactId) || null;
    if (!clientId && mapped.email) {
      const matches = [...(lookup.email.get(mapped.email) || [])];
      if (matches.length > 1) { pending.push({ row, reason: 'ambiguous_existing_email' }); continue; }
      if (matches.length === 1) clientId = matches[0];
    }
    if (!clientId && mapped.phone && ((lookup.phone.get(mapped.phone)?.size || 0) > 0 || plannedPhones.has(mapped.phone))) {
      pending.push({ row, reason: 'existing_phone_candidate_requires_review' }); continue;
    }
    const plan = { row, mapped, raw, clientId, outcome: clientId ? 'updated' : 'imported' };
    if (clientId) existingPlans.push(plan); else { newPlans.push(plan); if (mapped.phone) plannedPhones.add(mapped.phone); }
  }
  if (newPlans.length) {
    const [incrementRows] = await connection.query('SELECT @@auto_increment_increment AS value');
    const increment = Number(incrementRows[0].value || 1);
    const [result] = await bulkValues(connection, `INSERT INTO clients
      (first_name,last_name,primary_email,primary_phone,business_name,company_name,source,priority,status,is_legacy,email_preference,sms_preference,original_created_at,original_last_activity_at) VALUES`,
    newPlans.map(({ mapped }) => [mapped.firstName,mapped.lastName,mapped.email,mapped.phone,mapped.businessName,mapped.companyName,'ignite_import','low','Legacy lead',1,'unknown','unknown',mapped.originalCreatedAt,mapped.originalLastActivityAt]));
    newPlans.forEach((plan, index) => { plan.clientId = Number(result.insertId) + (index * increment); });
    await bulkValues(connection, `INSERT INTO client_status_history
      (client_id,new_status,changed_at,origin,notes) VALUES`, newPlans.map((plan) => [plan.clientId,'Legacy lead',plan.mapped.originalCreatedAt || new Date(),'system','Imported from Ignite']));
  }
  await updateExistingClients(connection, existingPlans);
  const plans = [...newPlans, ...existingPlans];
  await ensureChunkTags(connection, plans, lookup);
  await bulkValues(connection, `INSERT INTO client_source_identities
    (client_id,source_system,external_contact_id,source_row_reference,raw_metadata) VALUES`, plans.map((plan) => [
    plan.clientId,'ignite',plan.mapped.contactId,plan.mapped.sourceRowReference,JSON.stringify({
      original_created: plan.mapped.originalCreatedText,
      original_last_activity: plan.mapped.originalLastActivityText,
      original_tags: plan.raw.Tags || '',
    }),
  ]), 'ON DUPLICATE KEY UPDATE client_id=VALUES(client_id),source_row_reference=VALUES(source_row_reference),raw_metadata=VALUES(raw_metadata)');
  const contacts = [];
  for (const plan of plans) {
    const values = [
      ['email', plan.mapped.emailOriginal, plan.mapped.email, true],
      ['phone', plan.mapped.phoneOriginal, plan.mapped.phone, true],
      ...plan.mapped.additionalEmails.map((item) => ['email', item.original, item.normalized, false]),
      ...plan.mapped.additionalPhones.map((item) => ['phone', item.original, item.normalized, false]),
    ];
    for (const [type, original, normalized, primary] of values) {
      if (!original) continue;
      const key = normalized ? `${plan.clientId}|${type}|${normalized}` : `${plan.clientId}|${type}|${original}`;
      if (lookup.contactKeys.has(key)) continue;
      lookup.contactKeys.add(key);
      contacts.push([plan.clientId,type,original,normalized,primary ? 1 : 0,normalized ? 1 : 0,'unknown']);
    }
  }
  await bulkValues(connection, `INSERT INTO client_contacts
    (client_id,contact_type,original_value,normalized_value,is_primary,is_valid,permission_state) VALUES`, contacts);
  const clientTags = [];
  for (const plan of plans) for (const tag of plan.mapped.tags) {
    const tagId = lookup.tags.get(tag.normalized); if (!tagId) continue;
    const key = `${plan.clientId}|${tagId}`; if (lookup.clientTagKeys.has(key)) continue;
    lookup.clientTagKeys.add(key); clientTags.push([plan.clientId,tagId,'ignite_import',tag.original.slice(0,255)]);
  }
  await bulkValues(connection, `INSERT INTO client_tags (client_id,tag_id,source,original_text) VALUES`, clientTags,
    'ON DUPLICATE KEY UPDATE original_text=VALUES(original_text)');
  for (const plan of plans) {
    lookup.identity.set(plan.mapped.contactId, plan.clientId); addToLookup(lookup.email, plan.mapped.email, plan.clientId); addToLookup(lookup.phone, plan.mapped.phone, plan.clientId);
    successes.push(plan);
  }
  await updateStagingRows(connection, successes, pending);
}

async function ensureContact(connection, clientId, type, original, normalized, primary) {
  if (!original) return;
  await connection.execute(`INSERT INTO client_contacts
    (client_id,contact_type,original_value,normalized_value,is_primary,is_valid,permission_state)
    SELECT ?,?,?,?,?,?,'unknown' FROM DUAL WHERE NOT EXISTS (
      SELECT 1 FROM client_contacts WHERE client_id=? AND contact_type=? AND (normalized_value=? OR (normalized_value IS NULL AND original_value=?))
    )`, [clientId, type, original, normalized, primary ? 1 : 0, normalized ? 1 : 0, clientId, type, normalized, original]);
}

async function ensureTags(connection, clientId, mapped, tagLookup) {
  for (const tag of mapped.tags) {
    if (!tag.normalized) continue;
    let tagId = tagLookup.get(tag.normalized);
    if (!tagId) {
      const [result] = await connection.execute(`INSERT INTO tags (name,normalized_name) VALUES (?,?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id),name=VALUES(name)`, [tag.original.slice(0, 120), tag.normalized]);
      tagId = Number(result.insertId); tagLookup.set(tag.normalized, tagId);
    }
    await connection.execute(`INSERT INTO client_tags (client_id,tag_id,source,original_text)
      VALUES (?,?,'ignite_import',?) ON DUPLICATE KEY UPDATE original_text=VALUES(original_text)`, [clientId, tagId, tag.original.slice(0, 255)]);
  }
}

async function linkImportedData(connection, clientId, mapped, raw, lookup) {
  await connection.execute(`INSERT INTO client_source_identities
    (client_id,source_system,external_contact_id,source_row_reference,raw_metadata)
    VALUES (?,'ignite',?,?,?) ON DUPLICATE KEY UPDATE client_id=VALUES(client_id),source_row_reference=VALUES(source_row_reference),raw_metadata=VALUES(raw_metadata)`,
  [clientId, mapped.contactId, mapped.sourceRowReference, JSON.stringify({ original_created: mapped.originalCreatedText, original_last_activity: mapped.originalLastActivityText, original_tags: raw.Tags || '' })]);
  await ensureContact(connection, clientId, 'email', mapped.emailOriginal, mapped.email, true);
  await ensureContact(connection, clientId, 'phone', mapped.phoneOriginal, mapped.phone, true);
  for (const contact of mapped.additionalEmails) await ensureContact(connection, clientId, 'email', contact.original, contact.normalized, false);
  for (const contact of mapped.additionalPhones) await ensureContact(connection, clientId, 'phone', contact.original, contact.normalized, false);
  await ensureTags(connection, clientId, mapped, lookup.tags);
  lookup.identity.set(mapped.contactId, clientId); addToLookup(lookup.email, mapped.email, clientId); addToLookup(lookup.phone, mapped.phone, clientId);
}

async function commitRow(connection, row, lookup) {
  const mapped = typeof row.mapped_data === 'string' ? JSON.parse(row.mapped_data) : row.mapped_data;
  const raw = typeof row.raw_data === 'string' ? JSON.parse(row.raw_data) : row.raw_data;
  let clientId = lookup.identity.get(mapped.contactId) || null;
  let outcome = clientId ? 'updated' : null;
  if (!clientId && mapped.email) {
    const matches = [...(lookup.email.get(mapped.email) || [])];
    if (matches.length > 1) return { state: 'pending_review', reason: 'ambiguous_existing_email' };
    if (matches.length === 1) { clientId = matches[0]; outcome = 'updated'; }
  }
  if (!clientId && mapped.phone && (lookup.phone.get(mapped.phone)?.size || 0) > 0) return { state: 'pending_review', reason: 'existing_phone_candidate_requires_review' };
  if (!clientId) {
    const [result] = await connection.execute(`INSERT INTO clients
      (first_name,last_name,primary_email,primary_phone,business_name,company_name,source,priority,status,is_legacy,email_preference,sms_preference,original_created_at,original_last_activity_at)
      VALUES (?,?,?,?,?,?,'ignite_import','low','Legacy lead',1,'unknown','unknown',?,?)`, [mapped.firstName, mapped.lastName, mapped.email, mapped.phone, mapped.businessName, mapped.companyName, mapped.originalCreatedAt, mapped.originalLastActivityAt]);
    clientId = Number(result.insertId); outcome = 'imported';
    await connection.execute(`INSERT INTO client_status_history
      (client_id,new_status,changed_at,origin,notes) VALUES (?,'Legacy lead',COALESCE(?,UTC_TIMESTAMP(6)),'system','Imported from Ignite')`, [clientId, mapped.originalCreatedAt]);
  } else {
    await connection.execute(`UPDATE clients SET first_name=COALESCE(first_name,?),last_name=COALESCE(last_name,?),primary_email=COALESCE(primary_email,?),primary_phone=COALESCE(primary_phone,?),business_name=COALESCE(business_name,?),company_name=COALESCE(company_name,?),original_created_at=COALESCE(original_created_at,?),original_last_activity_at=COALESCE(original_last_activity_at,?) WHERE id=?`, [mapped.firstName, mapped.lastName, mapped.email, mapped.phone, mapped.businessName, mapped.companyName, mapped.originalCreatedAt, mapped.originalLastActivityAt, clientId]);
  }
  await linkImportedData(connection, clientId, mapped, raw, lookup);
  return { state: outcome, clientId };
}

async function batchCounts(connection, batchId) {
  const [rows] = await connection.execute(`SELECT state,COUNT(*) AS count FROM import_staging_rows
    WHERE import_batch_id=? GROUP BY state`, [batchId]);
  const states = Object.fromEntries(rows.map((row) => [row.state, Number(row.count)]));
  return {
    imported: states.imported || 0,
    updated: states.updated || 0,
    skipped: states.skipped || 0,
    unresolved: states.pending_review || 0,
    remaining: (states.ready || 0) + (states.ready_warning || 0),
  };
}

async function commitIgniteBatch(batchReference, { chunkSize = 100, onProgress = null } = {}) {
  const connection = await getPool().getConnection(); let lockAcquired = false;
  try {
    const [[lock]] = await connection.query('SELECT GET_LOCK(?,0) AS acquired', [LOCK_NAME]); lockAcquired = Number(lock.acquired) === 1;
    if (!lockAcquired) throw new Error('Another Ignite import is already running.');
    const [batches] = await connection.execute(`SELECT * FROM import_batches WHERE batch_reference=? AND source_system='ignite_import'`, [batchReference]);
    if (!batches.length) throw new Error('Ignite import batch not found.');
    if (batches[0].state === 'committed') return { batchReference, ...(await batchCounts(connection, batches[0].id)), alreadyCommitted: true };
    await connection.execute(`UPDATE import_batches SET state='importing' WHERE id=?`, [batches[0].id]);
    const lookup = await loadLookups(connection);
    let processedThisRun = 0;
    while (true) {
      const [rows] = await connection.execute(`SELECT * FROM import_staging_rows
        WHERE import_batch_id=? AND state IN ('ready','ready_warning') ORDER BY id LIMIT ?`, [batches[0].id, Math.max(1, Math.min(250, chunkSize))]);
      if (!rows.length) break;
      await connection.beginTransaction();
      try {
        await commitChunk(connection, rows, lookup);
        await connection.commit();
        processedThisRun += rows.length;
        if (onProgress) onProgress(processedThisRun);
      } catch (error) {
        await connection.rollback();
        throw error;
      }
    }
    const counts = await batchCounts(connection, batches[0].id);
    await connection.execute(`UPDATE import_batches SET state='committed',imported_rows=?,updated_rows=?,
      skipped_rows=?,unresolved_rows=?,committed_at=UTC_TIMESTAMP(6) WHERE id=?`, [
      counts.imported, counts.updated, counts.skipped, counts.unresolved, batches[0].id,
    ]);
    return { batchReference, ...counts, processedThisRun };
  } catch (error) { try { await connection.rollback(); } catch {} throw error; }
  finally { if (lockAcquired) await connection.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]).catch(() => {}); connection.release(); }
}

module.exports = { mapIgniteRow, classifyRows, stageIgniteFile, commitIgniteBatch, normaliseTag, splitTags };
