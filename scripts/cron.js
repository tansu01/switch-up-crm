'use strict';
const os = require('node:os');
const path = require('node:path');
require('dotenv').config({ path: path.join(os.homedir(), '.switch-up-crm-cron.env'), quiet: true, override: false });
require('../crm/cron.js').main();
