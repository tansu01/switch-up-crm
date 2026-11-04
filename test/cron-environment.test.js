const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const dotenv = require('dotenv');
const { writeCronEnvironment } = require('../src/lib/cron-environment');

test('writes only cron variables with owner-only permissions', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-up-cron-'));
  const filePath = path.join(directory, '.switch-up-crm-cron.env');
  const environment = {
    DB_HOST: 'database.example',
    DB_PASSWORD: 'secret with # and spaces',
    CALENDLY_ENABLED: 'true',
    CALENDLY_TOKEN: 'token-value',
    ADMIN_PASSWORD: 'must-not-be-written',
  };

  writeCronEnvironment(filePath, environment);
  const contents = fs.readFileSync(filePath, 'utf8');
  const parsed = dotenv.parse(contents);

  assert.equal(parsed.DB_HOST, environment.DB_HOST);
  assert.equal(parsed.DB_PASSWORD, environment.DB_PASSWORD);
  assert.equal(parsed.CALENDLY_ENABLED, 'true');
  assert.equal(parsed.CALENDLY_TOKEN, environment.CALENDLY_TOKEN);
  assert.equal(parsed.ADMIN_PASSWORD, undefined);
  assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);

  fs.rmSync(directory, { recursive: true, force: true });
});
