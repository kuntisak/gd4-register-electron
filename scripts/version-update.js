const fs = require('fs-extra');
const path = require('path');
const semver = require('semver');

async function updateVersion() {
  try {
    const pkgPath = path.join(__dirname, '..', 'package.json');
    const pkg = await fs.readJson(pkgPath);
    const target = process.argv[2];
    const targetConfig = target ? pkg.deploy?.[target] : undefined;
    const targetDeployPath = targetConfig?.targetDeployPath || pkg.deploy?.targetDeployPath;

    let currentVersion = pkg.version;
    console.log(`📝 Local version: ${currentVersion}`);

    // 1. Check server for higher versions
    if (targetDeployPath && await fs.pathExists(targetDeployPath)) {
      try {
        const folders = await fs.readdir(targetDeployPath);
        const serverVersions = folders
          .filter(f => /^\d+\.\d+\.\d+$/.test(f))
          .sort((a, b) => semver.compare(b, a)); // Sort descending

        if (serverVersions.length > 0) {
          const highestServerVersion = serverVersions[0];
          console.log(`📡 Highest version on server: ${highestServerVersion}`);

          if (semver.gt(highestServerVersion, currentVersion)) {
            console.log(`⚠️ Server has a newer version. Syncing local to ${highestServerVersion} before bump.`);
            currentVersion = highestServerVersion;
          }
        }
      } catch (e) {
        console.warn('⚠️ Could not read server versions, proceeding with local version.');
      }
    }

    // 2. Increment patch version (--keep-version: release exactly the version in package.json)
    const keep = process.argv.includes('--keep-version');
    if (keep && !semver.valid(pkg.version)) throw new Error(`invalid version ${pkg.version}`);
    const nextVersion = keep ? pkg.version : semver.inc(currentVersion, 'patch');
    if (keep) console.log(`📌 Keeping version ${nextVersion}`);
    pkg.version = nextVersion;

    // 3. Update build date and deploy info
    const now = new Date().toISOString();
    pkg.deploy.version = pkg.version;
    pkg.deploy.build = now;

    await fs.writeJson(pkgPath, pkg, { spaces: 2 });
    console.log(`🚀 Version bumped to: ${pkg.version}`);
    console.log(`📅 Build date updated: ${now}`);

    // 4. Sync to app/package.json
    const appPkgPath = path.join(__dirname, '..', 'app', 'package.json');
    if (await fs.pathExists(appPkgPath)) {
      const appPkg = await fs.readJson(appPkgPath);
      appPkg.version = pkg.version;
      // The auto updater reads version.json from this URL.
      if (targetConfig?.publisherURL) {
        appPkg.updateUrl = targetConfig.publisherURL;
      }
      await fs.writeJson(appPkgPath, appPkg, { spaces: 2 });
      console.log(`✅ app/package.json synced to: ${pkg.version}`);
    }

  } catch (err) {
    console.error('❌ Failed to update version:', err);
    process.exit(1);
  }
}

updateVersion();
