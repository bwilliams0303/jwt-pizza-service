const fs = require('fs');
const path = require('path');
const { parseEnv } = require('util');

// The service reads its secrets from the environment. Local runs keep them in the repo's .env file.
function loadEnv() {
  const envFile = path.join(__dirname, '..', '..', '.env');
  if (fs.existsSync(envFile)) {
    for (const [key, value] of Object.entries(parseEnv(fs.readFileSync(envFile, 'utf8')))) {
      process.env[key] ??= value;
    }
  }
}

module.exports = { loadEnv };
