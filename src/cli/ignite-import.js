const path = require('node:path');
const { getPool } = require('../db');
const { stageIgniteFile, commitIgniteBatch } = require('../imports/ignite');

function valueAfter(flag) { const index = process.argv.indexOf(flag); return index >= 0 ? process.argv[index + 1] : null; }

async function main() {
  const filename = valueAfter('--stage'); const batchReference = valueAfter('--commit');
  if (Boolean(filename) === Boolean(batchReference)) throw new Error('Use exactly one of --stage <prepared.json> or --commit <batch-reference>.');
  console.log(JSON.stringify(filename
    ? await stageIgniteFile(path.resolve(filename))
    : await commitIgniteBatch(batchReference, { onProgress: (count) => console.error(`Processed ${count} staged rows`) })));
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(async () => { await getPool().end().catch(() => {}); });
