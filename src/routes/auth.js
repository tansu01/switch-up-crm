const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const { getPool } = require('../db');
const { createSession, destroySession, requireAuth, requireCsrf } = require('../lib/sessions');

const router = express.Router();
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });

router.get('/login', (req, res) => {
  if (req.admin) return res.redirect('/');
  return res.render('login', { title: 'Sign in', error: null, returnTo: req.query.returnTo || '/' });
});

router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const [rows] = await getPool().execute('SELECT id, password_hash FROM admins WHERE email = ? AND active = 1 LIMIT 1', [email]);
    const valid = rows.length && await bcrypt.compare(password, rows[0].password_hash);
    if (!valid) return res.status(401).render('login', { title: 'Sign in', error: 'Email or password is incorrect.', returnTo: req.body.returnTo || '/' });
    await createSession(req, res, rows[0].id);
    await getPool().execute('UPDATE admins SET last_login_at = UTC_TIMESTAMP(6) WHERE id = ?', [rows[0].id]);
    const returnTo = String(req.body.returnTo || '/');
    return res.redirect(returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/');
  } catch (error) { return next(error); }
});

router.post('/logout', requireAuth, requireCsrf, async (req, res, next) => {
  try { await destroySession(req, res); return res.redirect('/login'); } catch (error) { return next(error); }
});

module.exports = router;
