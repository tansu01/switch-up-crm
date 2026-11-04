const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const config = require('./config');
const { getPool } = require('./db');
const { migrate } = require('./lib/migrations');
const { bootstrapInitialAdmin } = require('./lib/bootstrap-admin');
const { writeCronEnvironment } = require('./lib/cron-environment');
const { sessionMiddleware, requireAuth } = require('./lib/sessions');
const viewLocals = require('./middleware/view-locals');
const authRoutes = require('./routes/auth');
const dashboardRoutes = require('./routes/dashboard');
const clientRoutes = require('./routes/clients');

function createApp() {
  const app = express();
  const startup = { ready: false, error: null };
  const initialization = (async () => {
    await migrate();
    await bootstrapInitialAdmin();
    startup.ready = true;
  })().catch((error) => {
    startup.error = error;
    console.error(`Startup initialization failed: ${error.message}`);
  });
  app.locals.initialization = initialization;
  app.locals.startup = startup;
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);
  app.set('view engine', 'ejs');
  app.set('views', config.viewsDirectory);
  app.use(helmet({ contentSecurityPolicy: { directives: {
    'img-src': ["'self'", 'data:'],
    'style-src': ["'self'"],
    'script-src': ["'self'"],
    'upgrade-insecure-requests': config.environment === 'production' ? [] : null,
  } } }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use(express.json({ limit: '100kb' }));
  app.use('/assets', express.static(config.publicDirectory, { maxAge: config.environment === 'production' ? '7d' : 0, immutable: config.environment === 'production' }));
  app.get('/favicon.ico', (req, res) => res.status(204).end());
  app.use(sessionMiddleware);
  app.use(viewLocals);

  app.get('/health', async (req, res) => {
    if (startup.error) return res.status(503).json({ status: 'degraded', database: 'unavailable' });
    if (!startup.ready) return res.status(503).json({ status: 'starting', database: 'initializing' });
    try { await getPool().query('SELECT 1'); return res.json({ status: 'ok', database: 'ok', timezone: config.businessTimezone }); }
    catch { return res.status(503).json({ status: 'degraded', database: 'unavailable' }); }
  });
  app.use((req, res, next) => {
    if (startup.ready) return next();
    return res.status(503).render('error', {
      title: 'CRM starting',
      message: startup.error ? 'The CRM could not complete startup.' : 'The CRM is starting. Please try again shortly.',
    });
  });
  app.use(authRoutes);
  app.use(requireAuth);
  app.use('/', dashboardRoutes);
  app.use('/clients', clientRoutes);
  app.get('/configuration', async (req, res, next) => {
    try {
      const [rules] = await getPool().query(`SELECT r.*,t.name AS template_name FROM automation_rules r JOIN message_templates t ON t.id=r.template_id ORDER BY r.id`);
      const [syncRuns] = await getPool().query('SELECT * FROM sync_runs ORDER BY started_at DESC LIMIT 10');
      const [settingRows] = await getPool().query(`SELECT setting_key,setting_value FROM app_settings
        WHERE setting_key IN ('calendly_baseline_completed_at','calendly_intro_event_type_uri','calendly_sync_interval_minutes')`);
      const settings = Object.fromEntries(settingRows.map((row) => [row.setting_key, row.setting_value]));
      const [issues] = await getPool().query(`SELECT issue_type,created_at FROM sync_issues
        WHERE integration='calendly' AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 10`);
      const [importBatches] = await getPool().query(`SELECT * FROM import_batches ORDER BY created_at DESC LIMIT 10`);
      return res.render('configuration', { title: 'Configuration', rules, syncRuns, issues, importBatches, settings, integrations: config.integrations });
    } catch (error) { return next(error); }
  });

  app.use((req, res) => res.status(404).render('error', { title: 'Page not found', message: 'The requested page could not be found.' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    console.error(`${error.name}: ${error.message}`);
    return res.status(error.status || 500).render('error', { title: 'Something went wrong', message: config.environment === 'production' ? 'The request could not be completed.' : error.message });
  });
  return app;
}

function startServer() {
  if (config.environment === 'production') {
    try {
      writeCronEnvironment();
    } catch (error) {
      console.error(`Cron environment setup failed: ${error.message}`);
    }
  }
  const app = createApp();
  const server = app.listen(config.port, '0.0.0.0', () => console.log(`Switch-Up CRM listening on port ${config.port}`));
  return { app, server, initialization: app.locals.initialization };
}

if (require.main === module) {
  startServer();
}

module.exports = { createApp, startServer };
