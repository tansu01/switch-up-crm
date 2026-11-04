const { cpSync, mkdirSync, rmSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { buildSync } = require('esbuild');

const projectRoot = resolve(__dirname, '..');
const outputDirectory = resolve(projectRoot, 'crm');

rmSync(outputDirectory, { recursive: true, force: true });
mkdirSync(outputDirectory, { recursive: true });

const entries = {
  server: 'src/server.js',
  migrate: 'src/cli/migrate.js',
  'create-admin': 'src/cli/create-admin.js',
  'calendly-sync': 'src/cli/calendly-sync.js',
  'ignite-import': 'src/cli/ignite-import.js',
  'message-worker': 'src/cli/message-worker.js',
  cron: 'src/cli/cron.js',
};

for (const [name, entry] of Object.entries(entries)) {
  buildSync({
    entryPoints: [resolve(projectRoot, entry)],
    outfile: resolve(outputDirectory, `${name}.js`),
    bundle: true,
    platform: 'node',
    target: 'node18',
    format: 'cjs',
    sourcemap: true,
    legalComments: 'none',
  });
}

cpSync(resolve(projectRoot, 'src/views'), resolve(outputDirectory, 'views'), { recursive: true });
cpSync(resolve(projectRoot, 'src/public'), resolve(outputDirectory, 'public'), { recursive: true });
cpSync(resolve(projectRoot, 'migrations'), resolve(outputDirectory, 'migrations'), { recursive: true });

writeFileSync(
  resolve(projectRoot, 'server.js'),
  "'use strict';\nrequire('./crm/server.js').startServer();\n",
  'utf8',
);

writeFileSync(
  resolve(projectRoot, 'scripts/cron.js'),
  "'use strict';\nconst os = require('node:os');\nconst path = require('node:path');\nconst deploymentHome = __dirname.match(/^\\/home\\/[^/]+/u)?.[0];\nconst cronEnvironmentPath = path.join(deploymentHome || os.homedir(), '.switch-up-crm-cron.env');\nrequire('dotenv').config({ path: cronEnvironmentPath, quiet: true, override: false });\nrequire('../crm/cron.js').main();\n",
  'utf8',
);

console.log('Created Hostinger CRM runtime in crm/ with server and cron launchers.');
