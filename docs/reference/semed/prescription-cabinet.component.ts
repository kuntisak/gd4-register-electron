import { Component, OnInit, OnDestroy, HostListener, inject } from '@angular/core';
import { Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subscription, firstValueFrom } from 'rxjs';
import { OrderService, ElectronService, JsondbService, AuthService, ToastService, DrugService, PrintService, SerialledService } from '../../core/services';
import { APP_CONFIG } from '../../../environments/environment';
import dayjs from 'dayjs';

export interface Medication {
  orderitemcode: string;
  orderitemname: string;
  orderqty: number;
  orderunitdesc: string;
  shelfname?: string;
  shelfzone?: string;
  imageUrl?: string;
  itemkeyid?: string;
  orderitemcodeori: string;
  jobdatetime?: string;
}

export interface Prescription {
  _id_prescription?: string;
  prescriptionno: string;
  patientname: string;
  hn: string;
  vn: string;
  ordertype: string;
  wardname: string;
  ordercreatedate: string;
  drugs: Medication[];
  jobdatetime: string;
  genorderdatetime: string;
  packagemaster?: any[];
  doctorouttypecode: String;
  qn: string;
}

const SEMED_DEVICE = 'SE-MED';

/**
 * deviceCode ของเครื่องนี้ที่รู้แล้วในการรันครั้งนี้ (ไม่เก็บใน sessionStorage เพราะ logoff ล้างทิ้ง)
 * ทำให้กลับมาหน้านี้อีกครั้งแล้วไม่ต้องดึงออเดอร์ทั้งหมดมาเพื่อรู้ว่าเป็น SE-MED
 */
let knownDeviceCode = '';

export interface SemedScan {
  code: string;
  prescriptionno?: string;
  patientname?: string;
  time: Date;
  status: 'opened' | 'done' | 'notfound' | 'nozone' | 'error';
}

/** ประวัติสแกนล่าสุดของ SE-MED ในการรันครั้งนี้ (แสดงหน้ารอสแกน) */
const semedRecentScans: SemedScan[] = [];
const SEMED_RECENT_MAX = 6;

@Component({
  selector: 'app-prescription-cabinet',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './prescription-cabinet.component.html',
  styleUrl: './prescription-cabinet.component.scss',
})
export class PrescriptionCabinetComponent implements OnInit, OnDestroy {
  private orderService = inject(OrderService);
  private electronService = inject(ElectronService);

  private jsondbService = inject(JsondbService);
  private auth = inject(AuthService);
  private toast = inject(ToastService);
  private drugService = inject(DrugService);
  private router = inject(Router);
  private printService = inject(PrintService);

  private serialledService = inject(SerialledService);

  prescriptions: Prescription[] = [];
  private serialButtonSubscription?: Subscription;
  private homeClickedSubscription?: Subscription;
  selectedPrescription: Prescription | null = null;
  isLoading = false;
  private readonly refreshSeconds = 10;
  progressPercent = 100;
  countdownSeconds = this.refreshSeconds;
  refreshInterval: any;
  private receiveWatcher: any;
  /** Tracks itemkeyids resolved via onfilePrint (file-triggered prints) */
  completedItemKeyIds = new Set<string>();
  reprintModalOpen = false;
  reprintModalPrescriptionNo = '';
  showLoginModal = false;
  showImageModal = false;
  selectedPreviewImage = '';
  loginUsername = '';
  loginPassword = '';
  loginErrorMessage = '';
  pendingPrescriptionToSelect: Prescription | null = null;
  MY: any;
  devicename: any;
  hideCompleted = true;
  printedOrderItemCodeOri = new Set<string>();

  private barcodeBuffer = '';
  private lastKeyTime = 0;
  private readonly barcodeThreshold = 50; // ms threshold for barcode speed
  private lastHardwarePressTime = 0;
  private readonly hardwareDebounceThreshold = 2000;
  isSemedPrinting = false;
  semedQuery = '';
  semedError: string | null = null;
  readonly semedRecent = semedRecentScans;
  readonly semedStatusLabel: Record<SemedScan['status'], string> = {
    opened: 'กำลังจัด',
    done: 'จัดแล้ว',
    notfound: 'ไม่พบ',
    nozone: 'ไม่มียา SE-MED',
    error: 'โหลดไม่สำเร็จ',
  };

  /** SE-MED ไม่มีไฟ/จอ LED และไม่มีคิว — พิมพ์สติกเกอร์ทั้งใบต่อกันทันที */
  get isSemed(): boolean {
    return this.devicename === SEMED_DEVICE;
  }

  get filteredPrescriptions() {
    const list = this.hideCompleted
      ? this.prescriptions.filter(rx => !rx.jobdatetime)
      : [...this.prescriptions];

    return list.sort((b, a) => {
      const aDone = !!a.jobdatetime;
      const bDone = !!b.jobdatetime;

      if (aDone === bDone) return 0;
      return aDone ? 1 : -1;
    });
  }

  async ngOnInit() {
    this.MY = this.auth.getUser();
    this.clearGenOrderPath();
    console.log(this.MY)
    // SE-MED ไม่ดึงออเดอร์ทั้งหมดมารอ — ดึงทีละใบตอนสแกน (onBarcodeScanned)
    if (knownDeviceCode === SEMED_DEVICE) {
      this.devicename = knownDeviceCode;
      this.orderService.setDeviceName(this.devicename);
    } else {
      await this.loadOrders();
    }

    this.homeClickedSubscription = this.orderService.homeClicked$.subscribe(() => {
      this.closePrescription();
    });

    this.jsondbService.readsettings().then((res: any) => {
      // console.log(res)
    })

    if (!this.isSemed) {
      this.startRefreshTimer();
    }
    this.startFolderWatcher();
    this.serialButtonSubscription = this.serialledService.buttonEvent$.subscribe(event => {
      this.handleSerialButtonEvent(event.row, event.addr, event.qty);
    });
  }

  private getComputerName(): string {
    if (!this.electronService.isElectron) {
      console.warn('ไม่ได้รันบน Electron — อ่านชื่อเครื่องไม่ได้');
      return '';
    }
    // Get computer name from electron service GD4-IREF-01, GD4-CD-01
    return String(this.electronService.os.hostname() ?? '').trim();
  }

  ngOnDestroy() {
    if (this.refreshInterval) {
      clearInterval(this.refreshInterval);
    }
    if (this.receiveWatcher) {
      this.receiveWatcher.close();
    }
    if (this.serialButtonSubscription) {
      this.serialButtonSubscription.unsubscribe();
    }
    if (this.homeClickedSubscription) {
      this.homeClickedSubscription.unsubscribe();
    }
    const prescription = this.selectedPrescription;
    this.selectedPrescription = null;
    void this.turnOffPrescriptionLeds(prescription);
  }

  startRefreshTimer() {
    this.refreshInterval = setInterval(async () => {
      this.countdownSeconds--;
      this.progressPercent = (this.countdownSeconds / this.refreshSeconds) * 100;

      if (this.countdownSeconds <= 0) {
        await this.loadOrders();
        this.resetTimer();
      }
    }, 1000);
  }

  resetTimer() {
    this.countdownSeconds = this.refreshSeconds;
    this.progressPercent = 100;
  }

  /**
   * Cabinet map for this device, pulled down once per launch. Fire-and-forget:
   * loadOrders() must not wait on it, and a server that is down leaves the
   * cab_*.json already on disk untouched.
   */
  private syncCabinetMap(deviceCode: string) {
    this.drugService
      .autoSyncOnStartup(deviceCode)
      .then((positions: number) => {
        if (positions === 0) {
          this.toast.warning(
            'ไม่พบข้อมูลตำแหน่งยาในตู้ กรุณากด Sync ข้อมูล (Load Data) ก่อนใช้งาน',
          );
        }
      })
      .catch((error: any) => console.error('Failed to sync cabinet map:', error));
  }

  loadOrders(): Promise<any> {
    if (this.isSemed) {
      return Promise.resolve(this.prescriptions);
    }
    this.isLoading = true;

    const startDate = dayjs().format('YYYY-MM-DD');
    const endDate = dayjs().format('YYYY-MM-DD');

    // Get computer name from electron service REF-01
    const computerName = this.getComputerName();
    if (!computerName) {
      return Promise.resolve(this.prescriptions);
    }

    return new Promise((resolve, reject) => {
      this.orderService.getDevicePackages(startDate, endDate, computerName).subscribe({
        next: (res) => {
          this.isLoading = false;
          if (res.status !== 200 || !res.data || !res.data.deviceCode) {
            console.warn(`ไม่พบข้อมูลเครื่อง ${computerName} ในฐานข้อมูล -> บังคับย้ายไปหน้า Reprint`);
            this.router.navigate(['/reprint']);
            resolve([]);
            return;
          }
          if (res.status === 200 && res.data) {

            const device = res?.data
            //console.log(device.orderzone)
            this.devicename = res?.data?.deviceCode;
            this.orderService.setDeviceName(this.devicename);
            knownDeviceCode = this.devicename;

            // SE-MED ไม่มีตำแหน่งยาในตู้ และไม่ใช้รายการออเดอร์ (ดึงทีละใบตอนสแกน)
            if (this.isSemed) {
              this.prescriptions = [];
              resolve(this.prescriptions);
              return;
            }

            // เปิดโปรแกรมใหม่ -> ดึงตำแหน่งยาของตู้นี้จาก server ลงเครื่องหนึ่งครั้ง
            // loadOrders() ถูกเรียกซ้ำทุก 10 วินาที แต่ DrugService มี guard
            // startupSyncDone กันไว้แล้ว จึง sync จริงแค่ครั้งแรกของการรัน
            this.syncCabinetMap(this.devicename);

            const shelfname = "LED" + this.devicename.split('LED')[1];
            const prescriptions: any[] = res?.data?.prescription ?? [];
            prescriptions.forEach((item: any) => this.preparePrescription(item, shelfname));
            this.prescriptions = prescriptions
              .filter((item: any) => this.hasMedsInThisCabinet(item, shelfname))
              .sort((a: any, b: any) => new Date(b.genorderdatetime).getTime() - new Date(a.genorderdatetime).getTime());
          }
          console.log(this.prescriptions)
          resolve(this.prescriptions);
        },
        error: (err) => {
          this.isLoading = false;
          console.error('Failed to load orders:', err);
          reject(err);
        }
      });
    });
  }

  /** จับคู่ drugs กับ packagemaster กรองเฉพาะยาของตู้นี้ และคำนวณสถานะเสร็จของใบสั่งยา */
  private preparePrescription(item: any, shelfname: string) {
    if (!item.drugs || item.drugs.length === 0) {
      item.drugs = item.packagemaster ? JSON.parse(JSON.stringify(item.packagemaster)) : [];
    }

    item.drugs.map((drug: any) => {
      let pk = item.packagemaster.find((x: any) =>
        x.itemkeyid == drug.itemkeyid && drug.shelfname && x.shelfname === drug.shelfname
      );

      if (!pk) {
        pk = item.packagemaster.find((x: any) => x.itemkeyid == drug.itemkeyid);
      }

      if (!pk && drug.seq) {
        pk = item.packagemaster.find((x: any) => Number(x.seq) === Number(drug.seq));
      }

      if (pk) {
        drug.shelfzone = pk.shelfzone;
        drug.shelfname = pk.shelfname;
        drug.narcotics = pk.narcotics;
        drug.medtransferdatetime = pk.medtransferdatetime;

        drug.orderitemcodeori = pk.orderitemcodeori;
        if (!drug.itemkeyid) {
          drug.itemkeyid = pk.itemkeyid;
        }

        if (drug.orderqty == null || drug.orderqty === undefined) {
          drug.orderqty = pk.orderqty;
        }
        if (!drug.orderunitdesc) {
          drug.orderunitdesc = pk.orderunitdesc;
        }
      }
      drug.imageUrl = "http://" + this.orderService.getImageUrl(drug.orderitemcode);
    });

    // Sync drugs กับ packagemaster
    const drugMap = new Map(
      item.drugs.map((d: any) => [d.orderitemcodeori, d])
    );

    (item.packagemaster ?? []).forEach((pkg: any) => {

      const exists = item.drugs.some((drug: any) =>
        drug.orderitemcodeori === pkg.orderitemcodeori &&
        drug.shelfzone === pkg.shelfzone &&
        drug.shelfname === pkg.shelfname
      );

      if (exists) return;

      const baseDrug = drugMap.get(pkg.orderitemcodeori);

      item.drugs.push({
        ...(baseDrug || pkg),
        ...pkg,
        imageUrl:
          "http://" + this.orderService.getImageUrl(pkg.orderitemcode)
      });
    });

    item.drugs = item.drugs.filter((drug: any) => {

      if (
        drug.narcotics &&
        drug.narcotics.trim().toUpperCase() === 'Y'
      ) {
        return false;
      }

      const isCD =
        this.devicename === 'CD' ||
        this.devicename === 'CDMed1';

      if (isCD) {

        if (drug.medtransferdatetime) {
          return false;
        }

        return drug.shelfzone === 'CDMed1';
      }

      if (this.devicename === 'SE-MED') {
        return drug.shelfzone === 'SE-MED';
      }

      const isZ1Z2 =
        this.devicename === 'LED-Z1' ||
        this.devicename === 'LED-Z2';

      const isZ3Z4 =
        this.devicename === 'LED-Z3' ||
        this.devicename === 'LED-Z4';

      const isLEDKorL =
        this.devicename === 'LED-K' ||
        this.devicename === 'LED-L';

      if (isZ1Z2) {
        return (
          drug.shelfzone === shelfname ||
          /^R[1-4]$/.test(drug.shelfzone)
        );
      }

      if (isZ3Z4) {
        return (
          drug.shelfzone === shelfname ||
          drug.shelfzone === 'W'
        );
      }

      if (isLEDKorL) {
        return (
          drug.shelfzone === shelfname ||
          drug.shelfzone === 'YL'
        );
      }

      return drug.shelfzone === shelfname;
    });

    const allMedsInCabinetDone = item.drugs.length > 0 && item.drugs.every((drug: any) => {
      const pkg = item.packagemaster?.find((p: any) => {
        const isCodeMatch = (p.itemkeyid ? p.itemkeyid == drug.itemkeyid : p.orderitemcode === drug.orderitemcode);

        const isSharedZone = drug.shelfzone === 'W' || drug.shelfzone === 'YL' || (drug.shelfzone && /^R[1-4]$/.test(drug.shelfzone));
        const isShelfMatch = isSharedZone ? true : p.shelfname === drug.shelfname;

        return isCodeMatch && isShelfMatch;
      });

      return pkg && pkg.jobdatetime != null;
    });

    if (allMedsInCabinetDone) {
      const finishedDrug = item.drugs[0];
      const pkg = item.packagemaster?.find((p: any) =>
        (p.itemkeyid ? p.itemkeyid == finishedDrug.itemkeyid : p.orderitemcode === finishedDrug.orderitemcode)
        && (finishedDrug.shelfzone === 'W' || finishedDrug.shelfzone === 'YL' || /^R[1-4]$/.test(finishedDrug.shelfzone) ? true : p.shelfname === finishedDrug.shelfname)
      );
      item.jobdatetime = pkg?.jobdatetime || new Date().toISOString();
    } else {
      item.jobdatetime = null;
    }

    if (allMedsInCabinetDone) {
      const finishedDrug = item.drugs[0];
      if (finishedDrug.shelfzone && /^R[1-4]$/.test(finishedDrug.shelfzone)) {
        const pkg = item.packagemaster?.find((p: any) =>
          (p.itemkeyid ? p.itemkeyid == finishedDrug.itemkeyid : p.orderitemcode === finishedDrug.orderitemcode)
          && p.shelfname === finishedDrug.shelfname
        );
        item.jobdatetime = pkg?.jobdatetime || new Date().toISOString();
      } else {
        item.jobdatetime = finishedDrug.jobdatetime || new Date().toISOString();
      }
    } else {
      item.jobdatetime = null;
    }

    item.barcodeKey = String(item._id ?? item.itemidentify ?? '');
  }

  private hasMedsInThisCabinet(item: any, shelfname: string): boolean {
    const isZ1Z2 = this.devicename === 'LED-Z1' || this.devicename === 'LED-Z2';
    const isZ3Z4 = this.devicename === 'LED-Z3' || this.devicename === 'LED-Z4';
    const isLEDKorL = this.devicename === 'LED-K' || this.devicename === 'LED-L';
    return !!item.packagemaster?.some((drug: any) => {
      if (this.devicename === 'SE-MED') {
        return drug.shelfzone === 'SE-MED';
      }

      if (isZ1Z2) {
        return (
          drug.shelfzone === shelfname ||
          /^R[1-4]$/.test(drug.shelfzone)
        );
      }

      if (isZ3Z4) {
        return (
          drug.shelfzone === shelfname ||
          drug.shelfzone === 'W'
        );
      }

      if (isLEDKorL) {
        return (
          drug.shelfzone === shelfname ||
          drug.shelfzone === 'YL'
        );
      }
      return drug.shelfzone === shelfname;
    });
  }

  @HostListener('window:keydown', ['$event'])
  handleGlobalKeyDown(event: KeyboardEvent) {
    const currentTime = Date.now();
    const timeDiff = currentTime - this.lastKeyTime;

    if (event.key === 'Escape' && this.showImageModal) {
      this.closeImageModal();
      return;
    }

    // Reset buffer if typing is too slow (manual entry)
    if (timeDiff > this.barcodeThreshold) {
      this.barcodeBuffer = '';
    }

    if (event.key === 'Enter') {
      if (this.barcodeBuffer.length > 3) {
        if (this.showLoginModal && this.barcodeBuffer.includes('gd4|')) {
          this.loginUsername = this.barcodeBuffer;
          this.barcodeBuffer = '';
          this.confirmLogin();
          event.preventDefault();
          return;
        }
        this.onBarcodeScanned(this.barcodeBuffer);
        event.preventDefault();
        this.barcodeBuffer = '';
      }
    } else if (event.key.length === 1) {
      this.barcodeBuffer += event.key;
    }

    this.lastKeyTime = currentTime;
  }

  private isRescanLoading = false;

  private findScannedPrescription(barcode: string) {
    return this.prescriptions.find((rx: any) =>
      rx.barcodeKey === barcode ||
      String(rx._id ?? '') === barcode ||
      String(rx.itemidentify ?? '') === barcode
    );
  }

  async onBarcodeScanned(code: string) {
    console.log('Barcode recognized:', code);
    console.log(this.prescriptions[0]);
    const isGd4 = code.startsWith('gd4|');

    const barcode = isGd4
      ? code.split('gd4|')[1]
      : code;

    if (this.isSemed) {
      await this.openSemedPrescription(barcode);
      return;
    }

    let found = this.findScannedPrescription(barcode);

    // ใบสั่งยาที่เพิ่งออกอาจยังไม่อยู่ในรายการ (ดึงข้อมูลทุก refreshSeconds วินาที)
    // ดึงใหม่หนึ่งครั้งก่อน ไม่อย่างนั้นสแกนเร็วจะถูกมองว่าเป็นใบเก่าแล้วเด้งไป Reprint
    if (!found && !isGd4) {
      if (this.isRescanLoading) return;
      this.isRescanLoading = true;
      try {
        await this.loadOrders();
        this.resetTimer();
      } catch (err) {
        console.error('Reload before rescan failed:', err);
      } finally {
        this.isRescanLoading = false;
      }
      found = this.findScannedPrescription(barcode);
    }

    if (!found) {
      console.log('Not found in current list');

      if (isGd4) {
        this.toast.error('ไม่พบ ใบสั่งยา');
        return;
      }

      console.log('Open Reprint Modal immediately');
      if (this.devicename) {
        const shelfname = 'LED-' + this.devicename.replace('LED', '');
        console.log(shelfname);
      }
      this.reprintModalPrescriptionNo = barcode;
      this.reprintModalOpen = true;
      return;
    }

    if (found.jobdatetime) {
      console.log('Prescription exists but already done — checking items in this cabinet');

      const hasItemsInThisCabinet = found.drugs && found.drugs.length > 0;

      if (hasItemsInThisCabinet) {
        if (isGd4) {
          this.toast.error('ไม่พบ ใบสั่งยา');
          return;
        }
        this.reprintModalPrescriptionNo = barcode;
        this.reprintModalOpen = true;
      } else {
        this.toast.error('ไม่พบรายการยาในตู้ LED นี้');
      }
      return;
    }

    this.selectPrescription(found);
  }

  /** SE-MED: ดึงใบสั่งยาใบเดียวจาก server ตอนสแกน (แบบหน้า Reprint) แทนการโหลดออเดอร์ทั้งหมดมารอ */
  async openSemedPrescription(barcode: string) {
    barcode = barcode.trim();
    if (!barcode || this.isLoading || this.selectedPrescription || this.showLoginModal) return;

    this.semedQuery = barcode;
    this.semedError = null;
    this.isLoading = true;
    try {
      const res: any = await firstValueFrom(this.orderService.getPackageById(barcode));
      const found = res?.status === 200 ? res.data?.prescription?.[0] : null;
      if (!found) {
        this.semedError = `ไม่พบใบสั่งยา ${barcode}`;
        this.addSemedScan(barcode, 'notfound');
        return;
      }

      const shelfname = 'LED' + this.devicename.split('LED')[1];
      this.preparePrescription(found, shelfname);
      if (!this.hasMedsInThisCabinet(found, shelfname) || found.drugs.length === 0) {
        this.semedError = `ใบสั่งยา ${found.prescriptionno} ไม่มีรายการยา SE-MED`;
        this.addSemedScan(barcode, 'nozone', found);
        return;
      }
      this.prescriptions = [found];

      if (found.jobdatetime) {
        this.addSemedScan(barcode, 'done', found);
        this.reprintModalPrescriptionNo = barcode;
        this.reprintModalOpen = true;
        return;
      }

      this.addSemedScan(barcode, 'opened', found);
      this.semedQuery = '';
      this.selectPrescription(found);
    } catch (err) {
      console.error('SE-MED getPackageById error:', err);
      this.semedError = 'โหลดข้อมูลใบสั่งยาไม่สำเร็จ กรุณาลองใหม่';
      this.addSemedScan(barcode, 'error');
    } finally {
      this.isLoading = false;
    }
  }

  isSemedScanFound(scan: SemedScan): boolean {
    return scan.status === 'opened' || scan.status === 'done' || scan.status === 'nozone';
  }

  /** คลิกรายการสแกนล่าสุด: ใบที่พบ -> หน้า Reprint (ดูรายละเอียด/พิมพ์ซ้ำ), ใบที่ไม่พบ -> ค้นหาอีกครั้ง */
  openSemedScan(scan: SemedScan) {
    if (this.isSemedScanFound(scan)) {
      this.router.navigate(['/reprint'], { queryParams: { id: scan.code } });
      return;
    }
    this.openSemedPrescription(scan.code);
  }

  private addSemedScan(code: string, status: SemedScan['status'], rx?: any) {
    semedRecentScans.unshift({
      code,
      prescriptionno: rx?.prescriptionno,
      patientname: rx?.patientname,
      time: new Date(),
      status,
    });
    semedRecentScans.splice(SEMED_RECENT_MAX);
  }

  confirmReprintModal() {
    if (this.reprintModalPrescriptionNo) {
      this.router.navigate(['/reprint'], { queryParams: { id: this.reprintModalPrescriptionNo } });
    }
    this.closeReprintModal();
  }

  closeReprintModal() {
    this.reprintModalOpen = false;
    this.reprintModalPrescriptionNo = '';
  }


  isMedEnabled(med: Medication): boolean {
    const prescription = this.selectedPrescription;
    if (!prescription) return false;
    if (this.isMedDone(med)) return false;

    if (!med.shelfname || this.isSemed) return true;

    // Find all medications in this prescription that share the same shelfname and ARE NOT DONE
    const pendedDrugsAtShelf = prescription.drugs.filter(d =>
      d.shelfname === med.shelfname && !this.isMedDone(d)
    );

    // If there are multiple, only the first one in the list is considered "enabled"
    if (pendedDrugsAtShelf.length > 1) {
      // Compare by itemkeyid (unique ID for the specific entry)
      return pendedDrugsAtShelf[0].orderitemcodeori === med.orderitemcodeori &&
        pendedDrugsAtShelf[0].itemkeyid === med.itemkeyid;
    }

    return true;
  }

  async selectPrescription(prescription: Prescription, bypassLogin = false) {
    if (!bypassLogin && !this.selectedPrescription) {
      this.pendingPrescriptionToSelect = prescription;
      this.showLoginModal = true;
      this.loginUsername = '';
      this.loginPassword = '';
      this.loginErrorMessage = '';
      setTimeout(() => {
        const inputEl = document.getElementById('usernameInput');
        if (inputEl) inputEl.focus();
      }, 500);
      return;
    }

    this.selectedPrescription = prescription;
    this.MY = this.auth.getUser();

    if (this.isSemed) {
      await this.autoPrintSemedMeds();
      return;
    }

    if (this.selectedPrescription && this.selectedPrescription.drugs) {
      for (const drug of this.selectedPrescription.drugs) {
        if (drug.shelfzone !== this.devicename) continue;

        const position = this.parseShelfPosition(drug.shelfname);
        if (!position) continue;

        const isEnabled = this.isMedEnabled(drug);

        if (position && isEnabled) {
          let lot = '';
          let exp = '';
          let stockQty = '';

          try {
            const drugData = await this.drugService.getLocalDrugByCode(drug);
            if (drugData && drugData.stockinfo) {
              const validStock = drugData.stockinfo.filter((item: any) => item.Quantity > 0);
              if (validStock.length > 0) {
                validStock.sort((a: any, b: any) => new Date(a.exp).getTime() - new Date(b.exp).getTime());
                const oldestLot = validStock[0];
                lot = oldestLot.lot ?? '';
                exp = oldestLot.exp && oldestLot.exp !== 'Invalid Date' && oldestLot.exp !== '' ? dayjs(oldestLot.exp).format('YYYY-MM-DD') : '';
                stockQty = oldestLot.Quantity != null ? oldestLot.Quantity.toString() : '';
              }
            }
          } catch (err) {
            console.error('Failed to load local stock info:', err);
          }

          const qty = drug.orderqty.toString();
          if (exp === 'Invalid Date' || exp === '') exp = '-';
          const waitingTime = this.selectedPrescription ? this.getWaitingTime(this.selectedPrescription.genorderdatetime) : '';
          console.log('Order', position.row, position.column, qty, waitingTime, lot, exp, stockQty, 0, 255, 0);
          await this.serialledService.Order(position.row, position.column, qty, waitingTime, lot, exp, stockQty, 0, 255, 0);

          if (this.electronService.isElectron) {
            const singleDrugPrescription = {
              ...this.selectedPrescription,
              drugs: [drug]
            };
            await this.writePrescriptionToFile(singleDrugPrescription);
          }

          await new Promise(resolve => setTimeout(resolve, 700));
        }
      }
    }

    const isAutoPrintDevice = this.devicename === 'LED-Z1' || this.devicename === 'LED-Z2' || this.devicename === 'LED-Z3' || this.devicename === 'LED-Z4' || this.devicename === 'LED-K' || this.devicename === 'LED-L';
    if (isAutoPrintDevice) {
      await this.autoPrintSharedZoneMeds();
    }
  }

  cancelLogin() {
    this.showLoginModal = false;
    this.loginUsername = '';
    this.loginPassword = '';
    this.loginErrorMessage = '';
    this.pendingPrescriptionToSelect = null;
  }

  confirmLogin() {
    if (!this.loginUsername) {
      this.loginErrorMessage = 'กรุณากรอกชื่อผู้ใช้หรือสแกนบัตร';
      return;
    }
    this.isLoading = true;
    this.loginErrorMessage = '';

    const isBarcode = this.loginUsername.includes('gd4|');
    const cleanUsername = isBarcode ? this.loginUsername.split('gd4|')[1] : this.loginUsername;

    const loginObs = (isBarcode || !this.loginPassword)
      ? this.auth.loginbarcode(cleanUsername)
      : this.auth.login(cleanUsername, this.loginPassword);

    loginObs.subscribe({
      next: async (res: any) => {
        this.isLoading = false;
        if (res.status === 200 && res.data) {
          this.auth.setUser(res.data);
          this.MY = res.data;
          this.showLoginModal = false;
          if (this.pendingPrescriptionToSelect) {
            const rx = this.pendingPrescriptionToSelect;
            this.pendingPrescriptionToSelect = null;
            await this.selectPrescription(rx, true);
          }
        } else {
          this.loginErrorMessage = 'ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง';
        }
      },
      error: (err: any) => {
        this.isLoading = false;
        console.error('Login error in modal:', err);
        this.loginErrorMessage = 'เกิดข้อผิดพลาดในการเชื่อมต่อ';
      }
    });
  }

  private parseShelfPosition(shelfname?: string): { row: number; column: number } | null {
    if (!shelfname) return null;

    let positionStr = '';

    if (shelfname.includes('-')) {
      const parts = shelfname.split('-');
      if (parts.length >= 2) {
        positionStr = parts[1];
      }
    } else {
      positionStr = shelfname.toString().trim();
    }
    if (!positionStr || positionStr.length < 2) return null;

    const row = parseInt(positionStr.charAt(0), 10);
    const columnPart = parseInt(positionStr.substring(1), 10);
    const column = columnPart - 1;

    if (isNaN(row) || isNaN(column)) return null;

    return { row, column };
  }

  private findDrugBySerialPosition(row: number, addr: number): Medication | null {
    if (!this.selectedPrescription?.drugs?.length) return null;

    return this.selectedPrescription.drugs.find(drug => {
      const position = this.parseShelfPosition(drug.shelfname);
      if (!position) return false;

      return position.row === row && position.column === addr && !this.isMedDone(drug);
    }) || null;
  }

  private handleSerialButtonEvent(rowValue: string, addrValue: string, qty: string) {
    const currentTime = Date.now();

    if (currentTime - this.lastHardwarePressTime < this.hardwareDebounceThreshold) {
      console.warn('⚠️ บล็อกสัญญาณปุ่มกดจาก Hardware เนื่องจากกดเบิ้ลไวเกินไป');
      return;
    }

    const row = Number(rowValue);
    const addr = Number(addrValue);
    if (Number.isNaN(row) || Number.isNaN(addr)) {
      console.warn('Serial button event contains invalid coordinates:', rowValue, addrValue);
      return;
    }

    const drug = this.findDrugBySerialPosition(row, addr);
    if (!drug) {
      console.log(`No drug matched serial position row=${row}, addr=${addr}`);
      return;
    }

    this.lastHardwarePressTime = currentTime;

    console.log(`Serial data matched drug: ${drug.orderitemname} at ${drug.shelfname}`);
    this.toast.info(`Button press matched ${drug.orderitemname} at ${drug.shelfname}`);

    if (!this.isMedDone(drug)) {
      this.pickUpMed(drug);
    }
  }

  private async writePrescriptionToFile(prescription: Prescription) {
    // load stock
    console.log(prescription)
    let stock: any = [];
    prescription.drugs.map(async (drug: any) => {
      const drugData = await this.drugService.getLocalDrugByCode(drug);
      if (drugData) {
        drugData.stockinfo = drugData.stockinfo.filter((item: any) => item.Quantity > 0)
        stock = drugData.stockinfo.sort((a: any, b: any) => new Date(a.exp).getTime() - new Date(b.exp).getTime())
        // drug.stockinfo = stock
        drug.stockinfo = stock
        drug.lot = stock[0].lot ?? null;
        drug.exp = stock[0].exp ?? null
        drug.Quantity = stock[0].Quantity ?? null;
        drug.jobuser = this.MY.userID
      }
      // console.log(stock)
      // const lot=stock.find((item:any)=>item.lotNumber===drug.lotNumber)
    })
    console.log(prescription)
    try {
      console.log('write to path', APP_CONFIG.genorderpath)
      const fs = this.electronService.fs;
      const path = APP_CONFIG.genorderpath;
      const fileName = `order_${prescription.prescriptionno}.json`;
      const filePath = `${path}/${fileName}`;
      console.log(filePath)
      // Ensure directory exists
      if (!fs.existsSync(path)) {
        fs.mkdirSync(path, { recursive: true });
      }
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      const data = JSON.stringify(prescription, null, 2);
      fs.writeFileSync(filePath, data, 'utf8');
      console.log(`Prescription data written to: ${filePath}`);
    } catch (error) {
      console.error('Failed to write prescription data:', error);
    }
  }

  // ปิดไฟทุกตำแหน่งของใบยานี้ในตู้เครื่องนี้ และเคลียร์ orderqty บนจอเป็น ' '
  private async turnOffPrescriptionLeds(prescription: Prescription | null) {
    if (prescription && prescription.drugs) {
      const sentPositions = new Set<string>();
      for (const drug of prescription.drugs) {
        if (drug.shelfzone !== this.devicename) continue;
        const position = this.parseShelfPosition(drug.shelfname);
        if (!position) continue;
        const posKey = `${position.row}-${position.column}`;
        if (sentPositions.has(posKey)) continue;
        sentPositions.add(posKey);
        const { row, column } = position;

        let lot = '';
        let exp = '';
        let stockQty = '';

        try {
          const drugData = await this.drugService.getLocalDrugByCode(drug);
          if (drugData && drugData.stockinfo) {
            const validStock = drugData.stockinfo.filter((item: any) => item.Quantity > 0);
            if (validStock.length > 0) {
              validStock.sort((a: any, b: any) => new Date(a.exp).getTime() - new Date(b.exp).getTime());
              const oldestLot = validStock[0];
              lot = oldestLot.lot ?? '';
              exp = (oldestLot.exp && oldestLot.exp !== 'Invalid Date' && oldestLot.exp != '') ? dayjs(oldestLot.exp).format('YYYY-MM-DD') : '';
              stockQty = oldestLot.Quantity != null ? oldestLot.Quantity.toString() : '';
            }
          }
        } catch (err) {
          console.error('Failed to load local stock info for drug:', drug.orderitemname, err);
        }

        if (exp === "Invalid Date" || exp == "") {
          exp = "-";
        }

        await this.serialledService.Order(row, column, ' ', '', lot, exp, stockQty, 0, 0, 0);
        console.log('LED off', row, column, ' ', '', lot, exp, stockQty, 0, 0, 0);
        await new Promise(resolve => setTimeout(resolve, 700));
      }
    }
  }

  async closePrescription() {
    // เคลียร์ selectedPrescription ก่อน เพื่อกันการส่งปิดไฟซ้ำเมื่อถูกเรียกพร้อมกัน (auto close + กด home)
    const prescription = this.selectedPrescription;
    this.selectedPrescription = null;
    if (!this.isSemed) {
      await this.turnOffPrescriptionLeds(prescription);
    }
    if (this.electronService.isElectron) {
      this.clearGenOrderPath();
    }
    this.auth.logoff();
    this.MY = null;
    // logoff ล้าง sessionStorage ทั้งหมด — SE-MED ไม่ได้ดึงออเดอร์ซ้ำทุก 10 วิ จึงต้องคืนชื่อเครื่องให้ header เอง
    if (this.devicename) {
      this.orderService.setDeviceName(this.devicename);
    }
  }

  private clearGenOrderPath() {
    try {
      const fs = this.electronService.fs;
      const path = APP_CONFIG.genorderpath;
      const receivepath = APP_CONFIG.receivepath;

      if (fs.existsSync(path)) {
        const files = fs.readdirSync(path);
        for (const file of files) {
          const filePath = `${path}/${file}`;
          if (fs.lstatSync(filePath).isFile()) {
            fs.unlinkSync(filePath);
          }
        }
        console.log(`Cleared genorderpath: ${path}`);
      }
      if (fs.existsSync(receivepath)) {
        const files = fs.readdirSync(receivepath);
        for (const file of files) {
          const filePath = `${receivepath}/${file}`;
          if (fs.lstatSync(filePath).isFile()) {
            fs.unlinkSync(filePath);
          }
        }
        console.log(`Cleared receivepath: ${receivepath}`);
      }
    } catch (error) {
      console.error('Failed to clear genorderpath:', error);
    }
  }

  getImage(img: any) {
    return this.orderService.getImageUrl(img);
  }

  previewImage(imageUrl?: string | null, event?: Event) {
    if (event) {
      event.stopPropagation();
    }
    if (!imageUrl) {
      return;
    }

    this.selectedPreviewImage = imageUrl;
    this.showImageModal = true;
  }

  closeImageModal() {
    this.showImageModal = false;
    this.selectedPreviewImage = '';
  }
  shelfname(shelfname: any) {
    return shelfname?.split('-')[1] ?? 'Wards Storage';
  }

  async pickUpMed(med: any) {
    // console.log(med)
    if (this.isSemed) {
      // ปุ่มนี้ใช้สั่งพิมพ์ซ้ำเฉพาะตัวที่พิมพ์ไม่ผ่านระหว่างพิมพ์ต่อเนื่อง
      await this.autoPrintSemedMeds([med]);
      return;
    }
    this.printMed(med);
    const result = await this.onfilePrint(med.itemkeyid);

    if (result) {
      this.toast.success(`Picked up: ${med.orderitemname} (${med.orderqty} ${med.orderunitdesc})`);

      // Refresh LED state to enable next medication at the same shelf if any
      if (this.selectedPrescription) {
        await this.selectPrescription(this.selectedPrescription);
      }

      // Check if all drugs are now done
      if (this.selectedPrescription) {
        const allDone = this.selectedPrescription.drugs.every(drug => this.isMedDone(drug));
        if (allDone) {
          console.log('All medications organized — returning to home in 1.5s');
          setTimeout(() => this.closePrescription(), 1500);
        }
      }
    }
  }

  getWaitingTime(genorderdatetime: string): string {
    if (!genorderdatetime) return '';
    try {
      // First try standard Day.js parsing
      let start = dayjs(genorderdatetime);
      if (!start.isValid()) {
        // Fallback: Check if it's formatted as DD/MM/YYYY HH:mm:ss
        // e.g. "30/05/2026 16:53:11"
        const parts = genorderdatetime.split(/[\s/:]+/);
        if (parts.length >= 5) {
          const day = parseInt(parts[0], 10);
          const month = parseInt(parts[1], 10) - 1;
          const year = parseInt(parts[2], 10);
          const hour = parseInt(parts[3], 10);
          const minute = parseInt(parts[4], 10);
          const second = parts[5] ? parseInt(parts[5], 10) : 0;
          const fallbackDate = new Date(year, month, day, hour, minute, second);
          if (!isNaN(fallbackDate.getTime())) {
            start = dayjs(fallbackDate);
          }
        }
      }

      if (!start.isValid()) {
        console.warn('Unable to parse genorderdatetime:', genorderdatetime);
        return '';
      }

      const diffMins = dayjs().diff(start, 'minute');
      if (diffMins < 0) return '0m';
      if (diffMins < 60) return `${diffMins}m`;
      const diffHrs = Math.floor(diffMins / 60);
      const remMins = diffMins % 60;
      return `${diffHrs}h ${remMins}m`;
    } catch (e) {
      console.error('Error calculating waiting time:', e);
      return '';
    }
  }

  /** Returns true when a med card should be grayed-out (already dispensed) */
  isMedDone(med: any): boolean {
    const prescription = this.selectedPrescription;
    const currentRx = prescription || this.prescriptions.find(rx => rx.prescriptionno === med.prescriptionno);
    if (!currentRx) return false;

    if (med.itemkeyid && this.completedItemKeyIds.has(med.itemkeyid)) {
      return true;
    }
    if (med.jobdatetime != null) {
      return true;
    }

    const pkg = currentRx.packagemaster?.find((p: any) => {
      const isCodeMatch = (p.itemkeyid ? p.itemkeyid == med.itemkeyid : p.orderitemcode === med.orderitemcode);
      const isShelfMatch = p.shelfname === med.shelfname;
      const isOriMatch = p.orderitemcodeori === med.orderitemcodeori;

      return isCodeMatch && isShelfMatch && isOriMatch && p.jobdatetime != null;
    });

    return !!pkg;
  }

  /**
   * SE-MED: วาดสติกเกอร์ทุกรายการที่ยังไม่เสร็จเป็นเอกสารเดียวแล้วสั่งพิมพ์ครั้งเดียว
   * (ไม่ส่งไฟ LED ไม่เขียนไฟล์ GENORDER) พิมพ์ผ่านแล้วค่อยบันทึกว่าเสร็จทีละรายการ
   */
  private async autoPrintSemedMeds(drugs?: Medication[]) {
    if (this.isSemedPrinting || !this.selectedPrescription?.drugs?.length) return;

    this.MY = this.auth.getUser() ?? this.MY;
    if (!this.MY?.userID) {
      this.toast.error('ไม่พบข้อมูลผู้ใช้งาน กรุณาล็อกอินใหม่อีกครั้ง');
      return;
    }

    const pending = (drugs ?? this.selectedPrescription.drugs).filter(d => !this.isMedDone(d) && d.itemkeyid);
    if (pending.length === 0) return;

    this.isSemedPrinting = true;
    try {
      // ยาที่ itemkeyid ซ้ำกันใช้ฉลากเดียว (buildPrintLabel รวมจำนวนให้แล้ว)
      const toPrint = new Map<string, { rx: any; drug: any }>();
      for (const drug of pending) {
        const key = drug.itemkeyid || drug.orderitemcodeori!;
        if (this.printedOrderItemCodeOri.has(key) || toPrint.has(key)) continue;
        const label = this.buildPrintLabel(drug);
        if (label) toPrint.set(key, label);
      }

      if (toPrint.size > 0) {
        const printResult = await this.printService.printMedicationLabels([...toPrint.values()]);
        if (!printResult?.success) {
          console.error('SE-MED batch print failed:', printResult?.error);
          this.toast.error(`พิมพ์สติกเกอร์ไม่สำเร็จ: ${printResult?.error || 'unknown error'} กดปุ่มที่รายการเพื่อพิมพ์ซ้ำ`);
          return;
        }
        toPrint.forEach((_, key) => this.printedOrderItemCodeOri.add(key));
      }

      // markDrugDone อัพเดททุกแพ็คของ itemkeyid นั้นอยู่แล้ว จึงเรียกครั้งเดียวต่อ itemkeyid
      const toMark = new Map<string, Medication>();
      for (const drug of pending) {
        const key = drug.itemkeyid || drug.orderitemcodeori!;
        if (this.printedOrderItemCodeOri.has(key) && !toMark.has(key)) toMark.set(key, drug);
      }
      const results = await Promise.allSettled([...toMark.values()].map(d => this.markDrugDone(d)));
      const failed = results.filter(r => r.status === 'rejected').length;
      if (failed > 0) {
        this.toast.error(`บันทึกสถานะไม่สำเร็จ ${failed} รายการ กดปุ่มที่รายการเพื่อบันทึกซ้ำ`);
        return;
      }
    } catch (error) {
      console.error('autoPrintSemedMeds failed:', error);
      this.toast.error('เกิดข้อผิดพลาดขณะพิมพ์สติกเกอร์ กดปุ่มที่รายการเพื่อพิมพ์ซ้ำ');
      return;
    } finally {
      this.isSemedPrinting = false;
    }

    if (this.selectedPrescription?.drugs.every(d => this.isMedDone(d))) {
      this.toast.success(`พิมพ์สติกเกอร์ครบ ${this.selectedPrescription.prescriptionno}`);
      setTimeout(() => this.closePrescription(), 1500);
    }
  }

  private async autoPrintSharedZoneMeds() {
    if (!this.selectedPrescription?.drugs?.length) return;

    const isZ1Z2 =
      this.devicename === 'LED-Z1' ||
      this.devicename === 'LED-Z2';

    const isZ3Z4 =
      this.devicename === 'LED-Z3' ||
      this.devicename === 'LED-Z4';

    const isLEDKorL =
      this.devicename === 'LED-K' ||
      this.devicename === 'LED-L';

    const autoPrintDrugs = this.selectedPrescription.drugs.filter(drug => {

      if (this.isMedDone(drug)) return false;

      if (isZ1Z2 && /^R[1-4]$/.test(drug.shelfzone ?? ''))
        return true;

      if (isZ3Z4 && drug.shelfzone === 'W')
        return true;

      if (isLEDKorL && drug.shelfzone === 'YL') {
        // เช็คว่ายาตัวนี้ (orderitemcodeori เดียวกัน) มี sibling อยู่ที่ตู้ K/L หรือไม่
        const hasSiblingInCabinetZone = this.selectedPrescription!.drugs.some(d =>
          d.orderitemcodeori === drug.orderitemcodeori &&
          d.shelfzone === this.devicename &&
          !this.isMedDone(d)
        );

        // ถ้ามี sibling ที่ยังไม่ done -> เป็นเคสแตก pack ต้องรอกดปุ่มที่ตู้ก่อน ไม่ auto print ตรงนี้
        if (hasSiblingInCabinetZone) return false;

        // ไม่มี sibling -> เป็นเคส YL ล้วนๆ auto print ได้ทันที
        return true;
      }

      return false;
    });

    if (autoPrintDrugs.length === 0) return;

    try {
      for (const drug of autoPrintDrugs) {

        if (this.isMedDone(drug))
          continue;

        if (!this.printedOrderItemCodeOri.has(drug.orderitemcodeori!)) {
          this.printMed(drug);
        }

        if (drug.itemkeyid) {
          await this.onfilePrint(drug.itemkeyid);
        }

        this.toast.success(
          `Auto Picked up: ${drug.orderitemname} (${drug.orderqty} ${drug.orderunitdesc})`
        );

        await new Promise(resolve => setTimeout(resolve, 700));
      }
    } catch (error) {

      console.error(error);

    }

    if (this.selectedPrescription) {

      const allDone =
        this.selectedPrescription.drugs.every(d => this.isMedDone(d));

      if (allDone) {
        setTimeout(() => this.closePrescription(), 1500);
      }
    }
  }
  /** Number of drugs in the open prescription that are already done */
  get doneCount(): number {
    return this.selectedPrescription?.drugs.filter(d => this.isMedDone(d)).length ?? 0;
  }

  /** Drugs sorted: pending first, done (grayed) last */
  get sortedDrugs(): any[] {
    if (!this.selectedPrescription) return [];
    return [...this.selectedPrescription.drugs].sort((a, b) => {
      const aDone = this.isMedDone(a) ? 1 : 0;
      const bDone = this.isMedDone(b) ? 1 : 0;
      return aDone - bDone;
    });
  }

  private startFolderWatcher() {
    if (!this.electronService.isElectron) return;

    const fs = this.electronService.fs;
    const path = this.electronService.require('path');
    const receivePath = APP_CONFIG.receivepath;

    // Ensure directory exists
    if (!fs.existsSync(receivePath)) {
      fs.mkdirSync(receivePath, { recursive: true });
    }

    console.log(`Watching folder: ${receivePath}`);

    try {
      this.receiveWatcher = fs.watch(receivePath, (eventType, filename) => {
        if (eventType === 'rename' && filename) {
          const filePath = path.join(receivePath, filename);

          // Small delay to ensure file is fully written
          setTimeout(async () => {
            if (fs.existsSync(filePath)) {
              const stats = fs.statSync(filePath);
              if (stats.isFile()) {
                console.log(`New file detected: ${filename}`);
                if (filename.includes('print_')) {
                  this.onfilePrint(filename).then((res) => {
                    fs.unlinkSync(filePath);
                    this.loadOrders().then(() => {
                      if (this.selectedPrescription) {
                        // Refresh the file written to GENORDER
                        this.selectPrescription(this.selectedPrescription);

                        // Check if ALL drugs are now grayed-out (done)
                        const allDone = this.selectedPrescription.drugs.every(
                          (drug: any) => this.isMedDone(drug)
                        );
                        if (allDone) {
                          console.log('All drugs done — redirecting to home list in 1.5s');
                          setTimeout(() => this.closePrescription(), 1500);
                        }
                      }
                    });
                  });
                } else {
                  this.onFileReceived(filePath);
                }
              }
            }
          }, 100);
        }
      });
    } catch (error) {
      console.error('Failed to start folder watcher:', error);
    }
  }


  // On File Print (after push button)
  private async onfilePrint(filename: string): Promise<string | null> {
    const currentUser = this.auth.getUser();
    if (currentUser) {
      this.MY = currentUser;
    }

    if (!this.MY || !this.MY.userID) {
      console.error('❌ ไม่สามารถบันทึกฐานข้อมูลได้เนื่องจากไม่พบข้อมูลผู้ใช้งาน (UserID เป็น null)');
      this.toast.error('ไม่พบข้อมูลผู้ใช้งาน กรุณาล็อกอินใหม่อีกครั้ง');
      return null;
    }

    const namePart = filename.replace('print_', '').split('.')[0];
    const searchName = namePart.split(' ')[0];

    const foundDrug = this.selectedPrescription?.drugs.find((drug: any) =>
      drug.itemkeyid === searchName && !this.isMedDone(drug)
    ) || this.selectedPrescription?.drugs.find((drug: any) =>
      drug.itemkeyid === searchName
    );

    if (!foundDrug) {
      console.warn('❌ ไม่พบข้อมูลยาที่ตรงกับ itemkeyid:', searchName);
      return null;
    }

    try {
      if (this.selectedPrescription) {
        const printKey = foundDrug.itemkeyid || foundDrug.orderitemcodeori;

        if (!this.printedOrderItemCodeOri.has(printKey)) {
          const label = this.buildPrintLabel(foundDrug);
          if (!label) return null;
          const { rx: customPrescriptionForPrint, drug: printDrug } = label;

          console.log('Printing target drug:', printDrug);

          const printResult = await this.printService.printMedicationLabel(
            customPrescriptionForPrint,
            printDrug
          );

          if (!printResult || !printResult.success) {
            console.error('Print failed:', printResult?.error);
            this.toast.error(`พิมพ์สติกเกอร์ไม่สำเร็จ: ${printResult?.error || 'unknown error'} กรุณากดปุ่มซ้ำอีกครั้ง`);
            return null;
          }

          this.printedOrderItemCodeOri.add(printKey);
        }
      }
    } catch (printError) {
      console.error('Failed to print medication label:', printError);
      this.toast.error('เกิดข้อผิดพลาดขณะพิมพ์สติกเกอร์ กรุณากดปุ่มซ้ำอีกครั้ง');
      return null;
    }

    await this.markDrugDone(foundDrug);
    return foundDrug.orderitemcode;
  }

  /** สร้างข้อมูลฉลากของยา 1 รายการ (รวมจำนวนจากทุกแพ็คที่ itemkeyid เดียวกัน) */
  private buildPrintLabel(foundDrug: Medication): { rx: any; drug: any } | null {
    const rx = this.selectedPrescription;
    if (!rx) return null;

    let targetPackages = (rx.packagemaster ?? []).filter((p: any) =>
      p.itemkeyid === foundDrug.itemkeyid
    );

    // ถ้าค้นด้วย itemkeyid ไม่เจอ ค่อย fallback หาด้วย orderitemcodeori ที่อยู่ shelfzone เดียวกันเท่านั้น
    if (targetPackages.length === 0) {
      targetPackages = (rx.packagemaster ?? []).filter((p: any) =>
        p.orderitemcodeori === foundDrug.orderitemcodeori &&
        p.shelfzone === foundDrug.shelfzone
      );
    }

    if (targetPackages.length === 0) {
      console.warn('No package found for itemkeyid:', foundDrug.itemkeyid);
      this.toast.error('ไม่พบข้อมูลแพ็คยา กรุณาติดต่อผู้ดูแลระบบ');
      return null;
    }

    const totalQty = targetPackages.reduce(
      (sum: number, p: any) => sum + (p.orderqty ?? 0),
      0
    );

    const cleanName = (
      targetPackages.find((p: any) => !p.orderitemname?.includes('*'))?.orderitemname
      ?? foundDrug.orderitemname
      ?? ''
    ).replace(/\s*\*\s*\d+\s*$/, '').trim();

    const printDrug = {
      ...foundDrug,
      orderitemname: cleanName,
      orderqty: totalQty > 0 ? totalQty : foundDrug.orderqty,
      mergedQty: true
    };

    const customPrescriptionForPrint = {
      ...rx,
      packagemaster: targetPackages,
      drugs: [printDrug]
    };

    return { rx: customPrescriptionForPrint, drug: printDrug };
  }

  /** ตัดสต็อกในตู้ (ยกเว้น SE-MED) และบันทึก jobdatetime ของทุกแพ็คที่ยังไม่เสร็จ */
  private async markDrugDone(foundDrug: Medication) {
    if (foundDrug.shelfname && foundDrug.shelfname !== 'SE-MED') {
      const pos = foundDrug.shelfname.includes('-') ? foundDrug.shelfname.split('-')[1] : foundDrug.shelfname;
      if (pos) {
        const dbFilename = `cab_${pos.toLowerCase()}.json`;
        const drugData = await this.jsondbService.readdata(dbFilename);
        if (drugData && drugData.stockinfo && drugData.stockinfo.length > 0) {
          let remainingQty = foundDrug.orderqty;

          for (let i = 0; i < drugData.stockinfo.length && remainingQty > 0; i++) {
            const stock = drugData.stockinfo[i];
            const originalQty = stock.Quantity || 0;
            if (originalQty <= 0) continue;

            if (originalQty >= remainingQty) {
              stock.Quantity -= remainingQty;
              remainingQty = 0;
            } else {
              remainingQty -= originalQty;
              stock.Quantity = 0;
            }

            const findParams = {
              drugPosition: stock.drugPosition,
              lot: stock.lot,
              drugCode: stock.drugCode,
              location: stock.location,
            };
            const updateParams = {
              ...stock,
              exp: dayjs(stock.exp).format('YYYY-MM-DD'),
            };

            try {
              await this.drugService.updateStock(findParams, updateParams);
            } catch (error) {
              console.error(`onfilePrint: Failed to update stock lot ${stock.lot}`, error);
            }
          }

          drugData.volume = drugData.stockinfo.reduce((acc: number, s: any) => acc + (s.Quantity || 0), 0);
          await this.jsondbService.writedata(dbFilename, drugData);

          try {
            await this.drugService.update(drugData);
          } catch (error) {
            console.error('onfilePrint: Failed to update general drug info', error);
          }
        }
      }
    }

    const pendingPackages = (this.selectedPrescription?.packagemaster ?? []).filter((p: any) =>
      p.itemkeyid === foundDrug.itemkeyid && p.jobdatetime == null
    );

    for (const pkg of pendingPackages) {
      await new Promise<void>((resolve, reject) => {
        this.orderService.updatePackage(
          pkg,
          this.MY.userID,
          this.MY.fullname
        ).subscribe({
          next: (res) => {
            if (res.status === 200) {
              this.selectedPrescription?.packagemaster?.forEach((p: any) => {
                if (p._id === pkg._id) {
                  p.jobdatetime = res.data[0]?.jobdatetime || new Date().toISOString();
                  p.jobuser = this.MY.userID;
                  p.jobname = this.MY.fullname;
                }
              });
            } else {
              reject(new Error(`Failed to update package ${pkg._id}`));
            }
          },
          error: reject,
          complete: () => resolve()
        });
      });
    }
  }

  private onFileReceived(filePath: string) {
    try {
      const fs = this.electronService.fs;
      const content = fs.readFileSync(filePath, 'utf8');
      if (!content) return;

      const prescription = JSON.parse(content);
      console.log('Received prescription from file:', prescription);

      if (prescription && prescription.prescriptionno) {
        // Find if it's already in our list
        const existing = this.prescriptions.find(rx => rx.prescriptionno === prescription.prescriptionno);
        if (existing) {
          this.selectPrescription(existing);
        } else {
          // If not in list, maybe add it or just select it if we want to show it
          // For now, let's just log it. You might want to refresh orders or add it to the array.
          this.loadOrders();
        }

        // Delete file after processing to avoid re-processing
        fs.unlinkSync(filePath);
      }
    } catch (error) {
      console.error('Error processing received file:', error);
    }
  }

  printMed(med: Medication) {
    if (!this.electronService.isElectron || !this.selectedPrescription) return;

    try {
      const fs = this.electronService.fs;
      const path = APP_CONFIG.genorderpath;

      const fileName = `reprint_${this.selectedPrescription?.prescriptionno}_${med.orderitemcode || 'med'}.json`;
      const filePath = `${path}/${fileName}`;

      const reprintData = {
        ...this.selectedPrescription,
        reprint_date: dayjs().format('YYYY-MM-DD HH:mm:ss'),
        drugs: [med]
      };

      if (!fs.existsSync(path)) {
        fs.mkdirSync(path, { recursive: true });
      }

      fs.writeFileSync(filePath, JSON.stringify(reprintData, null, 2));
      console.log(`Reprint file generated: ${filePath}`);
      this.toast.success(`Print command sent for ${med.orderitemname}`);

    } catch (err) {
      console.error('Failed to save reprint file:', err);
      this.toast.error('Failed to output print file.');
    }
  }

  async printReport() {
    if (!this.selectedPrescription) return;

    this.isLoading = true;
    try {
      const result = await this.printService.printMedicationReport(this.selectedPrescription);
      if (result.success) {
        this.toast.success('Medication report sent to printer');
      } else {
        this.toast.error(`Print failed: ${result.error}`);
      }
    } catch (err: any) {
      this.toast.error(`Printing error: ${err.message || err}`);
    } finally {
      this.isLoading = false;
    }
  }

  async previewMed(med: Medication) {
    if (!this.selectedPrescription) return;
    this.isLoading = true;
    try {
      const result = await this.printService.printMedicationLabel(this.selectedPrescription, med, '', true);

      if (result.success) {
        this.toast.success('Sticker preview generated');
      } else {
        this.toast.error(`Preview failed: ${result.error}`);
      }
    } catch (err: any) {
      this.toast.error(`Preview error: ${err.message || err}`);
    } finally {
      this.isLoading = false;
    }
  }
}


