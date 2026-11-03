const fs = require('node:fs/promises');
const path = require('node:path');
const mysql = require('mysql2/promise');
const config = require('../config');
const { databaseOptions } = require('../db');

async function migrate() {
  const connection = await mysql.createConnection(databaseOptions({ multipleStatements: true }));
  try {
    await connection.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      migration VARCHAR(255) NOT NULL PRIMARY KEY,
      applied_at DATETIME(6) NOT NULL DEFAULT UTC_TIMESTAMP(6)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    const files = (await fs.readdir(config.migrationsDirectory)).filter((file) => file.endsWith('.sql')).sort();
    const [applied] = await connection.query('SELECT migration FROM schema_migrations');
    const appliedSet = new Set(applied.map((row) => row.migration));
    for (const file of files) {
      if (appliedSet.has(file)) continue;
      const sql = await fs.readFile(path.join(config.migrationsDirectory, file), 'utf8');
      await connection.query(sql);
      await connection.execute('INSERT INTO schema_migrations (migration) VALUES (?)', [file]);
      console.log(`Applied migration ${file}`);
    }
  } finally {
    await connection.end();
  }
}

module.exports = { migrate };
