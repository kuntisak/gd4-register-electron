import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { SettingsService } from './settings.service';
import { Observable, Subject, catchError, map, switchMap, throwError } from 'rxjs';

/** A failed register write; `step` 1 = package rows, 2 = prescription. */
export class RegisterSaveError extends Error {
  constructor(message: string, public step: 1 | 2) {
    super(message);
    this.name = 'RegisterSaveError';
  }
}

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

  /** Guide-sheet barcode (= prescription _id) -> prescription with this zone's package rows. */
  scanGuideSheet(itemidentify: string, computerName: string): Observable<any> {
    return this.http.post(`${this.baseUrl}/packagemaster/order/itemidentify`, {
      computername: computerName,
      itemidentify
    });
  }

  /**
   * Pairs a prescription with a basket: rows first, then the prescription.
   * The second write is sent only if the first answered status 200. Any failure
   * errors with RegisterSaveError (step 1 or 2). Both writes set the same values
   * again on retry, so calling it again after a failure is safe.
   */
  saveRegister(
    rx: { _id: string; packagemaster: { _id: string }[] },
    basket: { rfid: string; no: number },
    user: { userID: string; userName: string }
  ): Observable<any> {
    // The backend upserts: a missing/empty id would create a junk document.
    const pkgs = rx?.packagemaster;
    if (!rx?._id || !Array.isArray(pkgs) || pkgs.length === 0 || pkgs.some(p => !p?._id) || !basket?.rfid) {
      return throwError(() => new RegisterSaveError(`cannot save register: missing prescription id, package rows or basket (prescription ${rx?._id})`, 1));
    }
    const rows = pkgs.map(p => ({
      _id: p._id,
      basketid: basket.rfid,
      basketno: String(basket.no),
      regisdatetime: 'datetime',
      regisuserid: user.userID,
      regisusername: user.userName
    }));
    const fail = (step: 1 | 2) => (e: any) =>
      throwError(() => e instanceof RegisterSaveError
        ? e
        : new RegisterSaveError(`register write ${step} failed for prescription ${rx._id}: ${e?.message ?? e}`, step));
    const check = (step: 1 | 2) => map((res: any) => {
      if (res?.status !== 200) {
        throw new RegisterSaveError(`register write ${step} rejected (status ${res?.status}) for prescription ${rx._id}`, step);
      }
      return res;
    });
    return this.http.post(`${this.baseUrl}/packagemaster/updatepackagemaster/update`, rows).pipe(
      check(1),
      catchError(fail(1)),
      switchMap(() =>
        this.http.post(`${this.baseUrl}/order/updaterxopd`, { _id: rx._id, regisdatetime: 'datetime' }).pipe(
          check(2),
          catchError(fail(2))
        )
      )
    );
  }

  /**
   * Moves an already-paired, still-open prescription to another basket: rewrites
   * basketid/basketno on every row and nothing else (regisdatetime/regis user stay).
   * Refuses a closed job (medtransferdatetime) before any HTTP.
   */
  changeBasket(
    rx: { _id: string; medtransferdatetime?: any; packagemaster: { _id: string; medtransferdatetime?: any }[] },
    basket: { rfid: string; no: number }
  ): Observable<any> {
    const pkgs = rx?.packagemaster;
    if (!rx?._id || !Array.isArray(pkgs) || pkgs.length === 0 || pkgs.some(p => !p?._id) || !basket?.rfid) {
      return throwError(() => new Error(`cannot change basket: missing prescription id, package rows or basket (prescription ${rx?._id})`));
    }
    if (rx.medtransferdatetime || pkgs.some(p => p.medtransferdatetime)) {
      return throwError(() => new Error(`cannot change basket: prescription ${rx._id} is already closed`));
    }
    const rows = pkgs.map(p => ({ _id: p._id, basketid: basket.rfid, basketno: String(basket.no) }));
    return this.http.post(`${this.baseUrl}/packagemaster/updatepackagemaster/update`, rows).pipe(
      map((res: any) => {
        if (res?.status !== 200) throw new Error(`change basket rejected (status ${res?.status}) for prescription ${rx._id}`);
        return res;
      })
    );
  }

  /** ปิดงาน: sets medtransfer* on the prescription's rows. Call for nothing else. */
  closeJob(rxId: string, user: { userID: string; userName: string }): Observable<any> {
    if (!rxId || !user?.userID) {
      return throwError(() => new Error('cannot close job: missing prescription id or user id'));
    }
    return this.http.post(`${this.baseUrl}/order/orderendjob`, {
      _id_prescription: rxId,
      medtransferuserid: user.userID,
      medtransferusername: user.userName
    });
  }

  /** Today's rows matching the filter keys, e.g. { prescriptionno } or { basketid }. */
  reprintRows(filter: Record<string, string>): Observable<any> {
    return this.http.post(`${this.baseUrl}/packagemaster/order/orderbasket`, { ...filter });
  }

}
