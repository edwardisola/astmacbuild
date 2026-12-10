// Runs after "npm install". The terminal library (node-pty) ships its macOS helper without permission to run, so on a Mac
// no terminal, and therefore no worker, could start ("posix_spawnp failed"). Does nothing on other systems.
const fs = require('fs');
const path = require('path');

const prebuilds = path.join(__dirname, '..', 'node_modules', 'node-pty', 'prebuilds');
for (const mac of ['darwin-arm64', 'darwin-x64']) {
  try { fs.chmodSync(path.join(prebuilds, mac, 'spawn-helper'), 0o755); } catch { /* not installed */ }
}
