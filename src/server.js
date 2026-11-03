const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const config = require('./config');
const { getPool } = require('./db');
const { migrate } = require('./lib/migrations');
const { bootstrapInitialAdmin } = require('./lib/bootstrap-admin');
const { sessionMiddleware, requireAuth } = require('./lib/sessions');
const viewLocals = require('./middleware/view-locals');
const authRoutes = require('./routes/auth');
const dashboardRoutes = require('./routes/dashboard');
const clientRoutes = require('./routes/clients');

async function createApp() {
  await migrate();
  await bootstrapInitialAdmin();
  const app = express();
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
    try { await getPool().query('SELECT 1'); return res.json({ status: 'ok', database: 'ok', timezone: config.businessTimezone }); }
    catch { return res.status(503).json({ status: 'degraded', database: 'unavailable' }); }
  });
  app.use(authRoutes);
  app.use(requireAuth);
  app.use('/', dashboardRoutes);
  app.use('/clients', clientRoutes);
  app.get('/configuration', async (req, res, next) => {
    try {
      const [rules] = await getPool().query(`SELECT r.*,t.name AS template_name FROM automation_rules r JOIN message_templates t ON t.id=r.template_id ORDER BY r.id`);
      const [syncRuns] = await getPool().query('SELECT * FROM sync_runs ORDER BY started_at DESC LIMIT 10');
      return res.render('configuration', { title: 'Configuration', rules, syncRuns, integrations: config.integrations });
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

if (require.main === module) {
  createApp().then((app) => app.listen(config.port, '0.0.0.0', () => console.log(`Switch-Up CRM listening on port ${config.port}`))).catch((error) => { console.error(`Startup failed: ${error.message}`); process.exit(1); });
}

module.exports = { createApp };
