const { migrate } = require('../lib/migrations');

migrate().then(() => {
  console.log('Database migrations are current.');
}).catch((error) => {
  console.error(`Migration failed: ${error.message}`);
  process.exitCode = 1;
});
