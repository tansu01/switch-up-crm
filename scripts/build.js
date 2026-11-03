const { copyFileSync, mkdirSync, rmSync } = require('node:fs');
const { resolve } = require('node:path');

const projectRoot = resolve(__dirname, '..');
const outputDirectory = resolve(projectRoot, 'crm');

rmSync(outputDirectory, { recursive: true, force: true });
mkdirSync(outputDirectory, { recursive: true });
copyFileSync(resolve(projectRoot, 'app.js'), resolve(outputDirectory, 'server.js'));

console.log('Created crm/server.js for Hostinger.');
