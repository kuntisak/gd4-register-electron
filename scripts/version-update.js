const fs = require('fs-extra');
const path = require('path');
const semver = require('semver');

async function updateVersion() {
  try {
    // =========================
    // TARGET (opd / ipd)
    // =========================
    // deploy config is split per cabinet, so the folder whose versions decide
    // the next number depends on which one is being deployed. Without this the
    // lookup below read pkg.deploy.targetDeployPath, which no longer exists,
    // and every build silently bumped from the local number alone.
    const target = process.argv[2];

    if (!target) {
      throw new Error("❌ Please specify deploy target: opd or ipd (e.g. node scripts/version-update.js opd)");
    }

    const pkgPath = path.join(__dirname, '..', 'package.json');
    const pkg = await fs.readJson(pkgPath);

    const deployConfig = pkg.deploy?.[target];

    if (!deployConfig) {
      throw new Error(`❌ deploy config for target "${target}" not found in package.json (expected pkg.deploy.${target})`);
    }

    const targetDeployPath = deployConfig.targetDeployPath;

    let currentVersion = pkg.version;
    console.log(`📝 Local version: ${currentVersion}`);
    console.log(`🏥 Deploy target: ${target.toUpperCase()}`);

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

    // 2. Increment patch version
    const nextVersion = semver.inc(currentVersion, 'patch');
    pkg.version = nextVersion;

    // 3. Update build date and deploy info
    const now = new Date().toISOString();
    pkg.deploy[target].version = pkg.version;
    pkg.deploy[target].build = now;

    await fs.writeJson(pkgPath, pkg, { spaces: 2 });
    console.log(`🚀 Version bumped to: ${pkg.version}`);
    console.log(`📅 Build date updated: ${now}`);

    // 4. Sync to app/package.json
    const appPkgPath = path.join(__dirname, '..', 'app', 'package.json');
    if (await fs.pathExists(appPkgPath)) {
      const appPkg = await fs.readJson(appPkgPath);
      appPkg.version = pkg.version;
      await fs.writeJson(appPkgPath, appPkg, { spaces: 2 });
      console.log(`✅ app/package.json synced to: ${pkg.version}`);
    }

  } catch (err) {
    console.error('❌ Failed to update version:', err);
    process.exit(1);
  }
}

updateVersion();
