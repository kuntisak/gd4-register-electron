import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { SettingsService } from './settings.service';
import { Observable, Subject } from 'rxjs';

@Injectable({
  providedIn: 'root'
})
export class OrderService {
  private http = inject(HttpClient);
  private settings = inject(SettingsService);
  private get baseUrl(): string {
    return this.settings.serverBase();
  }

  homeClicked$ = new Subject<void>();

  triggerHomeClick() {
    this.homeClicked$.next();
  }

  getDevicePackages(startDate: string, endDate: string, computerName: string): Observable<any> {
    const url = `${this.baseUrl}/order/device/package/all/v2`;
    const body = {
      startdate: startDate,
      enddate: endDate,
      computerName: computerName
    };
    console.log(url, body)
    return this.http.post(url, body);
  }

  getPackageById(_id: any): Observable<any> {
    const url = `${this.baseUrl}/order/device/package/pres/v2`;
    const body = {
      _id: _id
    };
    return this.http.post(url, body);
  }

  // New Search Method for Reprinting
  searchPrescription(query: string): Observable<any> {
    const url = `${this.baseUrl}/order/prescription/search`;
    const body = {
      prescriptionNo: query,
      barcode: query
    };
    return this.http.post(url, body);
  }
  /**
   * @param size the server's image variant: 7 for drug lists on screen, 8 for
   *   the picture sent to the LED screens.
   */
  getImageUrl(orderitemcode: string, size = 7): string {
    return orderitemcode
      ? `${this.baseUrl}/master/drugs/image/${orderitemcode}/${size}`
      : 'assets/no-image.png';
  }

  /** Turns a drug image URL from getImageUrl() into its LED-screen variant (/8). */
  toLedImageUrl(imageUrl: string): string {
    return imageUrl.replace(/(\/master\/drugs\/image\/[^/]+)\/7$/, '$1/8');
  }

  getDevice(computerName: any) {
    const url = `${this.baseUrl}/order/device/all`;
    const body = {
      computerName: computerName
    };
    const res: any = this.http.post(url, body).toPromise()
    if (res.status == 200) {
      this.setDeviceName(res.data)
      return res.data
    }
  }
  setDeviceName(name: any) {
    sessionStorage.setItem('device', name)
  }
  getDeviceName() {
    return sessionStorage.getItem('device')
  }

  /** Basket master lookup: by RFID (scanned tag) or by the number printed on the basket. */
  findBasket(code: string): Observable<any> {
    if (/^\d{1,4}$/.test(code)) {
      const no = Number(code);
      return this.http.post(`${this.baseUrl}/process/getnumberbasket`, { start: no, end: no });
    }
    return this.http.post(`${this.baseUrl}/packagemaster/order/basketrfid`, { rfid: code });
  }

  /** Writes basketid/basketno onto the given packagemaster rows. */
  mapBasket(packageIds: string[], basket: { rfid: string; no: number }): Observable<any> {
    const url = `${this.baseUrl}/packagemaster/updatepackagemaster/update`;
    const body = packageIds.map(_id => ({
      _id,
      basketid: basket.rfid,
      basketno: basket.no
    }));
    return this.http.post(url, body);
  }

  updatePackage(_id: any, jobuserid: any, jobusername: any): Observable<any> {
    const url = `${this.baseUrl}/order/device/package/job/update`;
    const detectedSeq = _id?.seq !== undefined ? _id.seq : (_id?.seqrun !== undefined ? _id.seqrun : 0);
    const body = {
      _id: _id,
      seq: Number(detectedSeq),
      jobuserid: jobuserid,
      jobusername: jobusername
    };
    return this.http.post(url, body);
  }

  /** Next prescription of today waiting for registration at this computer. */
  getNextRegister(computerName: string): Observable<any> {
    return this.http.post(`${this.baseUrl}/packagemaster/order/firstzone`, { computername: computerName });
  }

  /** Waiting / total counters for this computer. */
  getRegisterCounts(computerName: string): Observable<any> {
    return this.http.post(`${this.baseUrl}/packagemaster/countzone`, { computername: computerName });
  }

}
