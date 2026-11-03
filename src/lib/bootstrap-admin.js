const bcrypt = require('bcryptjs');
const { getPool } = require('../db');

async function bootstrapInitialAdmin() {
  const pool = getPool();
  const [[row]] = await pool.query('SELECT COUNT(*) AS total FROM admins');
  if (Number(row.total) > 0) return false;

  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = String(process.env.ADMIN_PASSWORD || '');
  const displayName = String(process.env.ADMIN_NAME || 'Switch-Up Administrator').trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('ADMIN_EMAIL must be a valid email address when creating the initial administrator.');
  }
  if (password.length < 14) {
    throw new Error('ADMIN_PASSWORD must be at least 14 characters when creating the initial administrator.');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  await pool.execute(
    'INSERT INTO admins (email, display_name, password_hash, active) VALUES (?, ?, ?, 1)',
    [email, displayName, passwordHash],
  );
  console.log('Initial administrator account created.');
  return true;
}

module.exports = { bootstrapInitialAdmin };
