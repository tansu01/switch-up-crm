const express = require('express');
const { DateTime } = require('luxon');
const { getPool } = require('../db');
const config = require('../config');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const days = Math.min(90, Math.max(1, Number.parseInt(req.query.days || '7', 10) || 7));
    const now = DateTime.utc();
    const end = now.plus({ days }).toSQL({ includeOffset: false });
    const [totals] = await getPool().query(`SELECT
      COUNT(*) AS total_clients,
      SUM(is_legacy = 0) AS current_clients,
      SUM(is_legacy = 1) AS legacy_clients
      FROM clients WHERE archived_at IS NULL`);
    const [appointments] = await getPool().execute(`SELECT a.id, a.appointment_type, a.starts_at,
      c.id AS client_id, c.first_name, c.last_name, c.full_name_original
      FROM appointments a JOIN clients c ON c.id = a.client_id
      WHERE a.booking_state = 'scheduled' AND a.starts_at >= UTC_TIMESTAMP(6) AND a.starts_at < ?
      ORDER BY a.starts_at ASC LIMIT 10`, [end]);
    const [followUps] = await getPool().query(`SELECT f.id, f.action, f.due_at, c.id AS client_id,
      c.first_name, c.last_name, c.full_name_original
      FROM follow_ups f JOIN clients c ON c.id = f.client_id
      WHERE f.state = 'open' ORDER BY f.due_at ASC LIMIT 8`);
    const [failures] = await getPool().query(`SELECT
      (SELECT COUNT(*) FROM sync_issues WHERE resolved_at IS NULL) AS sync_issues,
      (SELECT COUNT(*) FROM message_jobs WHERE state IN ('failed', 'delivery_unknown')) AS message_failures`);
    return res.render('dashboard', { title: 'Dashboard', totals: totals[0], appointments, followUps, failures: failures[0], days });
  } catch (error) { return next(error); }
});

module.exports = router;
