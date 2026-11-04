'use strict';
const os = require('node:os');
const path = require('node:path');
const deploymentHome = __dirname.match(/^\/home\/[^/]+/u)?.[0];
const cronEnvironmentPath = path.join(deploymentHome || os.homedir(), '.switch-up-crm-cron.env');
require('dotenv').config({ path: cronEnvironmentPath, quiet: true, override: false });
require('../crm/cron.js').main();
