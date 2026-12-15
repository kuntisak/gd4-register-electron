const fs = require('fs-extra');
const path = require('path');
const { execSync } = require('child_process');
const os = require('os');

async function deploy() {
  try {

    // =========================
    // TARGET (register)
    // =========================
    const target = process.argv[2];

    if (!target) {
      throw new Error("❌ Please specify deploy target: register (e.g. node deploy-winapp.js register)");
    }

    // =========================
    // LOAD PACKAGE
    // =========================
    const pkgPath = path.join(__dirname, 'package.json');
    const pkg = require(pkgPath);

    const version = pkg.version;
    const appName = pkg.name;
    const description = pkg.description;

    const authorName = pkg.author?.name || "Unknown";
    const authorEmail = pkg.author?.email || "";

    const now = new Date().toISOString();

    const deployConfig = pkg.deploy?.[target];

    if (!deployConfig) {
      throw new Error(`❌ deploy config for target "${target}" not found in package.json (expected pkg.deploy.${target})`);
    }

    const targetDeployPath = deployConfig.targetDeployPath;
    const publisherURL = deployConfig.publisherURL;

    const productName = pkg.build?.productName || "Gd4-Register-Electron";

    if (!targetDeployPath) {
      throw new Error(`❌ targetDeployPath not found for target "${target}"`);
    }

    // --portal-out=<dir>: only build the download page (index.html, web.config,
    // _assets) into <dir>, reading the version list from the server. Nothing
    // on the server or in package.json is changed. For copying by hand.
    const portalOut = (process.argv.find(a => a.startsWith('--portal-out=')) || '').slice('--portal-out='.length);
    const outRoot = portalOut ? path.resolve(portalOut) : targetDeployPath;
    // sha256 of the published exe: the app verifies its download against it
    const sha256 = (p) => new Promise((resolve, reject) => {
      const h = require('crypto').createHash('sha256');
      fs.createReadStream(p).on('data', d => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
    });
    const sizeMb = async (p) =>
      parseFloat(((await fs.stat(p)).size / 1048576).toFixed(1));
    // --changelog=<file>: use another branch's changelog (e.g. a page built from another branch)
    const changelogArg = (process.argv.find(a => a.startsWith('--changelog=')) || '').slice('--changelog='.length);
    const changelogPath = changelogArg ? path.resolve(changelogArg) : path.join(__dirname, 'src', 'assets', 'changelog.json');
    let changelog = (await fs.pathExists(changelogPath)) ? await fs.readJson(changelogPath) : [];
    if (portalOut) {
      await fs.ensureDir(outRoot);
      console.log(`ℹ️ Portal only → ${outRoot}`);
    } else {
    // =========================
    // UPDATE package.json deploy info
    // =========================
    pkg.deploy[target].version = version;
    pkg.deploy[target].build = now;

    await fs.writeJson(pkgPath, pkg, { spaces: 2 });

    console.log(`✅ package.json updated (target: ${target.toUpperCase()})`);
    console.log(`   version: ${version}`);
    console.log(`   build: ${now}`);

    // =========================
    // CREATE VERSION FOLDER
    // =========================
    const versionPath = path.join(targetDeployPath, version);

    await fs.ensureDir(versionPath);

    console.log(`✅ Deploy Path: ${versionPath}`);

    // =========================
    // COPY ANGULAR BUILD
    // =========================
    const distWebPath = path.join(__dirname, 'dist', 'browser');

    if (!await fs.pathExists(distWebPath)) {
      throw new Error(`❌ dist/browser not found`);
    }

    await fs.copy(distWebPath, versionPath, {
      overwrite: true
    });

    console.log(`✅ Angular copied`);

    // =========================
    // COPY ELECTRON BUILD
    // =========================
    const distWinPath = path.join(__dirname, 'release', 'win-unpacked');

    if (!await fs.pathExists(distWinPath)) {
      throw new Error(`❌ release/win-unpacked not found`);
    }

    await fs.copy(distWinPath, versionPath, {
      overwrite: true
    });

    console.log(`✅ Electron copied`);

    // =========================
    // COPY INSTALLER
    // =========================
    const releaseDir = path.join(__dirname, 'release');

    const releaseFiles = await fs.readdir(releaseDir);

    // Pick the file built for THIS version: release/ keeps older builds
    // (e.g. "Setup 1.2.0.exe"), and taking the first match shipped the wrong one.
    const isThisVersion = f => f.includes(` ${version}.exe`);
    const setupFile = releaseFiles.find(f =>
      f.toLowerCase().includes('setup') &&
      f.toLowerCase().endsWith('.exe') &&
      isThisVersion(f)
    );
    if (!setupFile) {
      throw new Error(`❌ No installer for ${version} in release/ — build first`);
    }

    if (setupFile) {

      const installerSource = path.join(releaseDir, setupFile);

      const installerDest = path.join(versionPath, 'setup.exe');

      await fs.copy(installerSource, installerDest, {
        overwrite: true
      });

      console.log(`✅ Installer copied`);
    }

    // Portable exe (electron-builder "portable" target) for machines run from it
    const portableFile = releaseFiles.find(f => {
      const n = f.toLowerCase();
      return n.endsWith('.exe') && !n.includes('setup') && !n.includes('uninstall') && isThisVersion(f);
    });
    if (portableFile) {
      await fs.copy(
        path.join(releaseDir, portableFile),
        path.join(versionPath, 'portable.exe'),
        { overwrite: true }
      );
      console.log(`✅ Portable copied`);
    }

    // =========================
    // WRITE version.json (read by the app's auto updater)
    // =========================
    const versionJson = {
      name: appName,
      version,
      built: now,
      setupUrl: `${version}/setup.exe`,
    };
    if (setupFile) {
      versionJson.setupSizeMb = await sizeMb(path.join(versionPath, 'setup.exe'));
      versionJson.setupSha256 = await sha256(path.join(versionPath, 'setup.exe'));
    }
    if (portableFile) {
      versionJson.portableUrl = `${version}/portable.exe`;
      versionJson.portableSizeMb = await sizeMb(path.join(versionPath, 'portable.exe'));
      versionJson.portableSha256 = await sha256(path.join(versionPath, 'portable.exe'));
    }
    // Release notes (src/assets/changelog.json) so the app can show what's new
    if (await fs.pathExists(changelogPath)) {
      versionJson.changelog = changelog;
      if (!changelog.some(r => r.version === version)) {
        console.warn(`⚠️ changelog.json has no entry for ${version} — add one before the next deploy`);
      }
    } else {
      console.warn('⚠️ src/assets/changelog.json not found');
    }
    await fs.writeJson(path.join(targetDeployPath, 'version.json'), versionJson, { spaces: 2 });
    console.log(`✅ version.json written (${version})`);
    }

    // Copy static UI assets for the deploy portal (font & logos) so the page works 100% offline on LAN
    const portalAssetsDir = path.join(outRoot, '_assets');
    await fs.ensureDir(portalAssetsDir);
    const assetCopies = [
      { src: path.join(__dirname, 'src', 'assets', 'fonts', 'NotoSansThai-VariableFont_wdth,wght.ttf'), dest: 'NotoSansThai.ttf' },
      { src: path.join(__dirname, 'src', 'assets', 'logo.png'), dest: 'logo.png' },
      { src: path.join(__dirname, 'src', 'assets', 'logo6.png'), dest: 'logo6.png' },
    ];
    for (const a of assetCopies) {
      if (await fs.pathExists(a.src)) {
        await fs.copy(a.src, path.join(portalAssetsDir, a.dest), { overwrite: true });
      }
    }
    console.log('✅ Portal assets copied (_assets/)');

    // web.config: same as MeddispenseIPD — index.html as the default page,
    // .json and .ttf served (IIS blocks unknown types) and no caching of version.json,
    // so the only IIS step left is adding the virtual directory once.
    await fs.writeFile(
      path.join(outRoot, 'web.config'),
      `<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <system.webServer>
    <defaultDocument enabled="true">
      <files>
        <clear />
        <add value="index.html" />
      </files>
    </defaultDocument>
    <staticContent>
      <clientCache cacheControlMode="DisableCache" />
      <remove fileExtension=".json" />
      <mimeMap fileExtension=".json" mimeType="application/json" />
      <remove fileExtension=".ttf" />
      <mimeMap fileExtension=".ttf" mimeType="font/ttf" />
    </staticContent>
  </system.webServer>
</configuration>
`,
    );
    console.log('✅ web.config written');

    // =========================
    // READ ALL VERSIONS & METADATA
    // =========================
    const versions = (await fs.readdir(targetDeployPath))
      .filter(v => /^\d+\.\d+\.\d+$/.test(v))
      .sort((a, b) =>
        b.localeCompare(a, undefined, {
          numeric: true
        })
      );

    const latestVersion = versions[0] || version;

    console.log(`✅ Latest Version: ${latestVersion}`);

    const formatThaiDate = (dateInput) => {
      try {
        const d = new Date(dateInput);
        if (Number.isNaN(d.getTime())) return '';
        return d.toLocaleDateString('th-TH', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          timeZone: 'Asia/Bangkok',
        });
      } catch {
        return '';
      }
    };

    const formatThaiDateTime = (dateInput) => {
      try {
        const d = new Date(dateInput);
        if (Number.isNaN(d.getTime())) return String(dateInput || '');
        const datePart = d.toLocaleDateString('th-TH', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          timeZone: 'Asia/Bangkok',
        });
        const timePart = d.toLocaleTimeString('th-TH', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: 'Asia/Bangkok',
        });
        return `${datePart} • ${timePart} น.`;
      } catch {
        return String(dateInput || '');
      }
    };

    const changelogMap = new Map(
      (Array.isArray(changelog) ? changelog : []).map(item => [item.version, item])
    );

    const versionRecords = [];
    for (const v of versions) {
      const vDir = path.join(targetDeployPath, v);
      const setupFilePath = path.join(vDir, 'setup.exe');
      const portableFilePath = path.join(vDir, 'portable.exe');
      const exeFilePath = path.join(vDir, `${productName}.exe`);

      const hasSetup = await fs.pathExists(setupFilePath);
      const hasPortable = await fs.pathExists(portableFilePath);
      const hasExe = await fs.pathExists(exeFilePath);

      const setupSize = hasSetup ? `${await sizeMb(setupFilePath)} MB` : '';
      const portableSize = hasPortable ? `${await sizeMb(portableFilePath)} MB` : '';

      let fallbackDate = '';
      try {
        const st = await fs.stat(hasSetup ? setupFilePath : vDir);
        fallbackDate = formatThaiDate(st.mtime);
      } catch {
        fallbackDate = '';
      }

      const cl = changelogMap.get(v);
      versionRecords.push({
        version: v,
        date: cl?.date || fallbackDate || '-',
        title: cl?.title || `เวอร์ชัน ${v}`,
        highlights: Array.isArray(cl?.highlights) ? cl.highlights : [],
        hasSetup,
        hasPortable,
        hasExe,
        setupSize,
        portableSize,
      });
    }

    const targetUpper = target.toUpperCase();
    const buildTimestamp = pkg.deploy?.[target]?.build || now;
    const pageData = {
      productName,
      target: targetUpper,
      latestVersion,
      buildTime: formatThaiDateTime(buildTimestamp),
      buildIso: buildTimestamp,
      publisherURL: publisherURL || '',
      description,
      authorName,
      authorEmail,
      versions: versionRecords,
    };

    const safeJson = JSON.stringify(pageData).replace(/</g, '\\u003c');

    // =========================
    // HTML PAGE (Management Theme — Pure Offline CSS/JS)
    // =========================
    const htmlContent = `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${productName} (${targetUpper}) — Version Center</title>
<style>
@font-face {
  font-family: 'NotoSansThai';
  src: url('_assets/NotoSansThai.ttf') format('truetype');
  font-weight: 100 900;
  font-style: normal;
  font-display: swap;
}

:root {
  --vm-bg: #f4f5f2;
  --vm-surface: #ffffff;
  --vm-panel: #f8fafc;
  --vm-primary: #4e6d8c;
  --vm-primary-dark: #36506b;
  --vm-primary-light: #edf2f7;
  --vm-navy: #1e325c;
  --vm-navy-deep: #0f192e;
  --vm-cyan: #0096c7;
  --vm-cyan-dark: #0369a1;
  --vm-green: #0a9e70;
  --vm-green-bright: #10b981;
  --vm-yellow: #f9a825;
  --vm-yellow-bright: #ffd54f;
  --vm-text: #161d2f;
  --vm-text-muted: #5c677d;
  --vm-border: #e2e6ec;
}

* {
  box-sizing: border-box;
  font-family: 'NotoSansThai', 'Segoe UI', system-ui, -apple-system, sans-serif;
}

body {
  margin: 0;
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  color: var(--vm-text);
  background-color: var(--vm-bg);
  background-image:
    radial-gradient(circle at 12% 0%, rgba(0, 150, 199, 0.08), transparent 36%),
    radial-gradient(circle at 88% 8%, rgba(78, 109, 140, 0.10), transparent 40%),
    radial-gradient(circle at 50% 100%, rgba(249, 168, 37, 0.05), transparent 45%);
  -webkit-font-smoothing: antialiased;
}

.tabular { font-variant-numeric: tabular-nums; }

/* Header */
.app-header {
  position: sticky;
  top: 0;
  z-index: 50;
  height: 74px;
  background: linear-gradient(90deg, #ffffff 0%, #f5f7fa 20%, #1e325c 58%, #0f192e 100%);
  border-bottom: 1px solid rgba(255, 255, 255, 0.75);
  box-shadow: 0 6px 24px rgba(15, 25, 46, 0.14);
}
.app-header::before {
  content: "";
  position: absolute;
  top: 0; left: 0; right: 0;
  height: 2.5px;
  background: linear-gradient(90deg, transparent 0%, rgba(78, 109, 140, 0.4) 22%, rgba(249, 168, 37, 0.95) 55%, rgba(255, 255, 255, 0.6) 80%, transparent 100%);
}
.header-inner {
  max-width: 1152px;
  margin: 0 auto;
  padding: 0 24px;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.brand-group {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.brand-logos {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}
.brand-logos img {
  height: 36px;
  width: auto;
  object-fit: contain;
  display: block;
}
.logo-divider {
  width: 1px;
  height: 28px;
  background: #cbd5e1;
}
.brand-text {
  padding-left: 8px;
  min-width: 0;
}
.brand-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.brand-title {
  font-size: 15px;
  font-weight: 800;
  color: #161d2f;
  letter-spacing: -0.01em;
}
.brand-target-tag {
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.05em;
  background: #1e325c;
  color: #ffd54f;
}
.brand-sub {
  font-size: 11px;
  font-weight: 500;
  color: #5c677d;
  margin-top: -1px;
}
.header-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}
.glass-pill {
  background: rgba(255, 255, 255, 0.13);
  border: 1px solid rgba(255, 255, 255, 0.24);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  border-radius: 999px;
  padding: 6px 14px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 700;
  color: #ffffff;
}
.glass-pill .muted { color: rgba(255, 255, 255, 0.65); font-weight: 600; }
.glass-pill .accent { color: #ffd54f; font-weight: 800; }
@keyframes pulse-ring {
  0%, 100% { box-shadow: 0 0 0 0 rgba(105, 240, 174, 0.75); }
  50% { box-shadow: 0 0 0 6px rgba(105, 240, 174, 0); }
}
.pulse-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #69f0ae;
  animation: pulse-ring 2.1s infinite;
  flex-shrink: 0;
}

/* Main container */
.main-wrap {
  flex: 1;
  max-width: 1152px;
  width: 100%;
  margin: 0 auto;
  padding: 24px 24px 32px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

/* Channel Switcher (single target, unused) */
.channel-bar {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  padding: 8px;
  background: rgba(255, 255, 255, 0.78);
  border: 1px solid #dde3ec;
  border-radius: 22px;
  box-shadow: 0 6px 20px rgba(30, 50, 92, 0.06);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}
.channel-tab {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 20px;
  min-height: 68px;
  border-radius: 16px;
  border: 1.5px solid transparent;
  background: transparent;
  color: var(--vm-text);
  text-decoration: none;
  cursor: pointer;
  transition: all 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}
.channel-tab:hover:not(.active) {
  background: #f3f6fa;
  border-color: #d6dfe9;
}
.channel-tab.active {
  background: linear-gradient(135deg, #1e325c 0%, #3a5570 100%);
  color: #ffffff;
  border-color: rgba(255, 255, 255, 0.15);
  box-shadow: 0 10px 24px rgba(30, 50, 92, 0.26);
}
.channel-tab-left {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}
.tab-icon {
  width: 44px;
  height: 44px;
  border-radius: 13px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: #eef2f7;
  color: #36506b;
}
.channel-tab.active .tab-icon {
  background: rgba(255, 255, 255, 0.16);
  color: #ffd54f;
}
.tab-name {
  font-size: 20px;
  font-weight: 800;
  line-height: 1.15;
  letter-spacing: -0.01em;
}
.tab-sub {
  font-size: 13px;
  font-weight: 500;
  color: #5c677d;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.channel-tab.active .tab-sub {
  color: rgba(255, 255, 255, 0.78);
}
.tab-ver {
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 800;
  flex-shrink: 0;
  background: #eef2f7;
  color: #36506b;
}
.channel-tab.active .tab-ver {
  background: rgba(255, 213, 79, 0.2);
  color: #ffd54f;
  border: 1px solid rgba(255, 213, 79, 0.35);
}

/* Workspace Shell */
.workspace-shell {
  background: rgba(255, 255, 255, 0.94);
  border: 1px solid rgba(226, 230, 236, 0.95);
  border-radius: 26px;
  box-shadow: 0 20px 50px rgba(30, 50, 92, 0.08), 0 2px 8px rgba(15, 25, 46, 0.04);
  overflow: hidden;
  display: grid;
  grid-template-columns: 340px 1fr;
  min-height: 580px;
}

/* Left Version Rail */
.version-rail {
  background: linear-gradient(180deg, #f8fafc 0%, #f3f6f9 100%);
  border-right: 1px solid #e6eaf0;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.rail-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.rail-header h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 800;
  color: #161d2f;
}
.rail-header p {
  margin: 2px 0 0;
  font-size: 12px;
  color: #5c677d;
}
.count-pill {
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  background: #e6edf5;
  color: #36506b;
  flex-shrink: 0;
}
.search-box {
  background: #ffffff;
  border: 1.5px solid #e2e8f0;
  border-radius: 14px;
  height: 40px;
  padding: 0 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  transition: all 0.15s ease;
}
.search-box:focus-within {
  border-color: #4e6d8c;
  box-shadow: 0 0 0 3px rgba(78, 109, 140, 0.14);
}
.search-box input {
  width: 100%;
  border: 0;
  outline: none;
  background: transparent;
  font-size: 13.5px;
  color: #161d2f;
}
.search-box input::placeholder { color: #94a3b8; }

.rail-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 1;
  max-height: 460px;
  overflow-y: auto;
  padding-right: 2px;
}
.rail-item {
  position: relative;
  width: 100%;
  text-align: left;
  padding: 13px 16px;
  border-radius: 16px;
  border: 1.5px solid transparent;
  background: transparent;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition: all 0.18s cubic-bezier(0.22, 1, 0.36, 1);
}
.rail-item:hover {
  background: rgba(255, 255, 255, 0.8);
  border-color: #dce3ec;
}
.rail-item.active {
  background: #ffffff;
  border-color: rgba(78, 109, 140, 0.38);
  box-shadow: 0 8px 20px rgba(30, 50, 92, 0.08);
}
.rail-item.active::before {
  content: "";
  position: absolute;
  left: 0; top: 12px; bottom: 12px;
  width: 4px;
  border-radius: 0 4px 4px 0;
  background: linear-gradient(180deg, #0096c7 0%, #4e6d8c 100%);
}
.rail-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.rail-ver-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}
.rail-ver {
  font-size: 15px;
  font-weight: 800;
  color: #334155;
}
.rail-item.active .rail-ver { color: #1e325c; }
.latest-tag {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.04em;
  background: #d1fae5;
  color: #059669;
}
.rail-date {
  font-size: 11px;
  font-weight: 500;
  color: #64748b;
}
.rail-title {
  font-size: 12px;
  color: #5c677d;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.rail-footer {
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid #e2e8f0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: #5c677d;
}
.rail-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 700;
  color: #0a9e70;
}
.rail-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #10b981;
}

/* Right Detail Stage */
.detail-stage {
  padding: 28px;
  background: #ffffff;
  display: flex;
  flex-direction: column;
  gap: 24px;
}
@keyframes fadeSlide {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
}
.stage-inner {
  display: flex;
  flex-direction: column;
  gap: 24px;
  height: 100%;
  animation: fadeSlide 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}
.release-banner {
  position: relative;
  background: linear-gradient(135deg, #1a2d52 0%, #2b456d 52%, #436485 100%);
  border-radius: 20px;
  padding: 24px;
  color: #ffffff;
  overflow: hidden;
}
.release-banner::after {
  content: "";
  position: absolute;
  inset: 0;
  background:
    radial-gradient(circle at 88% 18%, rgba(0, 180, 216, 0.28), transparent 48%),
    radial-gradient(circle at 10% 95%, rgba(249, 168, 37, 0.18), transparent 42%);
  pointer-events: none;
}
.banner-content {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.banner-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.badge-latest-banner {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  background: rgba(16, 185, 129, 0.25);
  color: #a7f3d0;
  border: 1px solid rgba(110, 231, 183, 0.35);
}
.badge-archive-banner {
  display: inline-flex;
  align-items: center;
  padding: 4px 12px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  background: rgba(255, 255, 255, 0.15);
  color: rgba(255, 255, 255, 0.92);
  border: 1px solid rgba(255, 255, 255, 0.22);
}
.banner-build {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.72);
  font-weight: 500;
}
.banner-ver-row {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 12px;
}
.banner-ver {
  margin: 0;
  font-size: 36px;
  font-weight: 800;
  letter-spacing: -0.02em;
  line-height: 1.1;
}
.banner-edition {
  font-size: 13px;
  font-weight: 700;
  color: #ffd54f;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.banner-title {
  margin: 0;
  font-size: 15px;
  color: rgba(255, 255, 255, 0.92);
  font-weight: 500;
  line-height: 1.6;
}

.section-label {
  font-size: 12px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #64748b;
  margin-bottom: 12px;
}

/* Action Cards */
.action-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.action-grid.cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.action-grid.cols-1 { grid-template-columns: 1fr; }

.action-card {
  border-radius: 18px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 14px;
  text-decoration: none;
  cursor: pointer;
  transition: all 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}
.action-card:hover { transform: translateY(-3px); }
.action-card:active { transform: translateY(-1px); }

.action-primary {
  background: linear-gradient(135deg, #0a9e70 0%, #0d8a64 100%);
  color: #ffffff;
  border: 1px solid rgba(255, 255, 255, 0.18);
  box-shadow: 0 10px 24px rgba(10, 158, 112, 0.28);
}
.action-primary:hover {
  box-shadow: 0 14px 28px rgba(10, 158, 112, 0.38);
  filter: brightness(1.04);
}
.action-secondary {
  background: #ffffff;
  color: var(--vm-text);
  border: 1.5px solid #dce3ec;
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.04);
}
.action-secondary:hover {
  border-color: #0096c7;
  background: #f5fcff;
  box-shadow: 0 10px 22px rgba(0, 150, 199, 0.12);
}
.action-launch {
  background: #ffffff;
  color: var(--vm-text);
  border: 1.5px solid #dce3ec;
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.04);
}
.action-launch:hover {
  border-color: #4e6d8c;
  background: #f4f7fb;
  box-shadow: 0 10px 22px rgba(78, 109, 140, 0.12);
}
.action-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.action-icon {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.action-primary .action-icon { background: rgba(255, 255, 255, 0.2); color: #ffffff; }
.action-secondary .action-icon { background: #e0f5ff; color: #0369a1; }
.action-launch .action-icon { background: #eef2f7; color: #36506b; }
.size-pill {
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
}
.action-primary .size-pill { background: rgba(255, 255, 255, 0.2); color: #ffffff; }
.action-secondary .size-pill { background: #f1f5f9; color: #475569; }
.action-launch .size-pill { background: #eef2f7; color: #4e6d8c; }
.action-title { font-size: 15px; font-weight: 800; }
.action-desc { font-size: 12px; margin-top: 2px; }
.action-primary .action-desc { color: rgba(255, 255, 255, 0.84); }
.action-secondary .action-desc, .action-launch .action-desc { color: #64748b; }

/* Release Notes */
.notes-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.notes-count {
  font-size: 12px;
  font-weight: 600;
  color: #94a3b8;
}
.notes-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.note-item {
  background: #f8fafc;
  border: 1px solid #e8edf3;
  border-radius: 14px;
  padding: 12px 16px;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.note-item:hover {
  background: #ffffff;
  border-color: #d2dce7;
}
.note-num {
  width: 24px;
  height: 24px;
  border-radius: 8px;
  background: #e6edf5;
  color: #36506b;
  font-size: 12px;
  font-weight: 800;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-top: 1px;
}
.note-text {
  margin: 0;
  font-size: 14px;
  color: #334155;
  line-height: 1.65;
}
.empty-notes {
  padding: 20px;
  text-align: center;
  font-size: 13px;
  color: #64748b;
  background: #f8fafc;
  border: 1px dashed #cbd5e1;
  border-radius: 14px;
}

/* Footer */
.page-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 6px 0;
  font-size: 12px;
  color: #64748b;
}
.footer-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.footer-brand { font-weight: 800; color: #36506b; }
.footer-right {
  display: flex;
  align-items: center;
  gap: 8px;
}
.url-chip {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 11.5px;
  background: #ffffff;
  padding: 5px 10px;
  border-radius: 8px;
  border: 1px solid #e2e8f0;
  color: #4e6d8c;
}
.copy-btn {
  padding: 5px 12px;
  border-radius: 8px;
  border: 0;
  background: #eef2f7;
  color: #36506b;
  font-size: 11.5px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.15s ease;
}
.copy-btn:hover {
  background: #4e6d8c;
  color: #ffffff;
}

/* Toast */
.toast {
  display: none;
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 100;
  padding: 10px 18px;
  border-radius: 16px;
  background: #0f192e;
  color: #ffffff;
  font-size: 13px;
  font-weight: 600;
  box-shadow: 0 12px 30px rgba(15, 25, 46, 0.35);
  border: 1px solid rgba(255, 255, 255, 0.12);
  align-items: center;
  gap: 10px;
}
.toast.show { display: flex; }

/* Responsive */
@media (max-width: 920px) {
  .workspace-shell { grid-template-columns: 1fr; }
  .version-rail { border-right: 0; border-bottom: 1px solid #e6eaf0; }
  .rail-list { max-height: 260px; }
}
@media (max-width: 680px) {
  .header-inner { padding: 0 16px; }
  .brand-text, .hide-sm { display: none; }
  .main-wrap { padding: 16px 14px 24px; }
  .channel-bar { grid-template-columns: 1fr; }
  .action-grid, .action-grid.cols-2 { grid-template-columns: 1fr; }
  .detail-stage { padding: 20px; }
}
</style>
</head>
<body>

<header class="app-header">
  <div class="header-inner">
    <div class="brand-group">
      <div class="brand-logos">
        <img src="_assets/logo.png" alt="GD4" onerror="this.style.display='none'">
        <div class="logo-divider"></div>
        <img src="_assets/logo6.png" alt="CNKP" onerror="this.style.display='none'">
      </div>
      <div class="brand-text">
        <div class="brand-title-row">
          <span class="brand-title">${productName}</span>
          <span class="brand-target-tag">${targetUpper}</span>
        </div>
        <div class="brand-sub">Software Deployment Center</div>
      </div>
    </div>

    <div class="header-right">
      <div class="glass-pill hide-sm">
        <span class="pulse-dot"></span>
        <span>Deploy Completed</span>
      </div>
      <div class="glass-pill">
        <span class="muted hide-sm">Latest</span>
        <span class="accent tabular">v${latestVersion}</span>
      </div>
    </div>
  </div>
</header>

<main class="main-wrap">
  <div class="workspace-shell">
    <aside class="version-rail">
      <div class="rail-header">
        <div>
          <h2>เลือกเวอร์ชันโปรแกรม</h2>
          <p>คลิกเพื่อดูรายละเอียดและดาวน์โหลด</p>
        </div>
        <span class="count-pill tabular" id="totalBadge">${versionRecords.length} รุ่น</span>
      </div>

      <div class="search-box">
        <svg style="color:#94a3b8;flex-shrink:0" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="8"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
        </svg>
        <input id="searchInput" type="text" placeholder="ค้นหาเลขเวอร์ชัน หรือฟีเจอร์..." oninput="renderRail()">
      </div>

      <div id="versionRailList" class="rail-list"></div>

      <div class="rail-footer">
        <span>สถานะเซิร์ฟเวอร์</span>
        <span class="rail-status">
          <span class="rail-status-dot"></span>
          พร้อมใช้งาน (100%)
        </span>
      </div>
    </aside>

    <section id="detailStage" class="detail-stage"></section>
  </div>

  <footer class="page-footer">
    <div class="footer-left">
      <span class="footer-brand">${description}</span>
      <span>&bull;</span>
      <span>${authorName}</span>
      ${authorEmail ? `<span>&bull;</span><span>${authorEmail}</span>` : ''}
    </div>
    ${publisherURL ? `
    <div class="footer-right">
      <span class="url-chip" id="footerUrl">${publisherURL}</span>
      <button type="button" class="copy-btn" onclick="copyUrl()">คัดลอกลิงก์</button>
    </div>` : ''}
  </footer>
</main>

<div id="toast" class="toast">
  <span class="pulse-dot" style="animation:none"></span>
  <span id="toastText"></span>
</div>

<script>
const PAGE = ${safeJson};
let selectedVersion = PAGE.latestVersion;
let toastTimer = null;

function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function selectVersion(ver) {
  selectedVersion = ver;
  renderRail();
  renderDetail();
}

function renderRail() {
  const q = (document.getElementById('searchInput').value || '').trim().toLowerCase();
  const items = PAGE.versions.filter(v =>
    !q ||
    v.version.toLowerCase().includes(q) ||
    (v.title || '').toLowerCase().includes(q) ||
    (v.highlights || []).some(h => h.toLowerCase().includes(q))
  );

  const el = document.getElementById('versionRailList');
  if (!items.length) {
    el.innerHTML = '<div class="empty-notes">ไม่พบเวอร์ชันที่ค้นหา</div>';
    return;
  }

  el.innerHTML = items.map(item => {
    const isLatest = item.version === PAGE.latestVersion;
    const isActive = item.version === selectedVersion;
    return \`
      <button type="button" class="rail-item \${isActive ? 'active' : ''}" onclick="selectVersion('\${esc(item.version)}')">
        <div class="rail-item-top">
          <div class="rail-ver-wrap">
            <span class="rail-ver tabular">v\${esc(item.version)}</span>
            \${isLatest ? '<span class="latest-tag">LATEST</span>' : ''}
          </div>
          <span class="rail-date tabular">\${esc(item.date)}</span>
        </div>
        <div class="rail-title">\${esc(item.title)}</div>
      </button>
    \`;
  }).join('');
}

function renderDetail() {
  const item = PAGE.versions.find(v => v.version === selectedVersion) || PAGE.versions[0];
  if (!item) return;

  const isLatest = item.version === PAGE.latestVersion;
  const actions = [];

  if (item.hasSetup) {
    actions.push(\`
      <a class="action-card action-primary" href="\${encodeURIComponent(item.version)}/setup.exe" download>
        <div class="action-top">
          <div class="action-icon">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
          </div>
          \${item.setupSize ? '<span class="size-pill tabular">' + esc(item.setupSize) + '</span>' : ''}
        </div>
        <div>
          <div class="action-title">Install Setup</div>
          <div class="action-desc">ตัวติดตั้งมาตรฐาน (.exe)</div>
        </div>
      </a>
    \`);
  }

  if (item.hasPortable) {
    actions.push(\`
      <a class="action-card action-secondary" href="\${encodeURIComponent(item.version)}/portable.exe" download>
        <div class="action-top">
          <div class="action-icon">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path>
              <polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline>
              <line x1="12" y1="22.08" x2="12" y2="12"></line>
            </svg>
          </div>
          \${item.portableSize ? '<span class="size-pill tabular">' + esc(item.portableSize) + '</span>' : ''}
        </div>
        <div>
          <div class="action-title">Portable (.exe)</div>
          <div class="action-desc">เปิดใช้ได้ทันที ไม่ต้องติดตั้ง</div>
        </div>
      </a>
    \`);
  }

  if (isLatest && item.hasExe) {
    actions.push(\`
      <a class="action-card action-launch" href="\${encodeURIComponent(item.version)}/\${encodeURIComponent(PAGE.productName)}.exe">
        <div class="action-top">
          <div class="action-icon">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="5 3 19 12 5 21 5 3"></polygon>
            </svg>
          </div>
          <span class="size-pill">Direct</span>
        </div>
        <div>
          <div class="action-title">Launch Latest</div>
          <div class="action-desc">เปิดโปรแกรมรุ่นล่าสุดทันที</div>
        </div>
      </a>
    \`);
  }

  const gridClass = actions.length === 1 ? 'cols-1' : (actions.length === 2 ? 'cols-2' : '');
  const notesHtml = item.highlights && item.highlights.length
    ? \`<div class="notes-list">\${item.highlights.map((n, i) => \`
        <div class="note-item">
          <span class="note-num tabular">\${i + 1}</span>
          <p class="note-text">\${esc(n)}</p>
        </div>
      \`).join('')}</div>\`
    : '<div class="empty-notes">ไม่มีบันทึกรายละเอียดเพิ่มเติมสำหรับเวอร์ชันนี้</div>';

  document.getElementById('detailStage').innerHTML = \`
    <div class="stage-inner">
      <div class="release-banner">
        <div class="banner-content">
          <div class="banner-meta">
            \${isLatest
              ? '<span class="badge-latest-banner"><span class="pulse-dot" style="width:6px;height:6px;animation:none"></span>เวอร์ชันล่าสุด (แนะนำ)</span>'
              : '<span class="badge-archive-banner">เวอร์ชันย้อนหลัง</span>'
            }
            <span class="banner-build tabular">\${isLatest ? 'Build ' + esc(PAGE.buildTime) : 'เผยแพร่เมื่อ ' + esc(item.date)}</span>
          </div>
          <div class="banner-ver-row">
            <h1 class="banner-ver tabular">v\${esc(item.version)}</h1>
            <span class="banner-edition">\${esc(PAGE.target)} Edition</span>
          </div>
          <p class="banner-title">\${esc(item.title)}</p>
        </div>
      </div>

      <div>
        <div class="section-label">เลือกวิธีการติดตั้ง / ใช้งาน</div>
        <div class="action-grid \${gridClass}">\${actions.join('')}</div>
      </div>

      <div style="flex:1;display:flex;flex-direction:column;">
        <div class="notes-header">
          <div class="section-label" style="margin:0">รายการปรับปรุงในรุ่นนี้ (Release Notes)</div>
          <span class="notes-count tabular">\${(item.highlights || []).length} รายการ</span>
        </div>
        \${notesHtml}
      </div>
    </div>
  \`;
}

function copyUrl() {
  const url = PAGE.publisherURL || window.location.href;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).then(() => showToast('คัดลอกลิงก์แล้ว: ' + url)).catch(() => fallbackCopy(url));
  } else {
    fallbackCopy(url);
  }
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch (e) {}
  document.body.removeChild(ta);
  showToast('คัดลอกลิงก์แล้ว: ' + text);
}

function showToast(msg) {
  const el = document.getElementById('toast');
  document.getElementById('toastText').textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

renderRail();
renderDetail();
</script>
</body>
</html>
`;

    // =========================
    // WRITE INDEX.HTML
    // =========================
    const deployIndex =
      path.join(outRoot, 'deploy-index.html');

    const indexFile =
      path.join(outRoot, 'index.html');

    await fs.writeFile(deployIndex, htmlContent);

    await fs.copy(deployIndex, indexFile, {
      overwrite: true
    });

    console.log(`✅ index.html updated`);

    // =========================
    // CREATE DESKTOP SHORTCUT
    // =========================
    if (portalOut) {
      console.log(`✅ Portal files written to ${outRoot}`);
      return;
    }
    const desktopPath =
      path.join(os.homedir(), 'Desktop', `${productName} (${target.toUpperCase()}).lnk`);

    const appExePath =
      path.join(targetDeployPath, latestVersion, `${productName}.exe`);

    const iconPath =
      path.join(__dirname, 'src', 'assets', 'logo.png');

    const psScript = `
      $WshShell = New-Object -ComObject WScript.Shell
      $Shortcut = $WshShell.CreateShortcut('${desktopPath}')
      $Shortcut.TargetPath = '${appExePath}'
      $Shortcut.WorkingDirectory = '${path.join(targetDeployPath, latestVersion)}'
      $Shortcut.WindowStyle = 1
      $Shortcut.IconLocation = '${iconPath}'
      $Shortcut.Save()
    `;

    execSync(
      `powershell -ExecutionPolicy Bypass -Command "${psScript}"`
    );

    console.log(`✅ Desktop shortcut created`);

    console.log(``);
    console.log(`====================================`);
    console.log(`✅ DEPLOY SUCCESS (${target.toUpperCase()})`);
    console.log(`Deployed Version : ${version}`);
    console.log(`Server Latest    : ${latestVersion}`);
    console.log(`Build            : ${now}`);
    console.log(`URL              : ${publisherURL}`);
    console.log(`====================================`);

  } catch (err) {

    console.error(`❌ Deploy failed`);
    console.error(err);

    process.exit(1);
  }
}

deploy();