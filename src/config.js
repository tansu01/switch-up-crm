const path = require('node:path');
const fs = require('node:fs');
const dotenv = require('dotenv');

dotenv.config({ quiet: true });

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function boolean(name, fallback = false) {
  const value = process.env[name];
  if (value === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

const rootDirectory = path.resolve(__dirname, '..');
const bundledMigrations = path.resolve(__dirname, 'migrations');

module.exports = {
  environment: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 3000),
  appUrl: process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`,
  businessTimezone: process.env.BUSINESS_TIMEZONE || 'Australia/Brisbane',
  trustProxy: Number(process.env.TRUST_PROXY || 0),
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS || 12),
  rootDirectory,
  viewsDirectory: path.resolve(__dirname, 'views'),
  publicDirectory: path.resolve(__dirname, 'public'),
  migrationsDirectory: fs.existsSync(bundledMigrations) ? bundledMigrations : path.resolve(rootDirectory, 'migrations'),
  database: {
    host: () => required('DB_HOST'),
    port: Number(process.env.DB_PORT || 3306),
    name: () => required('DB_NAME'),
    user: () => required('DB_USER'),
    password: () => required('DB_PASSWORD'),
    ssl: boolean('DB_SSL', false),
  },
  integrations: {
    calendlyEnabled: boolean('CALENDLY_ENABLED', false),
    calendlyToken: () => required('CALENDLY_TOKEN'),
    calendlyOrganizationUri: process.env.CALENDLY_ORGANIZATION_URI || '',
    calendlyIntroEventTypeUri: process.env.CALENDLY_INTRO_EVENT_TYPE_URI || '',
    calendlyHistoryDays: Math.max(1, Number(process.env.CALENDLY_SYNC_HISTORY_DAYS || 730)),
    calendlyFutureDays: Math.max(1, Number(process.env.CALENDLY_SYNC_FUTURE_DAYS || 365)),
    emailEnabled: boolean('EMAIL_ENABLED', false),
    smsEnabled: boolean('SMS_ENABLED', false),
  },
};
