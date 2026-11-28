// node-pty@1.1.0 ships prebuilt macOS spawn-helper binaries without execute permissions (0644),
// causing posix_spawnp failures at runtime. Restore 0755 both after npm install and after packaging.
const fs = require('fs');
const path = require('path');

function fixPrebuilds(prebuildsDir) {
  if (!fs.existsSync(prebuildsDir)) return;
  for (const arch of ['darwin-arm64', 'darwin-x64']) {
    const helper = path.join(prebuildsDir, arch, 'spawn-helper');
    if (fs.existsSync(helper)) {
      try {
        fs.chmodSync(helper, 0o755);
      } catch (err) {
        console.warn(`[fix-pty] Could not chmod ${helper}: ${err.message}`);
      }
    }
  }
}

// electron-builder afterPack hook
module.exports = async function afterPack(context) {
  if (!context || context.electronPlatformName !== 'darwin') return;
  const appName = (context.packager && context.packager.appInfo && context.packager.appInfo.productFilename) || 'Asterris';
  const prebuildsDir = path.join(
    context.appOutDir,
    `${appName}.app`,
    'Contents',
    'Resources',
    'app.asar.unpacked',
    'node_modules',
    'node-pty',
    'prebuilds'
  );
  fixPrebuilds(prebuildsDir);
};

// Direct invocation via npm postinstall
if (require.main === module) {
  if (process.platform === 'darwin') {
    fixPrebuilds(path.join(__dirname, '..', 'node_modules', 'node-pty', 'prebuilds'));
  }
}
