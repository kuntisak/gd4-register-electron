# gd4-register-electron Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `gd4-register-electron`, a separate Electron program for the registration point: print guide sheets, pair prescription↔basket, close the job, reprint guide sheet / stickers, change basket, configure printing, auto-update.

**Architecture:** Copy the clean committed tree of `gd4-led-electron` branch `semed` into a new project at `d:\robot_gd4\gd4-register-electron`, strip all LED/cabinet code, add auto-update files from branch `main`. Angular 21 standalone components + signals-free services where the LED code already has them; Electron main process keeps the existing print IPC (`print-silent`, `print-preview`, `get-printers`). Logic that can be tested without a screen (settings merge, queue reconcile, guide-sheet HTML, scan buffer, register flow) lives in plain `.ts` files with Vitest specs.

**Tech Stack:** Angular 21, Electron 41, TypeScript, Vitest (`ng test --watch=false`), dayjs, qrcode, pdf-to-printer, electron-builder (NSIS + portable).

**Spec:** `docs/superpowers/specs/2026-12-15-gd4-register-electron-design.md` (in the LED repo, copied into the new project by Task 1). Old WinForms screenshot = layout reference only.

## Global Constraints

- New project lives at `d:\robot_gd4\gd4-register-electron`, its own git repo. Never modify `gd4-led-electron` (except committing this plan/spec) and never edit `robot_backend` — the program only uses endpoints that already exist there (see Task 5/6).
- Windows desktop, screen about 1552×936. UI text is Thai; layout follows the old program (top menu `Register Prescription` / `Basket Management`, two tables "รายการยา รอ Register" / "รายการยา Register แล้ว", button row: หยุดรับ Auto, History, ปิดงาน, เลขที่ใบสั่งยา field, Select All, UnSelect All, Reprint ใบนำทาง, Reprint Sticker).
- Barcode scanner behaves as a keyboard: keystrokes < 50 ms apart, ends with Enter; scanned value may carry the prefix `gd4|`.
- One prescription : one basket, always. Prescription ↔ whole-prescription operations only.
- Every 10 seconds (setting) poll `POST /packagemaster/order/firstzone` and `/packagemaster/countzone` with this computer's name; "หยุดรับ Auto" stops/starts the automatic guide-sheet printing. `firstzone` returns one prescription at a time, so guide sheets come out one after another as each previous prescription is paired.
- Pairing (scan basket + save) writes basket and `regisdatetime/regisuserid/regisusername` (packagemaster rows via `/packagemaster/updatepackagemaster/update`, prescription via `/order/updaterxopd`). ปิดงาน is on the Register page, pressed by the user, closes the whole prescription on screen and calls `POST /order/orderendjob` (sets `medtransferdatetime/userid/username`). The guide-sheet barcode is the prescription `_id` (= `itemidentify`), scanned with `POST /packagemaster/order/itemidentify`.
- Stickers print when the basket is paired. Reprint Sticker acts on the ticked rows.
- Server URL, update URL, printers and the two print templates (sticker, guide sheet) come from the settings page; nothing hard-coded. Templates are editable Handlebars HTML with live preview; the default sticker template must reproduce today's LED sticker exactly; the default guide-sheet template reproduces the user's sample sheet (narrow tall roll: header, QR, VN, patient block, drug table with usage, footer, linear barcode).
- Print and preview windows render user-editable HTML: no script, no Node access (`nodeIntegration: false`, `contextIsolation: true`, `<script>` and `on*=` attributes stripped).
- Default server `http://192.168.34.246:6426` (assumed same `robot_backend`, unconfirmed). Default update URL `http://172.16.11.4/register`.
- App id `com.gd4.register`, product name `Gd4-Register-Electron`, package name `gd4-register-electron` (must differ from LED so installs/updates never collide). Default installer Setup, Portable selectable.
- History is local to the machine. Login reuses the LED auth endpoints (`/master/login/user`, `/master/login`).

## Review Focus

Inputs the spec implies but no task would otherwise test (each has a test inside the owning task):

1. Scanner sends `gd4|<code>`, trailing spaces, or two scans back-to-back → still resolves the right prescription / basket (Task 7).
2. Server unreachable during the 10-second fetch → keep the current list, show offline, resume by itself (Task 5).
3. Guide-sheet print fails (printer off) → not recorded as printed, retried on the next poll, printed exactly once after success; the same prescription returned by every poll is never printed twice (Task 5).
4. ปิดงาน pressed with nothing on screen, or double-clicked → no request / exactly one request (Task 7).
5. Basket not found, or basket already holding another prescription (if the backend reveals it) → clear Thai error, nothing is written; first write fails → the second write is not sent (Tasks 6, 7).
6. Settings file missing or corrupt → defaults are used and the app still starts (Task 3).
7. A template that is broken, empty, or contains `<script>`/`onerror=` → cannot be saved if it does not compile; at print time a failing template falls back to the default and the script never runs (Tasks 4, 10).
8. A prescription with missing optional data (no lab, no weight, 40 drugs, a very long drug name, Thai text, `<` in a name) → the sheet still renders, escaped, without "undefined"/"null" text (Task 4).

---

### Task 1: Scaffold the new project from `semed` and strip LED code

**Files:**
- Create: `d:\robot_gd4\gd4-register-electron\` (whole project)
- Create: `docs/superpowers/specs/…-design.md`, `docs/superpowers/plans/…md` (copied from the LED repo)
- Modify: `package.json`, `app/package.json`, `electron-builder.json`, `angular.json`, `src/main.ts`, `src/app/app.component.*`, `src/app/core/services/index.ts`, `src/environments/*.ts`
- Delete: LED/cabinet code (list in step 3)

**Interfaces:**
- Produces: routes `/login`, `/register`, `/baskets`, `/settings` (the last three are placeholder components `RegisterComponent`, `BasketManagementComponent`, `SettingsComponent` in `src/app/pages/<name>/`), `ElectronService`, `ToastService`, `AuthService`, `OrderService`, `PrintService`, `JsondbService` kept from `semed`.

- [ ] **Step 1: Export the clean `semed` tree** (the LED working tree has unrelated modified files, so never copy from the working tree):
  `mkdir /d/robot_gd4/gd4-register-electron && cd /d/robot_gd4/gd4-led-electron && git archive c4baf96 | tar -x -C /d/robot_gd4/gd4-register-electron` (commit `c4baf96` = `semed` at design approval). Then `cd /d/robot_gd4/gd4-register-electron && git init`.
- [ ] **Step 2: Rename** package name, `appId`, `productName`, window title and `src/index.html` title to the values in Global Constraints; reset `version` in `package.json` and `app/package.json` to `1.0.0`; drop the `deploy.opd/ipd` blocks (Task 2 adds `deploy.register`).
- [ ] **Step 3: Delete** `DB/ GENORDER/ RECEIVE/ portal-out/ release/ dist/ coverage/ e2e/ docs/ regis_position.json receipt.pdf ClsSerialLED.log deploy.js deploy-winapp_bk.js .angular/`, pages `cabinet-management led-setting prescription-cabinet refill patientlist reprint map-basket` (their logic is ported in Tasks 7–9 — read them first), `home/ detail/`, services `serialled drug stock.util expiry.util inactivity logevent`, `shared/bottom-nav`, and every import of them. Remove npm dependencies that nothing imports any more (`serialport` and friends: check with `grep -rn "from '<pkg>'" src app`).
- [ ] **Step 4: Replace routes** in `src/main.ts` with `/login`, `/register`, `/baskets`, `/settings`, `''`→`/register`, `**`→`PageNotFoundComponent`; create the three placeholder components (selector `app-register`, `app-basket-management`, `app-settings`, template = page title only). Keep `HeaderComponent` and `LoginComponent`; header gets menu links to `/register` and `/baskets` and a gear linking `/settings`.
- [ ] **Step 5: Copy docs:** `mkdir -p docs/superpowers/specs docs/superpowers/plans` and copy the design + this plan from the LED repo.
- [ ] **Step 6: Verify build.** Run `npm install` then `npm run build`. Expected: both finish with no errors. Run `npm test`. Expected: passes (delete or fix leftover specs that import deleted code).
- [ ] **Step 7: Commit** `git add -A && git commit -m "scaffold gd4-register-electron from semed, strip LED code"`.

---

### Task 2: Auto-update (from branch `main`)

**Files:**
- Create: `app/updater.ts`, `app/runtime-mode.ts`, `scripts/version-update.js`, `deploy-winapp.js`, `src/app/core/services/update.service.ts`, `src/app/shared/components/update-banner/update-banner.component.ts`
- Modify: `app/main.ts`, `package.json` (`deploy.register`, scripts, `build.files`), `src/app/app.component.html` (banner)

**Interfaces:**
- Produces: IPC `updater:check`, `updater:download`, `updater:install`, events `updater:available|progress|status` (unchanged from `main`); `app/package.json` field `updateUrl` written by `version-update.js register`; `package.json` script `deploy:winapp:register`.

Get the files with `git -C /d/robot_gd4/gd4-led-electron show main:<path> > <dest>`.

- [ ] **Step 1: Copy** the six files above from `main` byte-for-byte.
- [ ] **Step 2: Make them Register-specific:** in `updater.ts` set `DEFAULT_UPDATE_URL = 'http://172.16.11.4/register'` and `FILE_PREFIX = 'Gd4-Register-Electron'`; grep `deploy-winapp.js`, `version-update.js`, `updater.ts` for `led`, `Led`, `LED`, `opd`, `ipd` and replace with the register equivalents (target name `register`, folder `register`). Add `"deploy": { "register": { "targetDeployPath": "\\\\172.16.11.4\\install\\register", "publisherURL": "http://172.16.11.4/register" } }` and script `"deploy:winapp:register": "node scripts/version-update.js register && npm run electron:build:win && node deploy-winapp.js register"`.
- [ ] **Step 3: Wire in `app/main.ts`:** `import { initAutoUpdate } from './updater'` and call it inside the `ready` handler in a try/catch exactly as `main`'s `app/main.ts` does; add `updater.js`, `runtime-mode.js` to `build.files` in `package.json`.
- [ ] **Step 4: Settings override.** The update URL default can be overridden: `resolveUpdateUrl()` first reads `<userData>/register-settings.json` key `updateUrl` (written by Task 3's settings service via IPC `settings:path`), then `app/package.json`, then the default. Test: `app/updater.spec.ts`-style pure test of an exported `pickUpdateUrl(fromSettings: string|undefined, fromPackage: string|undefined, fallback: string): string` returning the first non-empty trimmed value without trailing slashes. (Place `pickUpdateUrl` in `app/runtime-mode.ts` so it stays electron-free.)
- [ ] **Step 5: Verify.** `npm run build` passes; `npx vitest run app/runtime-mode.spec.ts` (or `npm test`) shows `pickUpdateUrl` cases pass; `node scripts/version-update.js register` (against a non-existent share it must log "Could not read server versions" and still bump) then `git checkout package.json app/package.json` to undo the bump.
- [ ] **Step 6: Commit** `"add auto-update from main"`.

---

### Task 3: Settings service and configurable server URL

**Files:**
- Create: `src/app/core/settings/register-settings.ts`, `src/app/core/settings/register-settings.spec.ts`, `src/app/core/services/settings.service.ts`
- Modify: `src/app/core/services/order.service.ts`, `auth.service.ts` (replace `http://${APP_CONFIG.api_url}:6426`), `src/environments/*.ts` (drop `api_url`), `core/services/index.ts`

**Interfaces:**
- Produces (`register-settings.ts`):
  ```ts
  export interface PrintTemplateSettings { printer: string; widthMm: number; heightMm: number | 'auto'; copies: number; template: string; }   // template = Handlebars HTML; empty string = use the default template
  export interface RegisterSettings { serverUrl: string; updateUrl: string; pollSeconds: number; autoReceive: boolean; sticker: PrintTemplateSettings; guide: PrintTemplateSettings; }
  export const DEFAULT_SETTINGS: RegisterSettings;   // serverUrl 'http://192.168.34.246:6426', updateUrl 'http://172.16.11.4/register', pollSeconds 10, autoReceive true, sticker 90×100 mm copies 1 template '', guide 80 mm × 'auto' copies 1 template ''
  export function mergeWithDefaults(raw: unknown): RegisterSettings;
  ```
- Produces (`SettingsService`, `providedIn: 'root'`): `settings: Signal<RegisterSettings>`, `load(): Promise<void>`, `save(next: RegisterSettings): Promise<void>`, `serverBase(): string` (serverUrl without trailing slash).
- Consumed by every later task.

- [ ] **Step 1: Write failing tests** in `register-settings.spec.ts`: `mergeWithDefaults(undefined)` equals `DEFAULT_SETTINGS`; `mergeWithDefaults('garbage')` and `mergeWithDefaults(null)` equal defaults (Review Focus 6); `mergeWithDefaults({ pollSeconds: 5, sticker: { widthMm: 70 } })` keeps `pollSeconds 5`, `sticker.widthMm 70`, and defaults for `sticker.heightMm` and `guide`; values of the wrong type (`pollSeconds: 'x'`, `widthMm: -3`, `template: 42`) fall back to defaults; `pollSeconds` below 3 is clamped to 3; `heightMm: 'auto'` is accepted, `heightMm: 'tall'` is not.
- [ ] **Step 2: Run** `npm test` → FAIL (module missing).
- [ ] **Step 3: Implement** `mergeWithDefaults` (deep merge, type-checked per field, numeric clamps above) and `SettingsService` storing JSON via `JsondbService.readdata/writedata('register-settings.json')` (the file lives under `APP_CONFIG.dbpath`; if that is not writable when packaged, use `app.getPath('userData')` through a new IPC `settings:path` and point `JsondbService` at it — check `dbpath` behaviour in the packaged build in Task 10).
- [ ] **Step 4: Switch** `OrderService` and `AuthService` to `inject(SettingsService).serverBase()` computed at call time (not cached at construction), and call `settings.load()` from an `APP_INITIALIZER` before first route renders.
- [ ] **Step 5: Run** `npm test` → PASS; `npm run build` → OK.
- [ ] **Step 6: Commit** `"add settings service and configurable server url"`.

---

### Task 4: Template engine for guide sheet and sticker (default sticker = today's output)

**Files:**
- Create: `src/app/core/print/template-engine.ts`, `template-engine.spec.ts`, `src/app/core/print/default-templates.ts`, `src/app/core/print/print-context.ts`, `print-context.spec.ts`, `src/app/core/print/sanitize.ts`, `sanitize.spec.ts`, `src/app/core/print/__fixtures__/sticker-golden/*.html` and `__fixtures__/device-packages.json`, `__fixtures__/sample-rx.ts`
- Modify: `src/app/core/services/print.service.ts`, `app/main.ts` (`print-silent`, `print-preview`)
- Add dependencies: `handlebars`, `jsbarcode` (SVG output, no canvas)

**Interfaces:**
- Consumes: `PrintTemplateSettings` (Task 3).
- Produces:
  ```ts
  // template-engine.ts
  export function compileTemplate(source: string): { ok: true; render: (ctx: object) => string } | { ok: false; error: string };
  // print-context.ts  (async because QR/barcode images are generated before the sync render)
  export interface GuideContext { /* every field the default guide template uses; see step 3 */ }
  export interface StickerContext { /* every field the current sticker uses; see step 4 */ }
  export function buildGuideContext(rx: any, now?: Date): Promise<GuideContext>;
  export function buildStickerContext(rx: any, drug: any, line: any, now?: Date): Promise<StickerContext>;
  // sanitize.ts
  export function sanitizeHtml(html: string): string;   // removes <script>…</script>, on*= attributes, javascript: URLs
  // default-templates.ts
  export const DEFAULT_GUIDE_TEMPLATE: string; export const DEFAULT_STICKER_TEMPLATE: string;
  // PrintService
  printGuideSheet(rx: any, preview?: boolean): Promise<{ success: boolean; error?: string }>;
  printMedicationLabels(labels: { rx: any; drug: any }[], printerName?: string, preview?: boolean): Promise<{ success: boolean; error?: string }>;  // same signature as today
  renderTemplatePreview(kind: 'guide' | 'sticker', source: string, cfg: PrintTemplateSettings): Promise<{ ok: true; html: string } | { ok: false; error: string }>;   // used by Task 10
  ```
  `getEffectiveTemplate(cfg: PrintTemplateSettings, fallback: string)` = `cfg.template.trim() || fallback`.

- [ ] **Step 1: Capture the real data** (once). With the server reachable, curl for this computer's name: `POST /packagemaster/order/firstzone { computername }`, `POST /packagemaster/countzone { computername }`, and `POST /packagemaster/order/itemidentify { computername, itemidentify: <the _id from firstzone> }`. Save trimmed copies as `__fixtures__/{firstzone,countzone,itemidentify}.json`. Write down the field names for: prescription number, patient name, HN, VN, queue no., age, weight, height, right to treatment (สิทธิ), clinic, labs, zone/room, express flag, gen/print time, confirming pharmacist, drug rows (location, name, quantity, unit, usage), `basketid`. The guide barcode content is the prescription `_id` (= `itemidentify`, confirmed from `cronInterface.js`). If the server is not reachable, stop and ask the user for sample responses — do not guess field names. Also ask the user for the hospital name/room text for the default header if it is not in the data.
- [ ] **Step 2: Golden files for the sticker (before changing anything).** In the copied `print.service.ts`, write a throwaway script/test that calls the existing `generateMedicationLabelDocumentHtml` for 3 fixtures built from the real data (a normal drug; a drug with `sticker.items` of several lines; a drug with an `rdu` QR) with QR generation stubbed to a fixed data URL, and save the three results as `__fixtures__/sticker-golden/{normal,multiline,rdu}.html` (whitespace-normalised). These are the "today's sticker" contract.
- [ ] **Step 3: Write failing tests.**
  - `template-engine.spec.ts`: `{{name}}` renders; `<b>` in a value is escaped; `{{#each drugs}}{{name}}{{/each}}` loops; `{{#if lab}}…{{/if}}` hides a missing field; a missing field renders as empty, never `undefined`/`null` (Review Focus 8); `compileTemplate('{{#each x}}')` returns `{ ok:false }` with an error message; helper `{{thaidate value}}` formats `2026-12-15` as `15 ธ.ค. 2569` and `{{time value 'HH:mm:ss'}}` formats a time.
  - `sanitize.spec.ts`: `<script>alert(1)</script>` removed; `<img src=x onerror="…">` loses the `onerror`; `<a href="javascript:…">` loses the href; normal `<style>`, `<img src="data:image/…">` and inline `style=` survive (Review Focus 7).
  - `print-context.spec.ts`: guide context for the fixture has non-empty QR data URL and SVG barcode; a prescription with no lab/weight gives empty strings, 40 drugs all present, a name with `<` untouched (escaping happens in the template).
  - Golden test: rendering `DEFAULT_STICKER_TEMPLATE` with `buildStickerContext` of each fixture equals the matching golden file after whitespace normalisation.
  - Guide test: rendering `DEFAULT_GUIDE_TEMPLATE` with the fixture contains the hospital header, prescription number, patient name, HN, every drug name, the QR `<img>` and the barcode `<svg`.
- [ ] **Step 4: Run** `npm test` → FAIL.
- [ ] **Step 5: Implement** `compileTemplate` (Handlebars `create()` instance, `noEscape: false`, `strict: false`, helpers `thaidate`, `time`, `eq`), `sanitizeHtml`, the two context builders (QR via `qrcode.toDataURL`, barcode via `JsBarcode` Code128 → SVG string/data URL), and the two default templates: the sticker one is the current `generateLabelHtml` markup with its values replaced by placeholders (read it in `print.service.ts` before deleting it); the guide one reproduces the sample sheet layout (80 mm wide). Delete the old hard-coded `generateReportHtml`/`generateLabelHtml`/`generateMedicationLabelDocumentHtml`.
- [ ] **Step 6: Wire printing.** `printMedicationLabels` and `printGuideSheet` build contexts, render `getEffectiveTemplate(...)`, run `sanitizeHtml`, wrap in a document with `@page { size: <w>mm <h>mm; margin:0 }`, and invoke `print-silent` with `{ width: widthMm/25.4, height: heightMm/25.4 }` and the configured printer, repeated `copies` times. If the effective template fails to compile or render, log it, render the default template instead and surface a toast (Review Focus 7); a failing default is a real error and is returned as `{ success:false }`. For `heightMm === 'auto'` the guide is measured in the print window with `webContents.executeJavaScript('document.documentElement.scrollHeight')` (px → inches at 96 dpi) before `printToPDF`.
- [ ] **Step 7: Harden the windows.** In `app/main.ts` set the print and preview `BrowserWindow`s to `nodeIntegration: false, contextIsolation: true, sandbox: true`; the main window is unchanged. Every print window loads sanitised HTML only.
- [ ] **Step 8: Run** `npm test` → PASS (golden tests green means the sticker is unchanged); `npm run build` → OK. Manual: run `npm start`, print-preview a sticker and a guide sheet from the fixture and compare with the user's photo; print one real sticker on the Zebra and confirm it matches an LED-printed one.
- [ ] **Step 9: Commit** `"template engine, default sticker (unchanged) and guide sheet templates"`.

---

### Task 5: Queue service — poll `firstzone`, counters, auto-print the guide sheet

**Files:**
- Create: `src/app/core/register/queue-poller.ts`, `queue-poller.spec.ts`, `src/app/core/services/register-queue.service.ts`, `src/app/core/register/sequential-runner.ts`, `sequential-runner.spec.ts`, `src/app/core/register/print-log.ts` (local file via `JsondbService`, `register-printlog.json`: guide sheets already printed + stickers printed count, per day, pruned after 2 days)
- Modify: `src/app/core/services/order.service.ts`

**Interfaces:**
- Consumes: `SettingsService`, `PrintService.printGuideSheet(rx)` (Task 4), existing backend endpoints below.
- Produces:
  ```ts
  // OrderService additions (base = settings.serverBase(); computerName = os hostname via ElectronService)
  getNextRegister(computerName: string): Observable<any>;   // POST /packagemaster/order/firstzone { computername }  → { status: 200, data: [rx with packagemaster] } | { status: 201, data: [] }
  getRegisterCounts(computerName: string): Observable<any>; // POST /packagemaster/countzone { computername } → { status: 200, data: [{ jobscount, jobstotal }] }
  // queue-poller.ts (pure)
  export function nextToPrint(fetched: any | null, printed: ReadonlySet<string>): any | null;   // the rx when its _id is not in printed, else null
  export class SequentialRunner { enqueue<T>(job: () => Promise<T>): Promise<T>; }   // strictly one after another; a failed job never blocks the next
  // RegisterQueueService (root): offline: Signal<boolean>; autoOn: Signal<boolean>;
  //   counts: Signal<{ waiting: number; total: number; stickers: number }>;   // waiting = jobscount, total = jobstotal, stickers = local count today
  //   start(): void; stop(): void; setAuto(on: boolean): void; refresh(): Promise<void>; addStickers(n: number): void;
  ```

**How the real backend behaves (read from `robot_backend/opd_api/Apps/packagemaster.js`):** `firstzone` returns only the single next prescription of today for this computer's device codes (`firstzone` in the device's `deviceCode`s, `itemidentify` set, not void/handed-over/checked-out, `regisdatetime` empty), express first, then by gen time, and it keeps returning the same one until its `regisdatetime` is written (done by pairing, Task 7). So guide sheets come out one at a time: the next one prints after the previous prescription has been paired. The guide barcode is the prescription `_id` (= `itemidentify`).

- [ ] **Step 1: Reuse the fixtures** `src/app/core/print/__fixtures__/{firstzone,countzone,itemidentify}.json` captured in Task 4 step 1 for the tests below.
- [ ] **Step 2: Write failing tests.** `queue-poller.spec.ts`: `nextToPrint(null, …)` → null; unseen `_id` → that rx; `_id` in `printed` → null. `sequential-runner.spec.ts`: three jobs enqueued together run in order (fake timers), a job that rejects does not stop the following ones and its rejection reaches only its own caller. `register-queue.service.spec.ts` with mocked `OrderService`/`PrintService`/print log: (a) first poll with a new rx prints exactly once and records its `_id`; (b) the same rx returned on the next polls is not printed again; (c) print fails once → not recorded, retried on the next poll, printed exactly once in total (Review Focus 3); (d) HTTP error → `offline()` true, counters unchanged, next success → `offline()` false (Review Focus 2); (e) `setAuto(false)` → polls still update counters but nothing prints, and a print already running finishes; (f) `status 201` (empty queue) → nothing printed, no error.
- [ ] **Step 3: Run** `npm test` → FAIL.
- [ ] **Step 4: Implement** the two `OrderService` methods, `nextToPrint`, `SequentialRunner`, print log, and `RegisterQueueService`: `start()` calls `refresh()` then repeats every `settings.pollSeconds`; `refresh()` runs `getNextRegister` and `getRegisterCounts` in parallel; when `autoOn()` and `nextToPrint(...)` is non-null the print goes through one `SequentialRunner`; only `{ success: true }` records the `_id`. A poll never starts while the previous one is still running.
- [ ] **Step 5: Run** `npm test` → PASS.
- [ ] **Step 6: Commit** `"queue service: firstzone polling, counters, guide-sheet auto print"`.

---

### Task 6: Pair-and-close calls on the existing backend endpoints

**Files:**
- Modify: `src/app/core/services/order.service.ts`, create `order.service.spec.ts`

**Interfaces:**
- Produces (all on endpoints that already exist; no backend change):
  ```ts
  scanGuideSheet(itemidentify: string, computerName: string): Observable<any>;   // POST /packagemaster/order/itemidentify { computername, itemidentify } → { status, data: [rx with packagemaster rows of this zone] }
  saveRegister(rx: { _id: string; packagemaster: { _id: string }[] }, basket: { rfid: string; no: number }, user: { userID: string; userName: string }): Observable<any>;
     // two calls, in this order, second only if the first returned status 200:
     // 1) POST /packagemaster/updatepackagemaster/update  [{ _id, basketid: rfid, basketno: String(no), regisdatetime: 'datetime', regisuserid, regisusername }, …one per package row]
     // 2) POST /order/updaterxopd  { _id: rx._id, regisdatetime: 'datetime' }   ('datetime' is replaced by the server's current time)
  closeJob(rxId: string, user: { userID: string; userName: string }): Observable<any>;   // POST /order/orderendjob { _id_prescription: rxId, medtransferuserid, medtransferusername }
  reprintRows(filter: Record<string, string>): Observable<any>;   // POST /packagemaster/order/orderbasket { ...filter } (today's rows matching the keys, e.g. { prescriptionno } or { basketid })
  ```
  Existing `findBasket` / `getPackageById` stay as they are.

**Known side effect (user decided: this is what ปิดงาน does):** `orderendjob` sets `medtransferdatetime`, `medtransferuserid/username` on every package row of the prescription and `ems: "Y"` on the prescription (`Apps/orders.js` `orderEndJob`). The program must not call it for anything else.

- [ ] **Step 1: Write failing tests** with `HttpTestingController`: each method issues the exact URL (`<serverBase>` + path above) and body; `saveRegister` sends the second request only after the first answers `status: 200` and sends nothing else when the first answers `status: 400`; `closeJob` body has only the three keys.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** with RxJS `switchMap`. **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `"order service: scan, save register, close job, reprint calls"`.

---

### Task 7: Register page (scan, pair, print stickers, close)

**Files:**
- Create: `src/app/core/register/scan-buffer.ts`, `scan-buffer.spec.ts`, `src/app/core/register/register-flow.ts`, `register-flow.spec.ts`
- Modify: `src/app/pages/register/register.component.{ts,html,scss}`

**Interfaces:**
- Consumes: `RegisterQueueService` (Task 5), `OrderService.scanGuideSheet/saveRegister/closeJob` (Task 6), existing `findBasket`, `PrintService.printMedicationLabels`, `AuthService.getUser()`.
- Produces:
  ```ts
  export function normalizeScan(code: string): string;   // trims, strips a leading 'gd4|'
  export function createScanBuffer(onScan: (code: string) => void, thresholdMs?: number): { handleKey(e: { key: string; targetIsInput: boolean }, now: number): boolean };  // true = event consumed
  export type FlowStep = 'scan-guide' | 'scan-basket' | 'ready-to-close';
  export class RegisterFlow { step: FlowStep; rx: any | null; basket: { rfid: string; no: number } | null;
    loadPrescription(rx: any): void; setBasket(b: { rfid: string; no: number }): void; markPaired(): void; canClose(): boolean; reset(): void; }
  ```

- [ ] **Step 1: Write failing tests.** `scan-buffer.spec.ts`: characters 10 ms apart then Enter → `onScan('ABC123')` once; characters 200 ms apart do not accumulate (buffer resets); Enter with an empty buffer does nothing; keys typed while `targetIsInput` is true are ignored. `normalizeScan('gd4|ABC ')` → `'ABC'`, `normalizeScan('  X  ')` → `'X'` (Review Focus 1). `register-flow.spec.ts`: new flow is `scan-guide`; `loadPrescription` → `scan-basket`; `setBasket` then `markPaired` → `ready-to-close` with `canClose()` true; `canClose()` is false before pairing and after `reset()` (Review Focus 4); `loadPrescription` while one is loaded replaces it and clears the basket.
- [ ] **Step 2: Run** `npm test` → FAIL.
- [ ] **Step 3: Implement** the two helpers by lifting the duplicated barcode-buffer code from `map-basket`/`reprint` (read them from the `semed` tree: `git show c4baf96:src/app/pages/map-basket/map-basket.component.ts`).
- [ ] **Step 4: Build the page** following the Global Constraints layout: guide scan field and basket scan field (both also fillable by typing + Enter), prescription info block, counters from `RegisterQueueService.counts` (จำนวนรอจัด / งานทั้งหมด / จำนวนสติ๊กเกอร์), elapsed timer, footer with computer name, IP, server URL, version. The two tables are **drug rows of the loaded prescription**: left "รายการยา รอ Register" = its rows before pairing, right "รายการยา Register แล้ว" = the same rows after pairing, with a checkbox column (Select All / UnSelect All). Behaviour:
  - guide scan → `scanGuideSheet(normalizeScan(code), computerName)` → `RegisterFlow.loadPrescription(data[0])`; empty/not found → Thai error "ไม่พบใบสั่งยา", flow unchanged.
  - basket scan → `findBasket` → not found: "ไม่พบตะกร้า …"; if the response shows the basket already holds another prescription (look at the real response in the manual step and use whichever field says so), error "ตะกร้านี้ถูกใช้งานอยู่", nothing written (Review Focus 5); otherwise `saveRegister` for **all** rows of the prescription, then `markPaired`, move the rows to the right table, print the stickers for all rows in one job via `printMedicationLabels`, tick all rows, add the sticker count to `RegisterQueueService`, trigger `refresh()` so the next guide sheet can come out.
  - ปิดงาน → disabled unless `canClose()`; on click disable immediately (second click ignored), call `closeJob(rx._id, user)`, on success toast, `reset()`, focus the guide field; on failure re-enable and show the error (Review Focus 4).
  - "หยุดรับ Auto" toggles `queue.setAuto`; label flips to "เริ่มรับ Auto".
- [ ] **Step 5: Add a component test** for the ปิดงาน rules: `closeJob` is called exactly once after two rapid clicks and not at all when nothing is loaded; a pairing whose first write fails shows the error and leaves the rows in the left table.
- [ ] **Step 6: Run** `npm test` → PASS; `npm run build` → OK. Manual against the real server: scan a guide sheet printed by Task 5, scan a basket, confirm rows moved, stickers printed once, ปิดงาน clears the screen. Use a test prescription only: pairing writes `regisdatetime` and closing sets `medtransferdatetime` and `ems: "Y"` on real data.
- [ ] **Step 7: Commit** `"register page"`.

---

### Task 8: Basket Management (change basket)

**Files:**
- Create: `src/app/pages/basket-management/basket-management.component.{ts,html,scss}` (replaces the placeholder), `basket-management.component.spec.ts`

**Interfaces:**
- Consumes: `createScanBuffer`, `normalizeScan` (Task 7), `OrderService.scanGuideSheet`, existing `findBasket` and `mapBasket` (basket fields only; it never rewrites `regisdatetime`).

- [ ] **Step 1: Write failing component test:** after loading a prescription that already has `basketno 5` and scanning basket 9, `mapBasket` is called once with all of that prescription's row ids and `{ rfid, no: 9 }`; scanning a basket that is not found calls nothing and shows the error.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** by porting `map-basket.component.ts` (`git show c4baf96:src/app/pages/map-basket/map-basket.component.ts`): the SE-MED-only row filter is removed (all rows of the prescription), show current basket number next to the new one, confirm button "เปลี่ยนตะกร้า". Keep its 3-step UI (prescription → new basket → confirm).
- [ ] **Step 4: Run** `npm test` → PASS. **Step 5: Commit** `"basket management page"`.

---

### Task 9: Reprint guide sheet, Reprint Sticker, History

**Files:**
- Create: `src/app/core/register/history.ts`, `history.spec.ts`, `src/app/pages/register/history-dialog.component.ts`
- Modify: `register.component.*` (buttons), `print-log.ts`

**Interfaces:**
- Produces: `export interface HistoryEntry { at: string; prescriptionNo: string; action: 'guide' | 'pair' | 'sticker' | 'close' | 'basket'; basketNo?: number; userID?: string }`; `HistoryService` (root): `add(e: Omit<HistoryEntry,'at'>): void`, `today(): HistoryEntry[]`; entries older than 7 days are dropped on load.

- [ ] **Step 1: Write failing tests** `history.spec.ts`: `add` stamps `at` (ISO) and `today()` returns only today's entries newest first; entries from 8 days ago are pruned by `load()`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** `HistoryService` (persisted with `JsondbService` as `register-history.json`) and call `add` from Tasks 5/7/8 actions (guide printed, paired, stickers printed, closed, basket changed).
- [ ] **Step 4: Wire buttons** on the Register page: "Reprint ใบนำทาง" prints the guide sheet of the number typed in the "เลขที่ใบสั่งยา" field or, if empty, of the loaded prescription (a typed prescription number is resolved with `reprintRows({ prescriptionno })`, whose rows carry `_id_prescription`, then loaded with `scanGuideSheet`); "RePrint Sticker" prints stickers only for the ticked rows of the loaded prescription (disabled when none ticked); "History" opens the dialog listing `today()`.
- [ ] **Step 5: Run** `npm test` → PASS; `npm run build` → OK. Manual: reprint a guide sheet and 2 ticked stickers.
- [ ] **Step 6: Commit** `"reprint buttons and history"`.

---

### Task 10: Settings page, shell polish, packaging

**Files:**
- Modify: `src/app/pages/settings/settings.component.{ts,html,scss}`, `src/app/shared/header/*`, `README.md`, `package.json`
- Create: `src/app/pages/settings/settings.component.spec.ts`

**Interfaces:**
- Consumes: `SettingsService`, IPC `get-printers`, `PrintService` preview methods.

- [ ] **Step 1: Write failing component tests** (`settings.component.spec.ts`): (a) changing sticker width and pressing Save calls `SettingsService.save` once with `sticker.widthMm` updated and every other field unchanged; (b) width 0 or empty disables Save; (c) typing a template that does not compile (`{{#each x}}`) shows the compile error and disables Save, fixing it re-enables Save (Review Focus 7); (d) "คืนค่าเริ่มต้น" on the guide template sets `template` back to `''` and the editor shows `DEFAULT_GUIDE_TEMPLATE`; (e) the live preview calls `renderTemplatePreview` with the typed source and sample data, debounced (not on every keystroke); (f) export produces JSON `{ sticker: {…}, guide: {…} }` and importing that JSON (and importing invalid JSON, which shows an error and changes nothing) goes through `mergeWithDefaults`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the settings page with four sections. Server: serverUrl, updateUrl, pollSeconds, autoReceive. Guide sheet and Sticker (same component used twice, `<app-template-editor kind="guide|sticker">`): printer dropdown from `get-printers`, width mm, height mm or "auto" (guide only), copies, a monospace template textarea, a placeholder reference panel listing every field of `GuideContext`/`StickerContext` with a click-to-insert, a live preview (`<iframe sandbox srcdoc>` showing `renderTemplatePreview` output on `SAMPLE_RX` from Task 4 at the real paper width), buttons "ทดสอบพิมพ์" (prints the sample on the chosen printer), "คืนค่าเริ่มต้น", "Export"/"Import" (save/open a `.json` file). Header shows employee code and name, Logout (returns to `/login`), Shutdown (IPC `app:shutdown`).
- [ ] **Step 3b: Packaged-path check:** build with `npm run electron:build:win`, run the Portable exe from a read-only folder, confirm settings and history persist across restarts (see Task 3 step 3); if not, switch `JsondbService` base to `userData` and rerun.
- [ ] **Step 4: Run** `npm test` → PASS; `npm run lint` → no new errors; `npm run electron:build:win` → produces Setup and Portable exe named `Gd4-Register-Electron-…`.
- [ ] **Step 5: Leftover check:** `grep -rniE "serial|led-?setting|cabinet|refill|semed" src app package.json` — remove anything left that is not a comment about history; the Register program must not mention LED hardware.
- [ ] **Step 6: Update `README.md`** (what it is, how to run `npm start`, how to deploy with `npm run deploy:winapp:register`, where settings are stored, and the list of existing backend endpoints the program uses).
- [ ] **Step 7: Commit** `"settings page, packaging, readme"`.
