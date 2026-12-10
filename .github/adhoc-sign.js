// Seals the finished app with a local ("ad-hoc") signature. There is no Apple certificate, but without a valid seal a
// downloaded app is reported as "damaged" and can't be opened at all.
const { execFileSync } = require('child_process');
const path = require('path');

exports.default = async (ctx) => {
  if (ctx.electronPlatformName !== 'darwin') return;
  const app = path.join(ctx.appOutDir, ctx.packager.appInfo.productFilename + '.app');
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
};
