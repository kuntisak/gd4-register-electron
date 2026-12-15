import { Component, inject, HostListener, ViewChild, ElementRef } from '@angular/core';
import { Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { OrderService, ToastService } from '../../core/services';

const SEMED_ZONE = 'SE-MED';

interface Basket {
  rfid: string;
  no: number;
}

/**
 * SE-MED has no drug locations to refill, so this page takes the refill slot:
 * scan a prescription, then scan (or type the number of) a new basket, and the
 * SE-MED rows of that prescription are re-pointed to that basket on the server.
 */
@Component({
  selector: 'app-map-basket',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './map-basket.component.html',
  styleUrl: './map-basket.component.scss',
})
export class MapBasketComponent {
  private orderService = inject(OrderService);
  private toast = inject(ToastService);
  private router = inject(Router);

  prescriptionQuery = '';
  basketQuery = '';
  prescription: any = null;
  basket: Basket | null = null;
  isLoading = false;
  isSaving = false;
  rxError: string | null = null;
  basketError: string | null = null;

  @ViewChild('basketInput') basketInput?: ElementRef<HTMLInputElement>;

  private barcodeBuffer = '';
  private lastKeyTime = 0;
  private readonly barcodeThreshold = 50;

  /** SE-MED rows of the loaded prescription — the only rows this page re-maps. */
  get semedPackages(): any[] {
    return (this.prescription?.packagemaster ?? []).filter((p: any) => p.shelfzone === SEMED_ZONE);
  }

  /** Basket the SE-MED rows are on now (taken from the first row). */
  get currentBasket(): { basketid: string | null; basketno: number | null } | null {
    const first = this.semedPackages[0];
    return first ? { basketid: first.basketid ?? null, basketno: first.basketno ?? null } : null;
  }

  /** 1 = waiting for prescription, 2 = waiting for basket, 3 = ready to confirm. */
  get step(): 1 | 2 | 3 {
    if (!this.prescription) return 1;
    return this.basket ? 3 : 2;
  }

  get canConfirm(): boolean {
    return !!this.basket && this.semedPackages.length > 0 && !this.isSaving;
  }

  @HostListener('window:keydown', ['$event'])
  handleKeyDown(event: KeyboardEvent) {
    // Typing into one of the page's inputs is handled by the input's own (keyup.enter)
    if (event.target instanceof HTMLInputElement) return;

    const currentTime = Date.now();
    if (currentTime - this.lastKeyTime > this.barcodeThreshold) {
      this.barcodeBuffer = '';
    }

    if (event.key === 'Enter') {
      if (this.barcodeBuffer.length > 0) {
        this.onBarcodeScanned(this.barcodeBuffer);
        event.preventDefault();
        this.barcodeBuffer = '';
      }
    } else if (event.key.length === 1) {
      this.barcodeBuffer += event.key;
    }

    this.lastKeyTime = currentTime;
  }

  /** First scan picks the prescription, every scan after that picks the basket. */
  onBarcodeScanned(code: string) {
    const cleanCode = code.includes('gd4|') ? code.split('gd4|')[1] : code;
    if (!this.prescription) {
      this.prescriptionQuery = cleanCode;
      this.searchPrescription();
    } else {
      this.basketQuery = cleanCode;
      this.searchBasket();
    }
  }

  async searchPrescription() {
    const query = this.prescriptionQuery.trim();
    if (!query) return;

    this.isLoading = true;
    this.rxError = null;
    this.basketError = null;
    this.prescription = null;
    this.basket = null;
    this.basketQuery = '';

    try {
      const res: any = await firstValueFrom(this.orderService.getPackageById(query));
      const found = res?.status === 200 ? res.data?.prescription?.[0] : null;
      if (!found) {
        this.rxError = 'ไม่พบใบสั่งยา';
        return;
      }
      if (!(found.packagemaster ?? []).some((p: any) => p.shelfzone === SEMED_ZONE)) {
        this.rxError = `ใบสั่งยา ${found.prescriptionno} ไม่มีรายการยา SE-MED`;
        return;
      }
      (found.packagemaster ?? []).forEach((p: any) => {
        p.imageUrl = 'http://' + this.orderService.getImageUrl(p.orderitemcode);
      });
      this.prescription = found;
      setTimeout(() => this.basketInput?.nativeElement.focus());
    } catch (err) {
      console.error('MapBasket getPackageById error:', err);
      this.rxError = 'โหลดข้อมูลใบสั่งยาไม่สำเร็จ กรุณาลองใหม่';
    } finally {
      this.isLoading = false;
    }
  }

  async searchBasket() {
    const query = this.basketQuery.trim();
    if (!query || !this.prescription) return;

    this.isLoading = true;
    this.basketError = null;
    this.basket = null;

    try {
      const res: any = await firstValueFrom(this.orderService.findBasket(query));
      const found = res?.status === 200 ? res.data?.[0] : null;
      if (!found?.rfid) {
        this.basketError = `ไม่พบตะกร้า ${query}`;
        return;
      }
      this.basket = { rfid: found.rfid, no: found.no };
    } catch (err) {
      console.error('MapBasket findBasket error:', err);
      this.basketError = 'ค้นหาตะกร้าไม่สำเร็จ กรุณาลองใหม่';
    } finally {
      this.isLoading = false;
    }
  }

  async confirmMap() {
    if (!this.canConfirm || !this.basket) return;

    const basket = this.basket;
    const packages = this.semedPackages;
    this.isSaving = true;

    try {
      const res: any = await firstValueFrom(
        this.orderService.mapBasket(packages.map(p => p._id), basket)
      );
      if (res?.status !== 200) {
        throw new Error(typeof res?.data === 'string' ? res.data : 'update failed');
      }
      packages.forEach(p => {
        p.basketid = basket.rfid;
        p.basketno = basket.no;
      });
      this.toast.success(`Map ใบสั่งยา ${this.prescription.prescriptionno} เข้าตะกร้า ${basket.no} แล้ว`);
      this.reset();
    } catch (err: any) {
      console.error('MapBasket update error:', err);
      this.toast.error(`บันทึกตะกร้าไม่สำเร็จ: ${err?.message || 'unknown error'}`);
    } finally {
      this.isSaving = false;
    }
  }

  reset() {
    this.prescription = null;
    this.basket = null;
    this.prescriptionQuery = '';
    this.basketQuery = '';
    this.rxError = null;
    this.basketError = null;
  }

  goBack() {
    this.router.navigate(['/']);
  }
}
