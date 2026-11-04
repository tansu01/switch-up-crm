const config = require('../config');
const { closePool } = require('../db');
const { runCalendlySync } = require('../integrations/calendly-sync');

function output(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

async function main() {
  const startedAt = new Date();
  let exitCode = 0;

  try {
    if (!config.integrations.calendlyEnabled) {
      output({
        task: 'calendly_sync',
        state: 'disabled',
        started_at: startedAt.toISOString(),
        message: 'CALENDLY_ENABLED is false; no changes made.',
      });
      return;
    }

    const result = await runCalendlySync();
    if (result.skipped) {
      output({
        task: 'calendly_sync',
        state: 'skipped',
        started_at: startedAt.toISOString(),
        completed_at: new Date().toISOString(),
        reason: result.reason,
      });
      return;
    }

    output({
      task: 'calendly_sync',
      state: 'completed',
      started_at: startedAt.toISOString(),
      completed_at: new Date().toISOString(),
      event_type: result.eventTypeName,
      records_seen: result.summary.seen,
      appointments_created: result.summary.created,
      appointments_updated: result.summary.updated,
      clients_created: result.summary.clientsCreated,
      clients_matched: result.summary.clientsMatched,
      flagged: result.summary.flagged,
      unmapped_events: result.summary.skippedUnmappedEvents,
    });
  } catch (error) {
    exitCode = 1;
    output({
      task: 'calendly_sync',
      state: 'failed',
      started_at: startedAt.toISOString(),
      completed_at: new Date().toISOString(),
      error: String(error?.message || error).slice(0, 1000),
    });
  } finally {
    await closePool().catch(() => {});
    if (exitCode) process.exitCode = exitCode;
  }
}

if (require.main === module) main();

module.exports = { main };
