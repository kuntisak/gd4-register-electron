/**
 * Default print templates (Handlebars). Users can replace them in Settings; an empty
 * saved template means "use these".
 */

/**
 * Today's LED sticker (90x100 mm), the markup of the former generateLabelHtml /
 * generateMedicationLabelDocumentHtml with values replaced by placeholders.
 * Context: { labels: StickerContext[] } — one page per label.
 */
export const DEFAULT_STICKER_TEMPLATE = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <style>
    @page {
      size: 90mm 100mm; /* ขนาดสติกเกอร์ใหม่ */
      margin: 0;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: white;
      color: black;
    }
    body {
      font-family: 'Angsana New', 'Helvetica Neue', Arial, sans-serif; 
      font-weight: 900; 
      width: 90mm;
      min-height: 100mm;
    }
    .label-page {
      width: 90mm;
      height: 100mm;
      max-height: 100mm;
      box-sizing: border-box;
      page-break-after: always;
      overflow: hidden;
      padding: 2mm; /* เพิ่ม Padding รอบด้าน */
      position: relative;
    }
    .label-page:last-child {
      page-break-after: auto;
    }

    /* กรอบน้ำเงินขอบมนตามรูปแบบใหม่ */
    .label-border {
      border-radius: 8mm;
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
    }

    /* --- ส่วนหัว (Header) --- */
    .header-row {
      display: grid;
      grid-template-columns: 1fr 2.5fr 1.5fr;
      align-items: center;
      padding-top: 7mm;
    }
    .hospital-logo {
      font-size: 24px;
      font-weight: bold;
      color: black;
      text-align: center;
    }
    .hospital-info {
      text-align: left;
      padding-left: 2mm;
    }
    .hospital-name {
      font-size: 18px;
      font-weight: 900;
    }
    .hospital-phone {
      font-size: 15px;
    }
    .meta-info {
      text-align: right;
      font-size: 15px;
      line-height: 1.1;
    }

    /* --- ส่วนข้อมูลผู้ป่วยและยา (Main Body) --- */
    .main-body {
      flex-grow: 1;
      display: flex;
      flex-direction: column;
    }
    
    .meta-data-row {
      display: flex;
      justify-content: space-between;
      font-size: 19px;
      font-weight: 900;
    }

    .patient-name-large {
      margin-top: -6px;
      font-size: 22px;
      font-weight: 900;
    }
    .drug-info-row {
      display: grid;
      grid-template-columns: 1fr auto;
      align-items: baseline;
    }
    .drug-name-en {
      font-size: 19px;
      font-weight: 900;
      text-transform: uppercase;
    }
    .drug-quantity {
      font-size: 19px;
      font-weight: 900;
      text-align: right;
      margin-bottom: 1mm;
    }

    .usage-instructions-large {
      font-size: 19px;
      font-weight: 900;
      line-height: 1;
    }

    .body-footer {
      margin-top: auto;
      border-top: 1px solid #000000ff;
      padding-top: 1mm;
      font-size: 18px;
    }
    .free-text-special {
      font-weight: 900;
    }
    .drug-warning {
      font-size: 18px; 
      font-weight: 900;
    }

    .label-footer-row {
      display: grid;
      grid-template-columns: 1fr 3fr auto; /* QR | Status Flags | Code */
      align-items: end;
      font-size: 12px;
      margin-top: -25px;
    }

    /* QR Code */
    .qr-wrapper-new {
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    .qr-code-new {
      width: 15mm;
      height: 15mm;
    }
    .qr-code-new img {
      width: 100%;
      height: 100%;
    }

    /* กรอบสถานะยา */
    .status-flags {
      display: flex;
      justify-content: center;
    }
    .flag-store, .flag-ed {
      padding: 0.5mm 2mm;
      font-weight: bold;
      text-align: center;
      font-size: 14px;
      background-color: white;
      display: inline-block;
    }

    .flag-twin-group {
      border: 1px solid black;
      display: inline-flex;
      align-items: center;
      padding: 1.5mm 3mm;
    }

    .flag-twin-group .flag-box + .flag-box {
      border-left: 1px solid black;
    }
    .flag {
      padding: 0.5mm 1.5mm;
      font-weight: bold;
      text-align: center;
    }

    /* รหัสจัดเก็บยา */
    .storage-code {
      text-align: right;
      font-weight: bold;
    }

  </style>
</head>
<body>
{{#each labels}}
  <div class="label-page">
    <div class="label-border">

      <div class="header-row">
        <div class="hospital-logo"></div>
        <div class="hospital-info"></div>
        <div class="meta-info"></div>
      </div>

      <div class="main-body">

        <div class="meta-data-row">
          <span>{{seq}} / {{seqmax}}</span>
          <span>HN: {{hn}}</span>
          <span>VN: {{vn}}</span>
          <span>{{thaidate ordercreatedate}}</span>
        </div>

        <div class="patient-name-large">{{patientname}}</div>

        <div class="drug-info-row">
          <span class="drug-name-en">
            {{drugName}}
          </span>
          <span class="drug-quantity">[ {{qty}} {{unit}} ]</span>
        </div>

        <div class="usage-instructions-large">
          {{nameTh}}
          {{#if hasNameTh}}<br>{{/if}}{{instruction}} {{frequency}}
          {{#if freetext5}}<div class="drug-warning" style="-webkit-line-clamp: 2; margin-top: 1mm;">{{freetext5}}</div>{{/if}}
        </div>

        <div class="body-footer">
          {{#if freetext1}}<div class="drug-warning">{{freetext1}}</div>{{/if}}
          {{#if freetext2}}<div class="drug-warning">{{freetext2}}</div>{{/if}}
          {{#if freetext3}}<div class="drug-warning">{{freetext3}}</div>{{/if}}
        </div>
      </div>

      <div class="label-footer-row" style="display: flex; justify-content: space-between; align-items: flex-end; width: 100%;">

        <div class="qr-wrapper-left" style="display: flex; flex-direction: column; align-items: center;">
          <div class="qr-code-new">
            <img src="{{{qrDataUrl}}}" alt="QR" style="display: block;" />
          </div>
        </div>

        <div class="status-flags" style="display: flex; align-items: center; margin-bottom: 5px; justify-content: space-between;">
          {{#if store}}<div class="flag-store">{{store}}</div>{{else}}<div></div>{{/if}}
          <div class="flag-twin-group">
            {{#if poison}}<div>{{poison}}</div>{{else}}<div>.</div>{{/if}}
          </div>
          <div class="flag-twin-group">
            {{#if pregnancy}}<div>{{pregnancy}}</div>{{else}}<div>.</div>{{/if}}
          </div>
          {{#if edned}}<div class="flag-ed">{{edned}}</div>{{else}}<div></div>{{/if}}
        </div>

        <div class="storage-code" style="display: flex; align-items: flex-end; gap: 10px;">
          <div class="qr-info-group" style="display: flex; flex-direction: column; align-items: center;">
            <span class="qr-label-text" style="font-size: 12px; text-align: center; margin-bottom: 2px;">ข้อมูลยา</span>
            <div class="qr-code-new">
              {{#if rduQrDataUrl}}
              <div class="qr-info-group" style="display: flex; flex-direction: column; align-items: center;">
                <div class="qr-code-new">
                  <img src="{{{rduQrDataUrl}}}" alt="RDU QR" style="display: block;" />
                </div>
              </div>
              {{/if}}
            </div>
            <span class="qr-label-text" style="font-size: 12px; margin-top: 5px;">
              {{location}}
            </span>
          </div>
        </div>

      </div>

    </div>
  </div>
{{/each}}
</body>
</html>
`;

/**
 * Guide sheet ("ใบนำทางจัดยา"), after the user's sample sheet: 80 mm roll (XP-80C prints 72 mm of it), so the sheet is 72 mm wide, height auto.
 * Context: GuideContext (see print-context.ts).
 */
export const DEFAULT_GUIDE_TEMPLATE = `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8">
  <style>
    @page { margin: 0; }
    html, body { margin: 0; padding: 0; background: white; color: black; }
    body {
      font-family: 'Angsana New', 'TH Sarabun New', 'Times New Roman', serif;
      font-size: 22px;
      width: 72mm;
    }
    .sheet { box-sizing: border-box; width: 72mm; padding: 4mm 3mm 3mm 3mm; }
    .center { text-align: center; }
    .hospital { font-size: 34px; font-weight: bold; }
    .point { font-size: 32px; font-weight: bold; }
    .outtype { font-size: 30px; font-weight: bold; }
    .gentime { font-size: 34px; font-weight: bold; }
    .page { font-size: 18px; }
    .qr-row { display: flex; justify-content: space-between; align-items: flex-start; }
    .qr-row img { width: 24mm; height: 24mm; margin-left: 4mm; }
    .qr-right { text-align: right; font-weight: bold; }
    .express { font-size: 26px; min-height: 22px; }
    .vn { font-size: 30px; margin-top: 3mm; }
    .info { margin-top: 4mm; line-height: 1.35; }
    .info b { font-weight: bold; }
    .two { display: flex; }
    .two > span:first-child { width: 55%; }
    .lab { font-size: 20px; }
    table { width: 100%; border-collapse: collapse; margin-top: 2mm; }
    thead th { font-weight: bold; text-align: left; padding: 1mm 0 3mm 0; border-bottom: 1.5px solid black; }
    thead tr.gap td { height: 5mm; border-bottom: 1.5px solid black; }
    td { vertical-align: top; padding-top: 2mm; }
    /* a dashed line between the drugs (not above the first one: the header line is there) */
    tbody tr.drug td { border-top: 1px dashed black; }
    tbody tr.drug:first-child td { border-top: none; }
    .loc { width: 17mm; font-weight: bold; }
    .name { font-weight: bold; word-break: break-word; }
    .amt { width: 17mm; text-align: right; font-weight: bold; white-space: nowrap; }
    .usage { font-size: 20px; padding: 1mm 0 2mm 0; }
    .footer { border-top: 1px dashed black; margin-top: 2mm; padding-top: 1mm; font-size: 17px; display: flex; justify-content: space-between; }
    .confirm { margin-top: 3mm; font-size: 20px; }
    .barcode { text-align: center; margin-top: 3mm; }
    .barcode svg { height: 10mm; max-width: 40mm; }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="center">
      <div class="hospital">โรงพยาบาลนครพิงค์</div>
      <div class="point">{{qn}}</div>
      <div class="outtype">{{doctorouttypedesc}}</div>
      <div class="gentime">Gen time :{{genTime}}</div>
    </div>

    <div class="page">หน้า {{pageNo}}/{{pageCount}}</div>
    <div class="qr-row">
      <div>{{#if qrDataUrl}}<img src="{{{qrDataUrl}}}" alt="QR">{{/if}}</div>
      <div class="qr-right">
        <div class="express">{{#if isExpress}}ยาด่วน{{/if}}</div>
        <div class="vn">VN : {{vn}}</div>
      </div>
    </div>

    <div class="info">
      <div><b>เลขใบสั่งยา : {{prescriptionno}}</b></div>
      <div>Name: {{patientname}}</div>
      <div class="two"><span>HN: {{hn}}</span><span>Age: {{age}}</span></div>
      <div>น้ำหนัก: {{weight}} &nbsp; ส่วนสูง: {{height}}</div>
      <div>สิทธิ: {{rightname}}</div>
      <div>คลินิก: {{wardname}}</div>
      <div class="lab">Lab : {{labs}}</div>
      <div><b>โซน: {{zone}}</b></div>
    </div>

    <table>
      <thead>
        <tr><th>Location</th><th>DrugName</th><th style="text-align:right">Amount</th></tr>
        <tr class="gap"><td colspan="3"></td></tr>
      </thead>
      <tbody>
        {{#each drugs}}
        <tr class="drug">
          <td class="loc">{{shelfzone}}{{#if shelfname}}<br>{{shelfname}}{{/if}}</td>
          <td class="name">{{orderitemname}}</td>
          <td class="amt">{{orderqty}} {{orderunitcode}}</td>
        </tr>
        <tr><td></td><td class="usage" colspan="2">{{usage}}</td></tr>
        {{/each}}
      </tbody>
    </table>

    <div class="footer">
      <span>{{genDate}}</span>
      <span>gen time : {{genTime}}</span>
      <span>print time : {{printTime}}</span>
    </div>
    <div class="confirm">Confirm : {{confirmusername}}</div>
    <div class="page">หน้า {{pageNo}}/{{pageCount}}</div>
    <div class="barcode">{{{barcodeSvg}}}</div>
  </div>
</body>
</html>
`;
