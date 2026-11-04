const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CRON_ENV_KEYS = [
  'NODE_ENV',
  'BUSINESS_TIMEZONE',
  'DB_HOST',
  'DB_PORT',
  'DB_NAME',
  'DB_USER',
  'DB_PASSWORD',
  'DB_SSL',
  'CALENDLY_ENABLED',
  'CALENDLY_TOKEN',
  'CALENDLY_ORGANIZATION_URI',
  'CALENDLY_INTRO_EVENT_TYPE_URI',
  'CALENDLY_SYNC_HISTORY_DAYS',
  'CALENDLY_SYNC_FUTURE_DAYS',
];

function defaultCronEnvironmentPath() {
  const deploymentHome = __dirname.match(/^\/home\/[^/]+/u)?.[0];
  return path.join(deploymentHome || os.homedir(), '.switch-up-crm-cron.env');
}

function serializeEnvironment(environment = process.env) {
  return `${CRON_ENV_KEYS
    .filter((key) => environment[key] !== undefined)
    .map((key) => `${key}=${JSON.stringify(String(environment[key]))}`)
    .join('\n')}\n`;
}

function writeCronEnvironment(filePath = defaultCronEnvironmentPath(), environment = process.env) {
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, serializeEnvironment(environment), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temporaryPath, filePath);
  fs.chmodSync(filePath, 0o600);
  return filePath;
}

module.exports = {
  CRON_ENV_KEYS,
  defaultCronEnvironmentPath,
  serializeEnvironment,
  writeCronEnvironment,
};
