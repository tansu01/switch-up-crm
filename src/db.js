const mysql = require('mysql2/promise');
const config = require('./config');

let pool;

function databaseOptions(extra = {}) {
  return {
    host: config.database.host(),
    port: config.database.port,
    database: config.database.name(),
    user: config.database.user(),
    password: config.database.password(),
    charset: 'utf8mb4',
    timezone: 'Z',
    ssl: config.database.ssl ? { minVersion: 'TLSv1.2' } : undefined,
    ...extra,
  };
}

function getPool() {
  if (!pool) {
    pool = mysql.createPool(databaseOptions({
      connectionLimit: 8,
      waitForConnections: true,
      queueLimit: 0,
      enableKeepAlive: true,
    }));
  }
  return pool;
}

async function closePool() {
  if (!pool) return;
  const activePool = pool;
  pool = undefined;
  await activePool.end();
}

async function withTransaction(callback) {
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const result = await callback(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = { databaseOptions, getPool, closePool, withTransaction };
