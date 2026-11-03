const config = require('../config');

async function main() {
  if (!config.integrations.calendlyEnabled) {
    console.log('Calendly sync is disabled. No changes made.');
    return;
  }
  throw new Error('Calendly credentials must be validated before sync is enabled.');
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
