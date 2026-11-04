const config = require('../config');
const { getPool } = require('../db');
const { runCalendlySync } = require('../integrations/calendly-sync');

async function main() {
  const baseline = process.argv.includes('--baseline');
  const dryRun = process.argv.includes('--dry-run');
  if (!config.integrations.calendlyEnabled && !baseline && !dryRun) {
    console.log('Calendly sync is disabled. No changes made.');
    return;
  }
  const result = await runCalendlySync({ baseline, dryRun });
  if (result.skipped) {
    console.log(result.reason);
    return;
  }
  const summary = result.summary;
  console.log(JSON.stringify({
    mode: baseline ? (dryRun ? 'baseline-dry-run' : 'baseline') : (dryRun ? 'dry-run' : 'sync'),
    event_type: result.eventTypeName,
    records_seen: summary.seen,
    appointments_created: summary.created,
    appointments_updated: summary.updated,
    clients_created: summary.clientsCreated,
    clients_matched: summary.clientsMatched,
    flagged: summary.flagged,
    unmapped_events: summary.skippedUnmappedEvents,
  }));
}

main()
  .catch((error) => { console.error(error.message); process.exitCode = 1; })
  .finally(async () => { await getPool().end().catch(() => {}); });
