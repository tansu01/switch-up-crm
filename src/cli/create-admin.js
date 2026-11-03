const bcrypt = require('bcryptjs');
const { migrate } = require('../lib/migrations');
const { getPool } = require('../db');

async function main() {
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = String(process.env.ADMIN_PASSWORD || '');
  const displayName = String(process.env.ADMIN_NAME || 'Switch-Up Administrator').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('ADMIN_EMAIL must be a valid email address.');
  if (password.length < 14) throw new Error('ADMIN_PASSWORD must be at least 14 characters.');
  await migrate();
  const passwordHash = await bcrypt.hash(password, 12);
  await getPool().execute(`INSERT INTO admins (email,display_name,password_hash,active) VALUES (?,?,?,1)
    ON DUPLICATE KEY UPDATE display_name=VALUES(display_name),password_hash=VALUES(password_hash),active=1`, [email,displayName,passwordHash]);
  console.log('Administrator account created or updated.');
  await getPool().end();
}

main().catch((error) => { console.error(`Admin setup failed: ${error.message}`); process.exitCode = 1; });
