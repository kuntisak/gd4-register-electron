import { Injectable, inject } from '@angular/core';
import { ElectronService } from './electron/electron.service';
import dayjs from 'dayjs';
import * as QRCode from 'qrcode';

@Injectable({
  providedIn: 'root'
})
export class PrintService {
  private electron = inject(ElectronService);

  /**
   * Prints a medication report directly to the printer without a popup.
   * @param prescription The prescription data to print.
   */
  async print(html: string, printerName: string = '', preview: boolean = false) {
    if (!this.electron.isElectron) {
      console.warn('Printing is only available in Electron environment.');
      return { success: false, error: 'Not in Electron environment' };
    }
    const channel = preview ? 'print-preview' : 'print-silent';
    const result = await this.electron.ipcRenderer.invoke(channel, html, printerName);
    return result;
  }
  async printMedicationReport(prescription: any, printerName: string = '', preview: boolean = false): Promise<{ success: boolean; error?: string }> {
    if (!this.electron.isElectron) {
      console.warn('Printing is only available in Electron environment.');
      return { success: false, error: 'Not in Electron environment' };
    }

    const html = this.generateReportHtml(prescription);
    const channel = preview ? 'print-preview' : 'print-silent';
    const result = await this.electron.ipcRenderer.invoke(channel, html, printerName);
    return result;
  }

  /**
   * Prints a medication label for a single drug on a Zebra ZD230.
   * @param rx The prescription data.
   * @param drug The specific drug data.
   */
  private formatThaiDate(dateStr: any): string {
    if (!dateStr) return '';
    const d = dayjs(dateStr);
    if (!d.isValid()) return '';
    const thaiMonths = [
      'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
      'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
    ];
    const dateVal = String(d.date()).padStart(2, '0');
    const monthVal = thaiMonths[d.month()];
    const yearVal = d.year() + 543;
    return `${dateVal} ${monthVal} ${yearVal}`;
  }

  async printMedicationLabel(rx: any, drug: any, printerName: string = '', preview: boolean = false): Promise<{ success: boolean; error?: string }> {
    if (!this.electron.isElectron) {
      console.warn('Printing is only available in Electron environment.');
      return { success: false, error: 'Not in Electron environment' };
    }

    return this.printMedicationLabels([{ rx, drug }], printerName, preview);
  }

  /**
   * Renders the labels of several drugs into one multi-page document and sends
   * it as a single print job — far faster than one PDF + spool per drug.
   */
  async printMedicationLabels(labels: { rx: any; drug: any }[], printerName: string = '', preview: boolean = false): Promise<{ success: boolean; error?: string }> {
    if (!this.electron.isElectron) {
      console.warn('Printing is only available in Electron environment.');
      return { success: false, error: 'Not in Electron environment' };
    }
    if (labels.length === 0) return { success: true };

    const html = await this.generateMedicationLabelDocumentHtml(labels);
    const channel = preview ? 'print-preview' : 'print-silent';
    const result = await this.electron.ipcRenderer.invoke(channel, html, printerName, { width: 3.54, height: 3.94 });
    return result;
  }

  private async generateMedicationLabelDocumentHtml(labels: { rx: any; drug: any }[]): Promise<string> {
    const pagesHtmlArray = await Promise.all(labels.flatMap(({ rx, drug }) => {
      const stickerItems = drug?.sticker?.items?.length ? drug.sticker.items : [drug];
      return stickerItems.map((line: any) => this.generateLabelHtml(rx, line, drug));
    }));
    const pagesHtml = pagesHtmlArray.join('');

    return `
      <!DOCTYPE html>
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
        ${pagesHtml}
      </body>
      </html>
    `;
  }

  private generateReportHtml(rx: any): string {
    const drugsHtml = rx.drugs.map((drug: any) => `
      <tr>
        <td style="border-bottom: 1px solid #eee; padding: 10px;">${drug.orderitemcode}</td>
        <td style="border-bottom: 1px solid #eee; padding: 10px;">
          <div style="font-weight: bold; color: #1a1a2e;">${drug.orderitemname}</div>
          <div style="font-size: 11px; color: #5c677d;">Loc: ${drug.shelfname || '-'}</div>
        </td>
        <td style="border-bottom: 1px solid #eee; padding: 10px; text-align: center; font-weight: bold; color: #4e6d8c;">
          ${drug.orderqty} ${drug.orderunitdesc}
        </td>
        <td style="border-bottom: 1px solid #eee; padding: 10px; text-align: right; font-size: 12px; color: #5c677d;">
          ${drug.jobdatetime ? dayjs(drug.jobdatetime).format('DD/MM/YYYY HH:mm') : '<span style="color: #f9a825;">Pending</span>'}
        </td>
      </tr>
    `).join('');

    return `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <title>Medication Report - ${rx.prescriptionno}</title>
        <style>
          body { 
            font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; 
            margin: 0; 
            padding: 30px; 
            color: #1a1a2e; 
            background: #fff;
            word-wrap:normal !important;
          }
          .report-header { 
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            border-bottom: 3px solid #4e6d8c;
            padding-bottom: 15px;
            margin-bottom: 25px;
          }
          .report-title h1 { 
            margin: 0; 
            font-size: 26px; 
            font-weight: 800; 
            color: #4e6d8c;
            text-transform: uppercase;
            letter-spacing: 1px;
          }
          .report-title p { 
            margin: 5px 0 0; 
            font-size: 14px; 
            color: #5c677d; 
            font-weight: 600;
          }
          .rx-no {
            background: #f5f5f0;
            padding: 8px 15px;
            border-radius: 8px;
            font-weight: 800;
            color: #1a1a2e;
            border: 1px solid #dde1e7;
          }
          .patient-card {
            background: #f8fafc;
            border: 1px solid #dde1e7;
            border-radius: 12px;
            padding: 18px;
            margin-bottom: 30px;
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 15px;
          }
          .info-group {
            display: flex;
            flex-direction: column;
          }
          .info-label {
            font-size: 11px;
            font-weight: 700;
            color: #9aa5b4;
            text-transform: uppercase;
            margin-bottom: 3px;
          }
          .info-value {
            font-size: 15px;
            font-weight: 700;
            color: #1a1a2e;
          }
          .info-value.patient-name {
            font-size: 18px;
            color: #f9a825;
          }
          table { 
            width: 100%; 
            border-collapse: collapse; 
            margin-top: 10px;
          }
          th { 
            text-align: left; 
            padding: 12px 10px; 
            background: #f1f5f9;
            color: #5c677d;
            font-size: 12px;
            font-weight: 800;
            text-transform: uppercase;
            border-bottom: 2px solid #dde1e7;
          }
          .footer { 
            margin-top: 50px; 
            padding-top: 18px;
            border-top: 1px dashed #dde1e7;
            display: flex;
            justify-content: space-between;
            font-size: 11px; 
            color: #9aa5b4; 
            font-weight: 600;
          }
          @media print {
            body { padding: 0; }
            @page { margin: 1cm; }
          }
        </style>
      </head>
      <body>
        <div class="report-header">
          <div class="report-title">
            <h1>Medication Report</h1>
            <p>${rx.ordertype || 'Regular'} Order Details</p>
          </div>
          <div class="rx-no">RX: ${rx.prescriptionno}</div>
        </div>
        
        <div class="patient-card">
          <div class="info-group" style="grid-column: span 2;">
            <span class="info-label">Patient Name</span>
            <span class="info-value patient-name">${rx.patientname}</span>
          </div>
          <div class="info-group">
            <span class="info-label">HN</span>
            <span class="info-value">${rx.hn}</span>
          </div>
          <div class="info-group">
            <span class="info-label">AN</span>
            <span class="info-value">${rx.an || '-'}</span>
          </div>
          <div class="info-group">
            <span class="info-label">Ward / Location</span>
            <span class="info-value">${rx.wardname || '-'}</span>
          </div>
          <div class="info-group">
            <span class="info-label">Order Date</span>
            <span class="info-value">${rx.genorderdatetime ? dayjs(rx.genorderdatetime).format('DD/MM/YYYY HH:mm') : '-'}</span>
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th style="width: 15%;">Item Code</th>
              <th style="width: 45%;">Medication Details</th>
              <th style="width: 15%; text-align: center;">Quantity</th>
              <th style="width: 25%; text-align: right;">Dispense Status</th>
            </tr>
          </thead>
          <tbody>
            ${drugsHtml}
          </tbody>
        </table>

        <div class="footer">
          <div>Generated by GD4 LED Electron System</div>
          <div>Printed on: ${dayjs().format('DD/MM/YYYY HH:mm:ss')}</div>
        </div>
      </body>
      </html>
    `;
  }

  private async generateLabelHtml(rx: any, drug: any, parentDrug: any): Promise<string> {
    let qrDataUrl = '';
    let qrDatawed = '';

    // Fallback image (ภาพโปร่งใส 1x1 พิกเซล เพื่อไม่ให้ขึ้นรูปไอคอนเสียบนหน้าจอ)
    const transparentFallback = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

    // 1. สร้าง QR Code สำหรับตรวจสอบรหัสยาภายใน (ดึงรหัสยาจาก packagemaster)
    const barcode = (drug && drug.orderitemcodeori) || '';
    if (barcode) {
      try {
        qrDataUrl = await QRCode.toDataURL(barcode, { width: 200 });
      } catch (err) {
        console.warn('Failed to generate local QR code for barcode', err);
      }
    }

    // 2. ค้นหาค่า rdu จาก Array drugs หลัก โดยอิงรหัสเชื่อมโยงจาก packagemaster
    let qrcodedrug = '';
    let matchedDrugData = parentDrug; //  กำหนดให้ Default เป็น parentDrug ที่ส่งมาจากฟังก์ชันภายนอกทันที

    if (drug && drug.orderitemcode) {
      // ตัดตัวพ่วงท้ายออก เช่นจาก "1130710^90" ให้เหลือแค่ "1130710" เพื่อนำไปเทียบ
      const baseCleanCode = drug.orderitemcode.split('^')[0];

      // มุ่งตรงไปหาใน Array rx.drugs (อิงตาม JSON โครงสร้างหลัก)
      if (rx && Array.isArray(rx.drugs)) {
        const matchedDrug = rx.drugs.find((d: any) => d.orderitemcode === baseCleanCode);

        if (matchedDrug) {
          const stickerItem = matchedDrug.sticker?.items?.[0] || {};
          matchedDrugData = { ...matchedDrug, ...stickerItem };

          if (parentDrug.mergedQty) {
            matchedDrugData.orderqty = parentDrug.orderqty;
            matchedDrugData.orderunitdesc = parentDrug.orderunitdesc;
          }

          if (matchedDrugData.rdu) {
            qrcodedrug = matchedDrugData.rdu;
          }
        }
      }
    }

    // เจน QR Code ถ้าค้นหาข้อมูลแมตช์เจอลิงก์ RDU สำเร็จ
    if (qrcodedrug) {
      try {
        qrDatawed = await QRCode.toDataURL(qrcodedrug, { width: 200 });
      } catch (err) {
        console.warn('Failed to generate local QR code for RDU link', err);
      }
    }

    if (!matchedDrugData) {
      matchedDrugData = drug;
    }

    const hasText = (val: any) => val && typeof val === 'string' && val.trim().length > 0;
    const displayDrugName = (matchedDrugData.orderitemname || '').replace(/\s*\*\s*\d+\s*$/, '').trim();
    return `
      <div class="label-page">
        <div class="label-border">
          
          <div class="header-row">
            <div class="hospital-logo"></div>
            <div class="hospital-info"></div>
            <div class="meta-info"></div>
          </div>

          <div class="main-body">
            
            <div class="meta-data-row">
              <span>${matchedDrugData.seq || drug.seq || ''} / ${matchedDrugData.seqmax || drug.seqmax || ''}</span>
              <span>HN: ${rx.hn || ''}</span>
              <span>VN: ${rx.vn || ''}</span>
              <span>${this.formatThaiDate(rx.ordercreatedate)}</span>
            </div>

            <div class="patient-name-large">${rx.patientname || drug.patientname || ''}</div>

            <div class="drug-info-row">
              <span class="drug-name-en">
                ${displayDrugName}
              </span>
              <span class="drug-quantity">[ ${parentDrug.orderqty} ${parentDrug.orderunitdesc} ]</span>
            </div>

            <div class="usage-instructions-large">
              ${matchedDrugData.orderitemnameth || ''}
              ${hasText(matchedDrugData.orderitemnameth) ? '<br>' : ''}${matchedDrugData.instructiondesc || ''} ${matchedDrugData.frequencydesc || ''}
              ${hasText(matchedDrugData.freetext5) ?
              `<div class="drug-warning" style="-webkit-line-clamp: 2; margin-top: 1mm;">${matchedDrugData.freetext5}</div>` : ''}
            </div>

            <div class="body-footer">
              ${hasText(matchedDrugData.freetext1) ? `<div class="drug-warning">${matchedDrugData.freetext1}</div>` : ''}
              ${hasText(matchedDrugData.freetext2) ? `<div class="drug-warning">${matchedDrugData.freetext2}</div>` : ''}
              ${hasText(matchedDrugData.freetext3) ? `<div class="drug-warning">${matchedDrugData.freetext3}</div>` : ''}
            </div>
          </div>

          <div class="label-footer-row" style="display: flex; justify-content: space-between; align-items: flex-end; width: 100%;">
            
            <div class="qr-wrapper-left" style="display: flex; flex-direction: column; align-items: center;">
              <div class="qr-code-new">
                <img src="${qrDataUrl}" alt="QR" style="display: block;" />
              </div>
            </div>

            <div class="status-flags" style="display: flex; align-items: center; margin-bottom: 5px; justify-content: space-between;">
              ${(drug.store || matchedDrugData.store || parentDrug?.store)
        ? `<div class="flag-store">${drug.store || matchedDrugData.store || parentDrug.store}</div>`
        : '<div></div>'}
                <div class="flag-twin-group">
                  ${matchedDrugData.poison ? `<div>${matchedDrugData.poison}</div>` : '<div>.</div>'}
                </div>
                <div class="flag-twin-group">
                  ${matchedDrugData.pregnancy ? `<div>${matchedDrugData.pregnancy}</div>` : '<div>.</div>'}
                </div>
              ${drug.edned ? `<div class="flag-ed">${drug.edned}</div>` : (matchedDrugData.edned ? `<div class="flag-ed">${matchedDrugData.edned}</div>` : '<div></div>')} 
            </div>

            <div class="storage-code" style="display: flex; align-items: flex-end; gap: 10px;">
              <div class="qr-info-group" style="display: flex; flex-direction: column; align-items: center;">
              <span class="qr-label-text" style="font-size: 12px; text-align: center; margin-bottom: 2px;">ข้อมูลยา</span>
                <div class="qr-code-new">
                    ${qrDatawed && qrDatawed.trim() !== '' ? `
                      <div class="qr-info-group" style="display: flex; flex-direction: column; align-items: center;">
                        <div class="qr-code-new">
                          <img src="${qrDatawed}" alt="RDU QR" style="display: block;" />
                        </div>
                      </div>
                    ` : ''}
                </div>
                <span class="qr-label-text" style="font-size: 12px; margin-top: 5px;">
                  ${[drug.shelfzone, drug.shelfname].filter(Boolean).join(' | ')}
                </span>
              </div>
            </div>

          </div>

        </div>
      </div>
    `;
  }
}

