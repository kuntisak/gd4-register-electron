const fs = require('fs-extra');
const path = require('path');
const { execSync } = require('child_process');
const os = require('os');

async function deploy() {
  try {

    // =========================
    // TARGET (opd / ipd)
    // =========================
    const target = process.argv[2];

    if (!target) {
      throw new Error("❌ Please specify deploy target: opd or ipd (e.g. node deploy-winapp.js opd)");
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

    const productName = pkg.build?.productName || "LED";

    if (!targetDeployPath) {
      throw new Error(`❌ targetDeployPath not found for target "${target}"`);
    }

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

    const setupFile = releaseFiles.find(f =>
      f.toLowerCase().includes('setup') &&
      f.toLowerCase().endsWith('.exe')
    );

    if (setupFile) {

      const installerSource = path.join(releaseDir, setupFile);

      const installerDest = path.join(versionPath, 'setup.exe');

      await fs.copy(installerSource, installerDest, {
        overwrite: true
      });

      console.log(`✅ Installer copied`);
    }

    // =========================
    // READ ALL VERSIONS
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

    // =========================
    // VERSION SELECT HTML
    // =========================
    const versionOptionsHtml = versions.map(v => `
      <option value="${v}">
        ${v}
      </option>
    `).join('\n');

    // =========================
    // HTML PAGE
    // =========================
    const htmlContent = `
<!DOCTYPE html>
<html lang="en">

<head>

<meta charset="UTF-8">

<title>${productName} Deployment (${target.toUpperCase()})</title>

<style>

*{
  box-sizing:border-box;
}

body{
  margin:0;
  font-family:Segoe UI,Arial,sans-serif;
  background:#ececec;
}

header{
  background:#173c7d;
  color:white;
  text-align:center;
  padding:30px;
}

header h1{
  margin:0;
  font-size:54px;
}

.version-box{
  margin-top:12px;
  display:inline-block;
  border:3px solid orange;
  padding:6px 30px;
  font-size:30px;
  font-weight:bold;
}

.build-date{
  margin-top:8px;
  font-size:20px;
}

.container{
  max-width:1200px;
  margin:40px auto;
  background:white;
  border-radius:20px;
  padding:40px;
  box-shadow:0 0 20px rgba(0,0,0,0.15);
}

.section-title{
  font-size:40px;
  margin-bottom:30px;
  font-weight:bold;
}

.button-group{
  display:flex;
  gap:20px;
  flex-wrap:wrap;
}

.btn{
  background:#173c7d;
  color:white;
  text-decoration:none;
  padding:16px 30px;
  border-radius:10px;
  font-size:24px;
  font-weight:bold;
  transition:0.3s;
}

.btn:hover{
  background:#2854a8;
}

.progress-bar{
  width:100%;
  background:#d9d9d9;
  height:40px;
  border-radius:10px;
  overflow:hidden;
  margin-top:40px;
}

.progress{
  width:100%;
  height:100%;
  background:#173c7d;
  color:white;
  text-align:center;
  line-height:40px;
  font-size:22px;
}

.success{
  margin-top:30px;
  font-size:30px;
  color:green;
}

hr{
  margin:40px 0;
}

.version-install{
  display:flex;
  gap:20px;
  align-items:center;
}

select{
  height:50px;
  font-size:22px;
  min-width:220px;
}

.footer{
  text-align:center;
  margin-top:60px;
  color:#666;
  font-size:20px;
}

</style>

</head>

<body>

<header>

  <h1>${productName} (${target.toUpperCase()})</h1>

  <div class="version-box">
    Version ${latestVersion}
  </div>

  <div class="build-date">
    Build ${pkg.deploy?.[target]?.build || now}
  </div>

</header>

<div class="container">

  <div class="section-title">
    Latest Version
  </div>

  <div class="button-group">

    <a
      href="${latestVersion}/setup.exe"
      class="btn"
    >
      Install Latest
    </a>

    <a
      href="${latestVersion}/${productName}.exe"
      class="btn"
    >
      Launch Latest
    </a>

  </div>

  <div class="progress-bar">
    <div class="progress">
      100%
    </div>
  </div>

  <div class="success">
    ✅ Deploy completed
  </div>

  <hr>

  <div class="section-title">
    Available Versions
  </div>

  <div class="version-install">

    <select id="versionSelect">

      <option value="">
        Select Version
      </option>

      ${versionOptionsHtml}

    </select>

    <button
      class="btn"
      onclick="installVersion()"
    >
      Install Version
    </button>

  </div>

  <div class="footer">

    <div>${description}</div>

    <div>${authorName}</div>

    <div>${authorEmail}</div>

  </div>

</div>

<script>

function installVersion(){

  const version =
    document.getElementById('versionSelect').value;

  if(!version){
    alert('Please select version');
    return;
  }

  window.location.href =
    version + '/setup.exe';
}

</script>

</body>
</html>
`;

    // =========================
    // WRITE INDEX.HTML
    // =========================
    const deployIndex =
      path.join(targetDeployPath, 'deploy-index.html');

    const indexFile =
      path.join(targetDeployPath, 'index.html');

    await fs.writeFile(deployIndex, htmlContent);

    await fs.copy(deployIndex, indexFile, {
      overwrite: true
    });

    console.log(`✅ index.html updated`);

    // =========================
    // CREATE DESKTOP SHORTCUT
    // =========================
    const desktopPath =
      path.join(os.homedir(), 'Desktop', `${productName} (${target.toUpperCase()}).lnk`);

    const appExePath =
      path.join(targetDeployPath, latestVersion, `${productName}.exe`);

    const iconPath =
      path.join(__dirname, 'src', 'assets', 'led.png');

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