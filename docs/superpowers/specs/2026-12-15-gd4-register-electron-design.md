# gd4-register-electron — Design

Date: 2026-12-15
Status: approved by the user in conversation (approach 1 and the design below); this document is the written form.

## Intent and why

The registration point (จุดลงทะเบียนใบสั่งยา) currently runs an old WinForms program ("frmMain", v1.0.4.16, server `http://192.168.34.246:6426`). The workflow there is changing, so the user wants a new Electron program, `gd4-register-electron`, separate from `gd4-led-electron` (the LED / cabinet program). It does only registration work and has no LED, serial port or drug-cabinet logic.

The old program is a **look-and-feel reference only** (screenshot on file). Behaviour is defined here.

## Goals

The program lets a registration staff member:

1. Print the guide sheet (ใบนำทาง) of a prescription.
2. Pair the prescription with a basket (จำคู่ตะกร้า), by scanning the guide sheet and then the basket.
3. Finish the pairing (เสร็จ) and **close the job (ปิดงาน) manually** — closing is always a deliberate user action.
4. Reprint the guide sheet.
5. Reprint stickers.
6. Change the basket of an already-paired prescription (Basket Management).
7. Design stickers and guide sheets **freely** from a settings page, not by editing code: the user edits an HTML/CSS template with data placeholders (e.g. `{{patientname}}`, `{{hn}}`, a loop over the drug rows) and sees a live preview before printing. Chosen over a block-based designer and a drag-and-drop canvas (user decision, 2026-12-15). Details in "Template designer" below.
8. Update itself automatically (same mechanism as branch `main` of gd4-led-electron).

## Non-goals / anti-goals

- No LED control, no serial port, no cabinet/stock/refill pages, no cabinet management, no `DB/` cabinet JSON.
- Must not change, break or share a release channel with gd4-led-electron. The LED project is not modified.
- Not a pixel copy of the old WinForms program; same layout and vocabulary, modern implementation.
- Does not modify the backend (`robot_backend`) itself; any backend need is delivered as a separate proposed file for the user to review.

## Screen layout (follows the old program)

- Top bar (blue): menu `Register Prescription` and `Basket Management`; right side shows employee code and name, Logout, Shutdown, settings (gear).
- Register page, top area: field "Scan ใบนำทางจัดยา", field "Scan ตะกร้ายา", prescription info (เลขที่ใบสั่งยา, HN, VN, Q, ชื่อ), counters จำนวนรอจัด / จำนวนงานทั้งหมด / จำนวนสติกเกอร์, an elapsed timer.
- Button row: หยุดรับ Auto, History, ปิดงาน, a prescription-number field, Select All, UnSelect All, Reprint ใบนำทาง, Reprint Sticker.
- Two tables: "รายการยา รอ Register" (รหัสยา, ชื่อยา, จำนวน, หน่วย, ตำแหน่ง) and "รายการยา Register แล้ว" (checkbox, รหัสยา, ชื่อยา, จำนวน, หน่วย). Rows can be ticked; the ticked rows are what Reprint Sticker acts on.
- Footer: computer name, IP, server URL, window size, version.
- Login by employee code (scan or type), as in the old program.

## Workflow

Confirmed by the user:

1. The program polls this computer's queue by computer name every 10 seconds (`firstzone`, plus `countzone` for the counters). The "หยุดรับ Auto" button stops/starts the automatic guide-sheet printing.
2. The guide sheet of the next prescription of this computer's zone is printed. `firstzone` returns one prescription at a time, and keeps returning it until its `regisdatetime` is written, so guide sheets come out one after another as each previous prescription is paired (builder's reading of the API).
3. The staff scans the guide sheet (its barcode is the prescription `_id`, a.k.a. `itemidentify`), then scans a basket, and the prescription is paired with it and saved. Saving writes the basket and the registration time (`regisdatetime/regisuserid/regisusername`). **One prescription : one basket** — a prescription can never have several baskets, so pairing and "เปลี่ยนตะกร้า" always replace the single basket of the whole prescription.
4. **ปิดงาน is on the Register page** (not in Basket Management), pressed by the user, and updates `medtransferdatetime`, `medtransferuserid`, `medtransferusername` (existing `orderendjob`).

The two tables are the drug rows of the loaded prescription: "รอ Register" before pairing, "Register แล้ว" after (with a checkbox column for Reprint Sticker).

Builder's reading (not confirmed): stickers print when the basket is paired.

## Template designer (stickers and guide sheets)

- **Stickers stay exactly as they print today.** The default sticker template must reproduce the current LED output (90×100 mm, current fields and fonts); the only change is that the user can now edit it.
- **Guide sheet default** reproduces the sample the user supplied (photo 2026-12-15): narrow tall roll; header (hospital name, room/point e.g. "A 000", "ตรวจเสร็จและรับยากลับบ้าน", Gen time); QR, urgent flag ("ยาด่วน"), VN; prescription number, patient name, HN, age, weight/height, right to treatment (สิทธิ), clinic, labs, zone; drug table (Location, DrugName, Amount) with usage text under each drug; footer with gen time / print time, confirming pharmacist, page n/N, and a linear barcode at the bottom.
- Engine: Handlebars-style templates (`{{field}}`, `{{#each drugs}}…{{/each}}`, `{{#if …}}`), values HTML-escaped by default. QR codes and the linear barcode are generated before rendering and exposed as image data URLs.
- Each of the two templates has its own paper size (width × height in mm, height may be "auto" for a continuous roll) and printer.
- The settings page offers: template editor, live preview with built-in sample data, list of available placeholders, "คืนค่าเริ่มต้น" per template, export/import of the templates as a file so other machines can reuse them. A template that does not compile cannot be saved; if a saved template still fails at print time the program prints with the default template and shows an error.
- Templates are user-editable HTML, so the print/preview windows must run without script and without Node access.

## Approaches considered

1. **Copy the gd4-led-electron scaffold into a new project and strip the LED/cabinet code (chosen).** Same stack (Angular 21 + Electron), printing already proven in production, least risk. Cost: must remove unused code carefully.
2. Fresh empty project, port pieces by hand. Cleaner but slower and risks regressions in the sticker print path that took several iterations to get right.
3. Add a "register mode" to the LED project. Rejected: the user wants a separate program.

## What is reused and from where

- From branch `semed` (newest app code): print service (guide sheet `generateReportHtml`, sticker `printMedicationLabels`, silent print / preview / printer list IPC in `app/main.ts`), order service (`getPackageById`, `findBasket`, `mapBasket`), map-basket page logic (scan prescription then basket, SE-MED handling), reprint page logic, auth, toast, `APP_CONFIG`.
- From branch `main`: auto-update — `app/updater.ts`, `app/runtime-mode.ts`, `scripts/version-update.js`, `deploy-winapp.js`, and the electron-builder / package.json wiring.
- Removed: serial LED service, cabinet management, LED setting, refill, prescription-cabinet page (its useful parts, e.g. scan buffering, are re-implemented in the new pages), inactivity logic if not needed.

## Decisions made together with the user

- Separate project at `d:\robot_gd4\gd4-register-electron`, next to the LED project.
- Auto-update works like branch `main` (version.json on a web server, in-page confirmation, Setup or Portable), with the program's own update address, separate from LED. Provisional address: `http://172.16.11.4/register` (changeable).
- "ปิดงาน" updates `medtransferdatetime`, `medtransferuserid`, `medtransferusername` (existing `POST /order/orderendjob`); the registration time is written when the basket is paired and saved. **No backend change is needed**; the program only uses endpoints that already exist (user pointed out that the old program works against the same API).
- This computer's queue is polled every 10 seconds and the guide sheet of the next prescription is printed automatically; "หยุดรับ Auto" stops/starts the printing.
- One prescription : one basket. ปิดงาน is on the Register page.
- Server URL, update URL, printers and the two templates are configurable in the settings page; nothing is hard-coded. Template approach: editable HTML/CSS with placeholders and live preview (option 1 of 3, chosen by the user).

## Backend endpoints used (all exist in `robot_backend/opd_api`; read from the code)

- `POST /packagemaster/order/firstzone { computername }` — next prescription of today for this computer (device codes → `firstzone`), `itemidentify` set, not void / handed over / checked out, `regisdatetime` empty; express first, then gen time; one result, repeated until `regisdatetime` is written. `status 201` = empty.
- `POST /packagemaster/countzone { computername }` — `jobscount` (waiting, `regisdatetime` empty) and `jobstotal` (all of today) = the "จำนวนรอจัด / งานทั้งหมด" counters.
- `POST /packagemaster/order/itemidentify { computername, itemidentify }` — scan of the guide sheet; `itemidentify` is the prescription `_id` (`cronInterface.js` sets it at gen-order time). Returns the prescription with this zone's package rows.
- `POST /packagemaster/updatepackagemaster/update` and `POST /order/updaterxopd` — generic `$set` upserts; the value `'datetime'` becomes the server time. Used to write `basketid/basketno/regisdatetime/regisuserid/regisusername` on package rows and `regisdatetime` on the prescription.
- `POST /order/orderendjob { _id_prescription, medtransferuserid, medtransferusername }` — ปิดงาน. Side effects: sets `medtransferdatetime` and the user on every package row of the prescription and `ems: "Y"` on the prescription.
- `POST /packagemaster/order/orderbasket { …keys }` — reprint lookup (today's rows matching the keys).
- Basket lookup (already used by LED): `POST /process/getnumberbasket`, `POST /packagemaster/order/basketrfid`.
- Not to be used here: `POST /order/device/package/job/update` (sets `jobdatetime`, picking finished).

## Constraints

- Windows desktop, touch-ish screen ~1552×936, barcode scanner acts as a keyboard (keystrokes arrive fast, end with Enter).
- Thai UI text.
- Must not touch gd4-led-electron's code, release folders or update channel.

## Left to the builder

- Exact visual styling within the old layout, component structure, state management.
- Naming and storage format of the settings (local file or localStorage) and of the History list.
- Test strategy (the repo uses Vitest/Playwright).

## Decided by the builder (open to correction)

- Stickers print when the basket is paired (not at ปิดงาน); Reprint Sticker acts on the ticked rows.
- Because a prescription has exactly one basket, ปิดงาน closes the whole prescription on screen, not individual ticked rows.
- Pairing writes `regisdatetime`, so the paired prescription leaves the `firstzone` queue and the next one appears; a local "already printed" log stops the same guide sheet being printed on every poll.
- The "จำนวนรอจัด / งานทั้งหมด" counters come from `countzone`; the sticker count is a local daily count.
- History is stored locally on that machine.
- Login reuses the LED program's auth.
- App id and installer name differ from LED's; default installer is Setup, Portable selectable.
- The server in the screenshot (`192.168.34.246:6426`) is assumed to run the same `robot_backend` as the LED program (same port, same API); the server URL is a setting, so this is easy to change. **Not confirmed by the user.**
