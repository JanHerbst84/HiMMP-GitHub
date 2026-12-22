// Load the shared source relative to this file in both Playwright module modes.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

module.exports = readFileSync(join(__dirname, 'site_audit.js'), 'utf8');
