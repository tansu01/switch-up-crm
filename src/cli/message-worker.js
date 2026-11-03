const config = require('../config');

async function main() {
  if (!config.integrations.emailEnabled && !config.integrations.smsEnabled) {
    console.log('Email and SMS delivery are disabled. No messages sent.');
    return;
  }
  throw new Error('Message delivery requires approved templates and provider credentials.');
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
