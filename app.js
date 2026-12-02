const envFile = require('node:path').join(__dirname, 'app.env');
if (require('node:fs').existsSync(envFile)) process.loadEnvFile(envFile);

const { startServer } = require('./dist/server/index.js');

startServer().catch((error) => {
  console.error('[Startup] Failed to start server:', error && error.message ? error.message : error);
  process.exit(1);
});
