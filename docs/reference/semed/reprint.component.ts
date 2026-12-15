import { Component, inject, HostListener, OnInit } from '@angular/core';
import { Router, ActivatedRoute } from '@angular/router';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { OrderService, ElectronService, JsondbService, ToastService, AuthService, PrintService } from '../../core/services';
import { APP_CONFIG } from '../../../environments/environment';
import { forkJoin } from 'rxjs';
import dayjs from 'dayjs';

export interface Medication {
  orderitemcode: string;
  orderitemname: string;
  orderqty: number;
  orderunitdesc: string;
  shelfname?: string;
  shelfzone?: string;
  imageUrl?: string;
}

export interface Prescription {
  prescriptionno: string;
  patientname: string;
  hn: string;
  an: string;
  ordertype: string;
  wardname: string;
  ordercreatedate: string;
  drugs: Medication[];
  jobdatetime: string;
  genorderdatetime: string;
  packagemaster?: any[];
}

@Component({
  selector: 'app-reprint',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './reprint.component.html',
  styleUrl: './reprint.component.scss',
})
export class ReprintComponent implements OnInit {
  private orderService = inject(OrderService);
  private electronService = inject(ElectronService);
  private jsondbService = inject(JsondbService);
  private toast = inject(ToastService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private auth = inject(AuthService);

  private printService = inject(PrintService);

  searchQuery = '';
  prescription: Prescription | null = null;
  isLoading = false;
  error: string | null = null;
  isPreviewMode = false;
  showLoginModal = false;
  loginUsername = '';
  loginPassword = '';
  loginErrorMessage = '';

  pendingPrescription: Prescription | null = null;

  private barcodeBuffer = '';
  private lastKeyTime = 0;
  private readonly barcodeThreshold = 50;

  ngOnInit() {
    this.route.queryParams.subscribe(params => {
      if (params['id']) {
        this.searchQuery = params['id'];
        this.onSearch();
      }
    });
  }

  @HostListener('window:keydown', ['$event'])
  handleKeyDown(event: KeyboardEvent) {
    const currentTime = Date.now();
    const timeDiff = currentTime - this.lastKeyTime;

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

  onBarcodeScanned(code: string) {
    console.log('Reprint barcode recognized:', code);
    // Remove potential prefix like "gd4|" if present
    const cleanCode = code.includes('gd4|') ? code.split('gd4|')[1] : code;
    this.searchQuery = cleanCode;
    this.onSearch();
  }

  onSearch() {
    if (!this.searchQuery.trim()) return;

    this.isLoading = true;
    this.prescription = null;
    this.error = null;
    //console.log("searchQuery", this.searchQuery)
    this.orderService.getPackageById(this.searchQuery).subscribe({
      next: (res) => {
        console.log(res)
        this.isLoading = false;
        if (res.status === 200 && res.data) {
          // Assuming res.data contains the prescription object or similar structure
          // If the service returns an array, we might need to take the first item or adjust
          const prescriptions = res.data?.prescription ?? [];

          if (prescriptions.length === 0) {
            this.error = 'Prescription not found.';
            this.prescription = null;
            return;
          }

          const foundPrescription = prescriptions[0];

          // ถ้ายังไม่ได้ Login
          if (!this.auth.getUser()) {
            this.pendingPrescription = foundPrescription;
            this.showLoginModal = true;
            this.loginUsername = '';
            this.loginPassword = '';
            this.loginErrorMessage = '';

            setTimeout(() => {
              const input = document.getElementById('usernameInput');
              if (input) input.focus();
            }, 300);

            return;
          }

          // Login แล้ว
          this.loadPrescription(foundPrescription);
        } else {
          this.error = 'Prescription not found.';
        }
      },
      error: (err) => {
        this.isLoading = false;
        this.error = 'Failed to load prescription details. Please try again.';
        console.error('Reprint getPackageById error:', err);
      }
    });
  }

  async printMed(med: Medication) {
    if (!this.electronService.isElectron || !this.prescription) return;

    const customPrescriptionForPrint = {
      ...this.prescription,
      packagemaster: this.prescription.packagemaster?.filter((p: any) => p.orderitemcodeori === (med as any).orderitemcodeori),
      drugs: [med]
    };

    try {
      const res = await this.printService.printMedicationLabel(customPrescriptionForPrint, med, '', this.isPreviewMode);
      console.log('Label print result:', res);
      if (!res.success) {
        this.toast.error('Failed to print label: ' + res.error);
        return;
      }
    } catch (e) {
      console.error('Print error:', e);
      this.toast.error('เกิดข้อผิดพลาดขณะพิมพ์สติกเกอร์');
      return;
    }

    const user = this.auth.getUser();
    if (!user) return;

    const pendingPackages = this.findPendingPackages(med);
    if (pendingPackages.length === 0) return;

    forkJoin(pendingPackages.map(pkg =>
      this.orderService.updatePackage(pkg, user.userID, user.fullname)
    )).subscribe({
      next: (results: any[]) => {
        results.forEach((res, i) => {
          const pkg = pendingPackages[i];
          pkg.jobdatetime = res?.data?.[0]?.jobdatetime || dayjs().format('YYYY-MM-DD HH:mm:ss');
          pkg.jobuserid = user.userID;
          pkg.jobusername = user.fullname;
        });
        (med as any).jobdatetime = pendingPackages[0].jobdatetime;
        (med as any).jobusername = user.fullname;
      },
      error: (err) => {
        console.error('Failed to update package job:', err);
        this.toast.error('Failed to update medication status on server.');
      }
    });
  }

  private findPendingPackages(drug: any): any[] {
    const pkgs = this.prescription?.packagemaster ?? [];
    let matched = pkgs.filter(m =>
      m.itemkeyid === drug.itemkeyid && m.orderitemcodeori === drug.orderitemcodeori
    );
    if (matched.length === 0) {
      matched = pkgs.filter(m => m.itemkeyid === drug.itemkeyid);
    }
    return matched.filter(m => m._id && m.jobdatetime == null);
  }

  getDrugImage(code: string) {
    return "http://" + this.orderService.getImageUrl(code);
  }

  shelfname(shelf: string | undefined) {
    return shelf?.split('-')[1] ?? 'Storage';
  }

  get pendingDrugs(): any[] {
    if (!this.prescription) return [];
    return this.prescription.drugs.filter((d: any) => !d.jobdatetime);
  }

  async printAllPending() {
    if (!this.electronService.isElectron || !this.prescription) return;
    const pending = this.pendingDrugs;
    if (pending.length === 0) {
      this.toast.info('No pending medications to print.');
      return;
    }

    try {
      const fs = this.electronService.fs;
      const path = APP_CONFIG.genorderpath;
      const fileName = `reprint_${this.prescription.prescriptionno}_all.json`;
      const filePath = `${path}/${fileName}`;

      const reprintData = {
        ...this.prescription,
        reprint_date: dayjs().format('YYYY-MM-DD HH:mm:ss'),
        drugs: pending
      };

      if (!fs.existsSync(path)) {
        fs.mkdirSync(path, { recursive: true });
      }

      fs.writeFileSync(filePath, JSON.stringify(reprintData, null, 2));
      this.toast.success(`Print command sent for ${pending.length} medications`);

      const user = this.auth.getUser();
      if (!user) return;

      const pendingPackages = [...new Set(pending.flatMap((drug: any) => this.findPendingPackages(drug)))];
      const updateObservables = pendingPackages.map(pkg =>
        this.orderService.updatePackage(pkg, user.userID, user.fullname)
      );

      if (updateObservables.length > 0) {
        this.isLoading = true;
        forkJoin(updateObservables).subscribe({
          next: () => {
            console.log('All packages updated successfully');
            this.onSearch();
          },
          error: (err) => {
            this.isLoading = false;
            console.error('Failed to update some packages:', err);
            this.toast.error('Failed to update medication status on server.');
            this.onSearch();
          }
        });
      }

    } catch (err) {
      console.error('Failed to save reprint all file:', err);
      this.toast.error('Failed to output print file.');
    }
  }

  private loadPrescription(data: Prescription) {
    this.prescription = data;

    this.prescription.drugs.forEach((drug: any) => {
      let masterPkg = this.prescription?.packagemaster?.find(
        (m: any) => m.itemkeyid === drug.itemkeyid && m.orderitemcodeori === drug.orderitemcodeori
      );

      if (!masterPkg) {
        masterPkg = this.prescription?.packagemaster?.find(
          (m: any) => m.itemkeyid === drug.itemkeyid
        );
      }

      if (!masterPkg && drug.seq) {
        masterPkg = this.prescription?.packagemaster?.find(
          (m: any) => Number(m.seq) === Number(drug.seq)
        );
      }

      if (masterPkg) {
        drug.shelfname = masterPkg.shelfname;
        drug.shelfzone = masterPkg.shelfzone;
        drug.jobdatetime = masterPkg.jobdatetime || null;
        drug.jobusername = masterPkg.jobusername || null;
        drug.reprintflag = masterPkg.reprintflag || 'N';
        drug.orderitemcodeori = masterPkg.orderitemcodeori;

        if (drug.orderqty == null) {
          drug.orderqty = masterPkg.orderqty;
        }

        if (!drug.orderunitdesc) {
          drug.orderunitdesc = masterPkg.orderunitdesc;
        }
      }

      drug.imageUrl =
        'http://' + this.orderService.getImageUrl(drug.orderitemcode);
    });
  }

  confirmLogin() {

    if (!this.loginUsername) {
      this.loginErrorMessage = 'กรุณากรอกชื่อผู้ใช้หรือสแกนบัตร';
      return;
    }

    this.isLoading = true;

    const isBarcode = this.loginUsername.includes('gd4|');

    const username = isBarcode
      ? this.loginUsername.split('gd4|')[1]
      : this.loginUsername;

    const loginObs =
      (isBarcode || !this.loginPassword)
        ? this.auth.loginbarcode(username)
        : this.auth.login(username, this.loginPassword);

    loginObs.subscribe({

      next: (res: any) => {

        this.isLoading = false;

        if (res.status === 200 && res.data) {

          this.auth.setUser(res.data);

          this.showLoginModal = false;
          this.loginUsername = '';
          this.loginPassword = '';
          this.loginErrorMessage = '';

          if (this.pendingPrescription) {
            this.pendingPrescription = null;
            this.onSearch();
          }

        } else {

          this.loginErrorMessage =
            'ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง';

        }

      },

      error: () => {

        this.isLoading = false;

        this.loginErrorMessage =
          'เกิดข้อผิดพลาดในการเชื่อมต่อ';

      }

    });

  }

  cancelLogin() {
    this.showLoginModal = false;
    this.pendingPrescription = null;
    this.loginUsername = '';
    this.loginPassword = '';
    this.loginErrorMessage = '';
  }

  goBack() {
    this.auth.logoff();
    this.router.navigate(['/']);
  }

  get sortedDrugs(): any[] {
    if (!this.prescription) return [];
    return [...this.prescription.drugs].sort((a: any, b: any) => {
      const aDone = a.jobdatetime ? 1 : 0;
      const bDone = b.jobdatetime ? 1 : 0;
      return aDone - bDone;
    });
  }

  async previewMed(med: Medication) {
    if (!this.prescription) return;
    this.isLoading = true;
    try {
      const result = await this.printService.printMedicationLabel(this.prescription, med, '', true);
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
