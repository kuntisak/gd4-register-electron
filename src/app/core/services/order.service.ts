import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { SettingsService } from './settings.service';
import {
  Observable,
  catchError,
  forkJoin,
  map,
  of,
  switchMap,
  throwError,
} from 'rxjs';

/** A failed register write; `step` 1 = package rows, 2 = prescription. */
export class RegisterSaveError extends Error {
  constructor(
    message: string,
    public step: 1 | 2,
  ) {
    super(message);
    this.name = 'RegisterSaveError';
  }
}

@Injectable({
  providedIn: 'root',
})
export class OrderService {
  private http = inject(HttpClient);
  private settings = inject(SettingsService);
  private get baseUrl(): string {
    return this.settings.serverBase();
  }

  /** Basket master lookup: by RFID (scanned tag) or by the number printed on the basket. */
  findBasket(code: string): Observable<any> {
    if (/^\d{1,4}$/.test(code)) {
      const no = Number(code);
      return this.http.post(`${this.baseUrl}/process/getnumberbasket`, {
        start: no,
        end: no,
      });
    }
    return this.http.post(`${this.baseUrl}/packagemaster/order/basketrfid`, {
      rfid: code,
    });
  }

  /** Next prescription of today waiting for registration at this computer. */
  getNextRegister(computerName: string): Observable<any> {
    return this.http.post(`${this.baseUrl}/packagemaster/order/firstzone`, {
      computername: computerName,
    });
  }

  /** Devices matching the filter (read only): { status, data: [{ deviceName, sortOrder, orderzone, computerName, ... }] }. */
  getDevices(
    filter: { computerName: string } | { orderzone: number },
  ): Observable<any> {
    return this.http.post(`${this.baseUrl}/device/all`, { ...filter });
  }

  /**
   * Every device in the zone(s) of this computer (read only). One zone holds many
   * devices, also of other computers. Falls back to this computer's own devices when
   * the zone lookup fails, and to [] when the computer has none.
   */
  getZoneDevices(computerName: string): Observable<any[]> {
    const rowsOf = (res: any): any[] =>
      res?.status === 200 && Array.isArray(res.data) ? res.data : [];
    return this.getDevices({ computerName }).pipe(
      map(rowsOf),
      switchMap((own) => {
        const zones = [
          ...new Set(
            own
              .map((r: any) => r?.orderzone)
              .filter((z: unknown) => typeof z === 'number'),
          ),
        ] as number[];
        if (!zones.length) return of(own);
        return forkJoin(
          zones.map((z) => this.getDevices({ orderzone: z })),
        ).pipe(
          // A zone answered with a fault status (not an HTTP error): show this computer's own devices
          // rather than an empty badge.
          map((all) =>
            all.every((r) => r?.status === 200 && Array.isArray(r.data))
              ? all.flatMap(rowsOf)
              : own,
          ),
          catchError(() => of(own)),
        );
      }),
    );
  }

  /** Waiting / total counters for this computer. */
  getRegisterCounts(computerName: string): Observable<any> {
    return this.http.post(`${this.baseUrl}/packagemaster/countzone`, {
      computername: computerName,
    });
  }

  /**
   * Today's prescriptions this computer still has to register (read only): the same
   * conditions firstzone uses, so the count matches what the queue can actually print.
   * { status, data: [prescription, ...] }.
   */
  getWaitingRx(shelfCodes: string[]): Observable<any> {
    return this.http.post(`${this.baseUrl}/packagemaster/order/filter`, {
      firstzone: { $in: shelfCodes },
      voiddatetime: null,
      medtransferdatetime: null,
      checkoutdatetime: null,
      jobdatetime: null,
      itemidentify: { $ne: null },
      regisdatetime: { $in: [null, ''] },
    });
  }

  /** Guide-sheet barcode (= prescription _id) -> prescription with this zone's package rows. */
  scanGuideSheet(itemidentify: string, computerName: string): Observable<any> {
    return this.http.post(`${this.baseUrl}/packagemaster/order/itemidentify`, {
      computername: computerName,
      itemidentify,
    });
  }

  /** Full rx_opd prescription (with both `drugs` and `packagemaster`) by _id, across all zones. */
  getPrescriptionById(id: string): Observable<any> {
    return this.http.post(`${this.baseUrl}/order/device/package/pres/v2`, {
      _id: id,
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
    user: { userID: string; userName: string; fullname?: string },
    /** Rows of the zone this guide sheet was printed for: they also get zoneindt (the time the prescription arrived at the zone). */
    zoneInIds: readonly string[] = [],
  ): Observable<any> {
    // The backend upserts: a missing/empty id would create a junk document.
    const pkgs = rx?.packagemaster;
    if (
      !rx?._id ||
      !Array.isArray(pkgs) ||
      pkgs.length === 0 ||
      pkgs.some((p) => !p?._id) ||
      !basket?.rfid ||
      !user?.userID
    ) {
      return throwError(
        () =>
          new RegisterSaveError(
            `cannot save register: missing prescription id, package rows, basket or user id (prescription ${rx?._id})`,
            1,
          ),
      );
    }
    const zoneIn = new Set(zoneInIds.map(String));
    const rows = pkgs.map((p) => ({
      _id: p._id,
      basketid: basket.rfid,
      basketno: String(basket.no),
      regisdatetime: 'datetime',
      regisuserid: user.userID,
      regisusername: user.fullname || user.userName,
      ...(zoneIn.has(String(p._id)) ? { zoneindt: 'datetime' } : {}),
    }));
    const fail = (step: 1 | 2) => (e: any) =>
      throwError(() =>
        e instanceof RegisterSaveError
          ? e
          : new RegisterSaveError(
              `register write ${step} failed for prescription ${rx._id}: ${e?.message ?? e}`,
              step,
            ),
      );
    const check = (step: 1 | 2) =>
      map((res: any) => {
        if (res?.status !== 200) {
          throw new RegisterSaveError(
            `register write ${step} rejected (status ${res?.status}) for prescription ${rx._id}`,
            step,
          );
        }
        return res;
      });
    return this.http
      .post(`${this.baseUrl}/packagemaster/updatepackagemaster/update`, rows)
      .pipe(
        check(1),
        catchError(fail(1)),
        switchMap(() =>
          this.http
            .post(`${this.baseUrl}/order/updaterxopd`, {
              _id: rx._id,
              regisdatetime: 'datetime',
            })
            .pipe(check(2), catchError(fail(2))),
        ),
      );
  }

  /**
   * printdatetime = when the guide sheet was printed: recorded on the prescription and on the rows that are on the
   * printed sheet (the server stamps the time).
   */
  markGuidePrinted(rxId: string, rows: readonly any[] = []): Observable<any> {
    // The backend upserts: a bad id would create a junk document.
    if (!/^[0-9a-f]{24}$/i.test(String(rxId ?? ''))) {
      return throwError(() => new Error(`cannot mark guide printed: bad prescription id (${rxId})`));
    }
    const onSheet = rows.filter(r => r?._id).map(r => ({ _id: String(r._id), printdatetime: 'datetime' }));
    const prescription = this.http.post(`${this.baseUrl}/order/updaterxopd`, { _id: rxId, printdatetime: 'datetime' });
    if (onSheet.length === 0) return prescription;
    return prescription.pipe(
      switchMap(() => this.http.post(`${this.baseUrl}/packagemaster/updatepackagemaster/update`, onSheet)),
    );
  }

  /**
   * Puts a row's printdatetime (the guide print time) back: the job update made when stickers print overwrites it
   * on the server with the sticker time.
   */
  restorePrintTime(row: { _id: string; printdatetime?: unknown }): Observable<any> {
    if (!row?._id || !row.printdatetime) return throwError(() => new Error('cannot restore print time'));
    return this.http.post(`${this.baseUrl}/packagemaster/updatepackagemaster/update`, [
      { _id: String(row._id), printdatetime: row.printdatetime },
    ]);
  }

  /**
   * Moves an already-paired, still-open prescription to another basket: rewrites
   * basketid/basketno on every row and nothing else (regisdatetime/regis user stay).
   * Refuses a closed job (medtransferdatetime) before any HTTP.
   */
  changeBasket(
    rx: {
      _id: string;
      medtransferdatetime?: any;
      packagemaster: { _id: string; medtransferdatetime?: any }[];
    },
    basket: { rfid: string; no: number },
  ): Observable<any> {
    const pkgs = rx?.packagemaster;
    if (
      !rx?._id ||
      !Array.isArray(pkgs) ||
      pkgs.length === 0 ||
      pkgs.some((p) => !p?._id) ||
      !basket?.rfid
    ) {
      return throwError(
        () =>
          new Error(
            `cannot change basket: missing prescription id, package rows or basket (prescription ${rx?._id})`,
          ),
      );
    }
    const rows = pkgs.map((p) => ({
      _id: p._id,
      basketid: basket.rfid,
      basketno: String(basket.no),
    }));
    return this.http
      .post(`${this.baseUrl}/packagemaster/updatepackagemaster/update`, rows)
      .pipe(
        map((res: any) => {
          if (res?.status !== 200)
            throw new Error(
              `change basket rejected (status ${res?.status}) for prescription ${rx._id}`,
            );
          return res;
        }),
      );
  }

  /** Takes the basket off these rows: basketid/basketno become null and nothing else changes (the job is not closed). */
  releaseBasket(rows: readonly { _id: string }[]): Observable<any> {
    // The backend upserts: a missing id would create a junk document.
    if (!rows.length || rows.some((r) => !r?._id)) {
      return throwError(() => new Error('cannot release basket: missing package row id'));
    }
    return this.http
      .post(
        `${this.baseUrl}/packagemaster/updatepackagemaster/update`,
        rows.map((r) => ({ _id: String(r._id), basketid: null, basketno: null })),
      )
      .pipe(
        map((res: any) => {
          if (res?.status !== 200) throw new Error(`release basket rejected (status ${res?.status})`);
          return res;
        }),
      );
  }

  /** ปิดงาน: sets medtransfer* on the prescription's rows. Call for nothing else. */
  closeJob(
    rxId: string,
    user: { userID: string; userName: string; fullname?: string },
  ): Observable<any> {
    if (!rxId || !user?.userID) {
      return throwError(
        () => new Error('cannot close job: missing prescription id or user id'),
      );
    }
    return this.http.post(`${this.baseUrl}/order/orderendjob`, {
      _id_prescription: rxId,
      medtransferuserid: user.userID,
      medtransferusername: user.fullname || user.userName,
    });
  }

  /**
   * Marks one package row as prepared (jobdatetime, jobuser*, printdatetime) - the same call the LED program
   * makes when a drug is picked. Used for SE-MED rows, which nobody picks at a cabinet.
   */
  markJobDone(row: { _id: string; seq?: number; seqrun?: number }, user: { userID: string; userName: string; fullname?: string }): Observable<any> {
    if (!row?._id || !user?.userID) {
      return throwError(() => new Error('cannot mark job: missing row id or user id'));
    }
    return this.http.post(`${this.baseUrl}/order/device/package/job/update`, {
      _id: row._id,
      seq: Number(row.seq ?? row.seqrun ?? 0),
      jobuserid: user.userID,
      // Always the person's full name, never the user id.
      jobusername: user.fullname || user.userName || '',
      // Recorded when the stickers are printed. The server stamps the time itself.
      jobdatetime: 'datetime',
    });
  }

  /** Prescriptions of a visit number over the last days (VNs repeat from day to day; the caller keeps the latest day). */
  findByVn(vn: string, days = 14): Observable<any> {
    const from = new Date();
    from.setDate(from.getDate() - days);
    return this.http.post(`${this.baseUrl}/packagemaster/order/filter`, { vn, startdate: from.toISOString() });
  }

  /** A prescription by its number, whatever day it was made. */
  findByPrescriptionNo(prescriptionno: string): Observable<any> {
    return this.http.post(`${this.baseUrl}/packagemaster/order/filter`, { prescriptionno, startdate: '2000-01-01T00:00:00' });
  }

  /** Today's rows matching the filter keys, e.g. { prescriptionno } or { basketid }. */
  reprintRows(filter: Record<string, string>): Observable<any> {
    return this.http.post(`${this.baseUrl}/packagemaster/order/orderbasket`, {
      ...filter,
    });
  }
}
