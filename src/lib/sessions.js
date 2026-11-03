const crypto = require('node:crypto');
const config = require('../config');
const { getPool } = require('../db');
const { utcSql } = require('./time');

const COOKIE_NAME = 'switchup_session';

function hash(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map((item) => {
    const index = item.indexOf('=');
    if (index < 0) return ['', ''];
    return [item.slice(0, index).trim(), decodeURIComponent(item.slice(index + 1).trim())];
  }).filter(([key]) => key));
}

function cookieOptions(expires) {
  return {
    httpOnly: true,
    secure: config.environment === 'production',
    sameSite: 'strict',
    path: '/',
    expires,
  };
}

async function createSession(req, res, adminId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrfToken = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + config.sessionTtlHours * 60 * 60 * 1000);
  const ipHash = req.ip ? hash(req.ip) : null;
  await getPool().execute(
    `INSERT INTO admin_sessions
      (token_hash, admin_id, csrf_token, expires_at, ip_hash, user_agent)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [hash(token), adminId, csrfToken, utcSql(expires), ipHash, String(req.get('user-agent') || '').slice(0, 500) || null],
  );
  res.cookie(COOKIE_NAME, token, cookieOptions(expires));
}

async function destroySession(req, res) {
  const token = parseCookies(req.get('cookie'))[COOKIE_NAME];
  if (token) await getPool().execute('DELETE FROM admin_sessions WHERE token_hash = ?', [hash(token)]);
  res.clearCookie(COOKIE_NAME, cookieOptions(new Date(0)));
}

async function sessionMiddleware(req, res, next) {
  try {
    const token = parseCookies(req.get('cookie'))[COOKIE_NAME];
    if (!token) return next();
    const [rows] = await getPool().execute(
      `SELECT s.csrf_token, s.expires_at, a.id, a.email, a.display_name
       FROM admin_sessions s
       JOIN admins a ON a.id = s.admin_id AND a.active = 1
       WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP(6)
       LIMIT 1`,
      [hash(token)],
    );
    if (!rows.length) {
      res.clearCookie(COOKIE_NAME, cookieOptions(new Date(0)));
      return next();
    }
    req.admin = { id: rows[0].id, email: rows[0].email, displayName: rows[0].display_name };
    req.csrfToken = rows[0].csrf_token;
    res.locals.admin = req.admin;
    res.locals.csrfToken = req.csrfToken;
    await getPool().execute('UPDATE admin_sessions SET last_seen_at = UTC_TIMESTAMP(6) WHERE token_hash = ?', [hash(token)]);
    return next();
  } catch (error) {
    return next(error);
  }
}

function requireAuth(req, res, next) {
  if (!req.admin) return res.redirect(`/login?returnTo=${encodeURIComponent(req.originalUrl)}`);
  return next();
}

function requireCsrf(req, res, next) {
  const supplied = String(req.body?._csrf || req.get('x-csrf-token') || '');
  if (!req.csrfToken || supplied.length !== req.csrfToken.length || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(req.csrfToken))) {
    return res.status(403).render('error', { title: 'Request expired', message: 'Please return to the previous page and try again.' });
  }
  return next();
}

module.exports = { createSession, destroySession, sessionMiddleware, requireAuth, requireCsrf };
