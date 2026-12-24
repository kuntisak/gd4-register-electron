# Gd4-Register-Electron

Desktop program for the GD4 **registration point**. It:

- polls the server every few seconds (`pollSeconds`, default 10) for the next prescription of this computer and prints its **guide sheet** automatically ("หยุดรับ Auto" pauses it);
- pairs a prescription with a basket (scan the guide-sheet barcode, scan the basket, save) and prints the drug **stickers**;
- closes the job (ปิดงาน), reprints guide sheets / stickers, changes the basket of a prescription (Basket Management);
- keeps a local history of what this machine printed and registered;
- updates itself from a web folder.

Angular 21 (renderer) + Electron 41 (main process). Not related to the LED cabinet program; it only shares the backend (`robot_backend`).

## Run, test, build

```bash
npm install
npm start                 # Angular dev server on :5200 + Electron with hot reload
npm test                  # Vitest unit tests (ng test --watch=false, headless Chromium)
npm run build             # main process (tsc) + Angular build into dist/
npm run electron:build:win  # Windows Setup (NSIS) + Portable exe into release/
```

In development nothing is sent to a printer: guide sheets and stickers are saved as PDF files in `dev-prints/` (the newest 50 are kept, git-ignored, may hold patient data). To print on the real printer in development set `GD4_DEV_PRINT=printer` before `npm start`. An installed or portable program always uses the printer.

The packaged files are named `Gd4-Register-Electron Setup <version>.exe` and `Gd4-Register-Electron <version>.exe` (portable). App id `com.gd4.register`, so it installs next to the LED program without colliding.

## Deploy and auto-update

```bash
npm run deploy:winapp:register
```

bumps the patch version (`scripts/version-update.js register`, never below the highest version already on the server), builds, and copies the exe files plus `version.json` to `deploy.register.targetDeployPath` (`\\172.16.11.4\install\register`), published at `http://172.16.11.4/register`.

At start the program reads `<updateUrl>/version.json`; if the version is newer it shows a banner, downloads the Setup (installed copy) or Portable exe (portable copy) and installs it after the user confirms. The update URL is taken from the settings page (`updateUrl`), else from `app/package.json`, else `http://172.16.11.4/register`.

## Where settings and data live

Everything is stored as JSON in Electron's **userData** folder, which is named after the app name. The packaged `app/package.json` has `name` `gd4-register-electron` and no `productName`, so on Windows this is `%APPDATA%\gd4-register-electron\`:

| File | Content |
|---|---|
| `register-settings.json` | settings page (server URL, update URL, pollSeconds, autoReceive, printers, paper sizes, copies, templates) |
| `register-history.json` | local history (History button) |
| `register-printlog.json` | guide sheets already printed today / sticker counter |

Settings are kept on uninstall (`nsis.deleteAppDataOnUninstall: false`); delete the folder manually to reset. A missing or corrupt settings file falls back to the defaults (server `http://172.16.11.2:6426`). `npm start` outside Electron uses `./DB` instead.

## Settings page (⚙ in the header)

- **Server**: server URL and update URL (must be `http://` or `https://`), poll interval (3–600 s; applied immediately after saving), start with Auto on/off.
- **ใบนำทาง / สติกเกอร์**: printer (list from Windows), width 20–120 mm, height 20–500 mm (guide sheet may be `auto` for a continuous roll), copies 1–10, and the template.

Nothing is stored until **บันทึก** is pressed; if the file cannot be written an error is shown and the form keeps your edits.

### Editing templates

Templates are [Handlebars](https://handlebarsjs.com/guide/) HTML. The editor shows a live preview with sample data at the real paper width.

- A template that does not compile (e.g. an unclosed `{{#each}}`) or is empty shows the error and **cannot be saved**.
- `<script>`, `on*=` attributes, external links and network access are removed / blocked when printing; use inline `<style>` and `data:` images only.
- **คืนค่าเริ่มต้น** goes back to the built-in template (the saved value becomes empty = "use default").
- **ทดสอบพิมพ์** prints the sample on the chosen printer.
- **Export / Import** saves or loads both templates with their paper settings as one `.json` file (`{ "sticker": {...}, "guide": {...} }`). An imported file is checked (shape, template compiles) and its numbers are clamped to the ranges above; it is applied to the form and stored only when you press บันทึก.
- If a saved template fails at print time, the program prints with the default template and shows a warning.

Helpers: `{{thaidate value}}` → `05 ม.ค. 2569`, `{{time value "HH:mm"}}`, `{{#if (eq a b)}}`. Use `{{{barcodeSvg}}}` (three braces) for the guide-sheet barcode SVG; everything else with two braces (escaped).

**Guide sheet fields**: `_id`, `prescriptionno`, `patientname`, `hn`, `vn`, `qn`, `age`, `sex`, `weight`, `height`, `rightname`, `wardname`, `doctorname`, `doctorouttypedesc`, `labs`, `zone`, `isExpress`, `confirmuserid`, `genDate`, `genTime`, `printDate`, `printTime`, `pageNo`, `pageCount`, `qrDataUrl`, `barcodeValue`, `barcodeSvg`, and the list `drugs` with `orderitemcode`, `orderitemname`, `orderqty`, `orderunitcode`, `orderunitdesc`, `shelfzone`, `shelfname`, `usage`.

**Sticker fields** (inside `{{#each labels}}`, one sticker per label): `qrDataUrl`, `rduQrDataUrl`, `seq`, `seqmax`, `hn`, `vn`, `ordercreatedate`, `patientname`, `drugName`, `qty`, `unit`, `nameTh`, `hasNameTh`, `instruction`, `frequency`, `freetext1`, `freetext2`, `freetext3`, `freetext5`, `store`, `poison`, `pregnancy`, `edned`, `location`, `printDate`.

Example guide sheet:

```html
<style>body { font-family: Tahoma; font-size: 12px; } td { padding: 1px 3px; }</style>
<h3>{{patientname}} HN {{hn}} VN {{vn}}</h3>
<img src="{{qrDataUrl}}" style="width:25mm">
<table>
  {{#each drugs}}
  <tr><td>{{orderitemname}}</td><td>{{orderqty}} {{orderunitcode}}</td></tr>
  <tr><td colspan="2">{{usage}}</td></tr>
  {{/each}}
</table>
<div>พิมพ์ {{printDate}} {{printTime}}</div>
{{{barcodeSvg}}}
```

## Backend endpoints used

All on the configured server URL (existing `robot_backend` endpoints, nothing new):

| Endpoint | Use |
|---|---|
| `POST /master/login/user`, `POST /master/login` | login |
| `POST /order/device/all` | name of this computer's device |
| `POST /packagemaster/order/firstzone` | next prescription to print / register |
| `POST /packagemaster/countzone` | waiting / total counters |
| `POST /packagemaster/order/itemidentify` | scanned guide-sheet barcode → prescription |
| `POST /packagemaster/order/basketrfid`, `POST /process/getnumberbasket` | basket lookup by RFID / number |
| `POST /packagemaster/updatepackagemaster/update` | write basket + register user/time on the package rows |
| `POST /order/updaterxopd` | write register user/time on the prescription |
| `POST /order/orderendjob` | ปิดงาน |
| `POST /packagemaster/order/orderbasket` | reprint / basket management lookups |
