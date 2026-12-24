import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { OrderService } from './order.service';
import { SettingsService } from './settings.service';

const BASE = 'http://srv.test:1';
const USER = { userID: 'u1', userName: 'Tester' };
const RX = { _id: 'rx1', packagemaster: [{ _id: 'p1' }, { _id: 'p2' }] };
const BASKET = { rfid: 'RF123', no: 7 };

describe('OrderService register calls', () => {
  let svc: OrderService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: SettingsService, useValue: { serverBase: () => BASE } },
      ],
    });
    svc = TestBed.inject(OrderService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('scanGuideSheet posts computername + itemidentify', () => {
    let out: any;
    svc.scanGuideSheet('abc', 'PC1').subscribe((r) => (out = r));
    const req = http.expectOne(`${BASE}/packagemaster/order/itemidentify`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      computername: 'PC1',
      itemidentify: 'abc',
    });
    req.flush({ status: 200, data: [] });
    expect(out.status).toBe(200);
  });

  it('saveRegister writes rows, then the prescription only after status 200', () => {
    let out: any;
    svc.saveRegister(RX, BASKET, USER).subscribe((r) => (out = r));
    const r1 = http.expectOne(
      `${BASE}/packagemaster/updatepackagemaster/update`,
    );
    expect(r1.request.body).toEqual([
      {
        _id: 'p1',
        basketid: 'RF123',
        basketno: '7',
        regisdatetime: 'datetime',
        regisuserid: 'u1',
        regisusername: 'Tester',
      },
      {
        _id: 'p2',
        basketid: 'RF123',
        basketno: '7',
        regisdatetime: 'datetime',
        regisuserid: 'u1',
        regisusername: 'Tester',
      },
    ]);
    http.expectNone(`${BASE}/order/updaterxopd`);
    r1.flush({ status: 200, data: [] });
    const r2 = http.expectOne(`${BASE}/order/updaterxopd`);
    expect(r2.request.body).toEqual({ _id: 'rx1', regisdatetime: 'datetime' });
    r2.flush({ status: 200, data: {} });
    expect(out.status).toBe(200);
  });

  it('saveRegister adds zoneindt only to the rows given as the zone rows', () => {
    svc.saveRegister(RX, BASKET, USER, ['p2']).subscribe();
    const r1 = http.expectOne(`${BASE}/packagemaster/updatepackagemaster/update`);
    expect(r1.request.body.map((r: any) => [r._id, r.zoneindt])).toEqual([['p1', undefined], ['p2', 'datetime']]);
    r1.flush({ status: 400 });
  });

  it('markJobDone sends the full name (never the id) and the job time', () => {
    svc.markJobDone({ _id: 'p1', seq: 2 }, { userID: 'u1', userName: 'nick', fullname: 'Tester' }).subscribe();
    const r = http.expectOne(`${BASE}/order/device/package/job/update`);
    expect(r.request.body).toEqual({ _id: 'p1', seq: 2, jobuserid: 'u1', jobusername: 'Tester', jobdatetime: 'datetime' });
    r.flush({ status: 200, data: [] });
    svc.markJobDone({ _id: 'p1' }, { userID: 'u1', userName: '' }).subscribe();
    const r2 = http.expectOne(`${BASE}/order/device/package/job/update`);
    expect(r2.request.body.jobusername).toBe('');
    r2.flush({ status: 200, data: [] });
  });

  it('markGuidePrinted sets printdatetime on the prescription; a bad id sends nothing', () => {
    const id = '6b288731eecbc7153f801591';
    svc.markGuidePrinted(id).subscribe();
    const r = http.expectOne(`${BASE}/order/updaterxopd`);
    expect(r.request.body).toEqual({ _id: id, printdatetime: 'datetime' });
    r.flush({ status: 200 });
    let err: any;
    svc.markGuidePrinted('P1').subscribe({ error: e => (err = e) });
    expect(err).toBeTruthy();
    http.expectNone(`${BASE}/order/updaterxopd`);
  });

  it('markGuidePrinted also sets printdatetime on the rows of the printed sheet', () => {
    const id = '6b288731eecbc7153f801591';
    svc.markGuidePrinted(id, [{ _id: 'p1' }, { _id: 'p2' }, {}]).subscribe();
    http.expectOne(`${BASE}/order/updaterxopd`).flush({ status: 200 });
    const r = http.expectOne(`${BASE}/packagemaster/updatepackagemaster/update`);
    expect(r.request.body).toEqual([{ _id: 'p1', printdatetime: 'datetime' }, { _id: 'p2', printdatetime: 'datetime' }]);
    r.flush({ status: 200 });
  });

  it('saveRegister and closeJob record the full name', () => {
    const who = { userID: 'u1', userName: 'nick', fullname: 'Full Name' };
    svc.saveRegister(RX, BASKET, who).subscribe();
    const r1 = http.expectOne(`${BASE}/packagemaster/updatepackagemaster/update`);
    expect(r1.request.body.map((r: any) => r.regisusername)).toEqual(['Full Name', 'Full Name']);
    r1.flush({ status: 400 });
    svc.closeJob('rx1', who).subscribe();
    const r2 = http.expectOne(`${BASE}/order/orderendjob`);
    expect(r2.request.body.medtransferusername).toBe('Full Name');
    r2.flush({ status: 200 });
  });

  it('saveRegister sends nothing else and errors when the first write answers 400', () => {
    let err: any;
    svc.saveRegister(RX, BASKET, USER).subscribe({ error: (e) => (err = e) });
    http
      .expectOne(`${BASE}/packagemaster/updatepackagemaster/update`)
      .flush({ status: 400, data: 'x' });
    http.expectNone(`${BASE}/order/updaterxopd`);
    expect(err).toBeTruthy();
    expect(err.step).toBe(1);
  });

  it('saveRegister errors when the first write fails at HTTP level, no second request', () => {
    let err: any;
    svc.saveRegister(RX, BASKET, USER).subscribe({ error: (e) => (err = e) });
    http
      .expectOne(`${BASE}/packagemaster/updatepackagemaster/update`)
      .flush('boom', { status: 500, statusText: 'Server Error' });
    http.expectNone(`${BASE}/order/updaterxopd`);
    expect(err.step).toBe(1);
  });

  it('saveRegister rejects visibly when step 2 fails, and a retry writes the same values', () => {
    let err: any;
    svc.saveRegister(RX, BASKET, USER).subscribe({ error: (e) => (err = e) });
    const a1 = http.expectOne(
      `${BASE}/packagemaster/updatepackagemaster/update`,
    );
    const body1 = JSON.parse(JSON.stringify(a1.request.body));
    a1.flush({ status: 200, data: [] });
    http
      .expectOne(`${BASE}/order/updaterxopd`)
      .flush({ status: 400, data: 'x' });
    expect(err.step).toBe(2);
    expect(err.message).toContain('rx1');

    // retry with the same inputs
    let out: any;
    svc.saveRegister(RX, BASKET, USER).subscribe((r) => (out = r));
    const b1 = http.expectOne(
      `${BASE}/packagemaster/updatepackagemaster/update`,
    );
    expect(b1.request.body).toEqual(body1);
    b1.flush({ status: 200, data: [] });
    const b2 = http.expectOne(`${BASE}/order/updaterxopd`);
    expect(b2.request.body).toEqual({ _id: 'rx1', regisdatetime: 'datetime' });
    b2.flush({ status: 200, data: {} });
    expect(out.status).toBe(200);
    expect(err).toBeTruthy();
  });

  it('saveRegister step 2 HTTP failure is reported as step 2', () => {
    let err: any;
    svc.saveRegister(RX, BASKET, USER).subscribe({ error: (e) => (err = e) });
    http
      .expectOne(`${BASE}/packagemaster/updatepackagemaster/update`)
      .flush({ status: 200, data: [] });
    http
      .expectOne(`${BASE}/order/updaterxopd`)
      .flush('boom', { status: 500, statusText: 'Server Error' });
    expect(err.step).toBe(2);
  });

  it('closeJob posts only the three keys', () => {
    svc.closeJob('rx1', USER).subscribe();
    const req = http.expectOne(`${BASE}/order/orderendjob`);
    expect(req.request.body).toEqual({
      _id_prescription: 'rx1',
      medtransferuserid: 'u1',
      medtransferusername: 'Tester',
    });
    expect(Object.keys(req.request.body).sort()).toEqual([
      '_id_prescription',
      'medtransferuserid',
      'medtransferusername',
    ]);
    req.flush({ status: 200 });
  });

  it('reprintRows posts the filter as the body', () => {
    svc.reprintRows({ prescriptionno: 'P1' }).subscribe();
    const req = http.expectOne(`${BASE}/packagemaster/order/orderbasket`);
    expect(req.request.body).toEqual({ prescriptionno: 'P1' });
    req.flush({ status: 200, data: [] });
  });

  it('getDevices posts only the filter to /device/all', () => {
    svc.getDevices({ computerName: 'GD4-OREG-06' }).subscribe();
    const req = http.expectOne(`${BASE}/device/all`);
    expect(req.request.body).toEqual({ computerName: 'GD4-OREG-06' });
    req.flush({ status: 200, data: [] });
  });

  describe('getZoneDevices', () => {
    const mine = { deviceName: 'LED-X3', orderzone: 10, computerName: 'PC1' };
    const zone = [
      mine,
      { deviceName: 'R1', orderzone: 10, computerName: 'PC2' },
    ];

    it('looks up the computer, then every device of its zone (read only)', () => {
      let out: any;
      svc.getZoneDevices('PC1').subscribe((r) => (out = r));
      http
        .expectOne(
          (r) =>
            r.url === `${BASE}/device/all` && r.body.computerName === 'PC1',
        )
        .flush({ status: 200, data: [mine] });
      const z = http.expectOne(
        (r) => r.url === `${BASE}/device/all` && r.body.orderzone === 10,
      );
      expect(z.request.body).toEqual({ orderzone: 10 });
      z.flush({ status: 200, data: zone });
      expect(out).toEqual(zone);
    });

    it('no devices for the computer -> [] and no zone request', () => {
      let out: any;
      svc.getZoneDevices('PC9').subscribe((r) => (out = r));
      http.expectOne(`${BASE}/device/all`).flush({ status: 200, data: [] });
      http.verify();
      expect(out).toEqual([]);
    });

    it('zone lookup failing falls back to the computer own devices', () => {
      let out: any;
      svc.getZoneDevices('PC1').subscribe((r) => (out = r));
      http
        .expectOne((r) => r.body.computerName === 'PC1')
        .flush({ status: 200, data: [mine] });
      http
        .expectOne((r) => r.body.orderzone === 10)
        .error(new ProgressEvent('error'));
      expect(out).toEqual([mine]);
    });

    it('zone lookup answering a fault status (not an HTTP error) also falls back to the own devices', () => {
      let out: any;
      svc.getZoneDevices('PC1').subscribe((r) => (out = r));
      http
        .expectOne((r) => r.body.computerName === 'PC1')
        .flush({ status: 200, data: [mine] });
      http
        .expectOne((r) => r.body.orderzone === 10)
        .flush({ status: 400, data: {} });
      expect(out).toEqual([mine]);
    });
  });

  describe('releaseBasket', () => {
    const URL = `${BASE}/packagemaster/updatepackagemaster/update`;

    it('clears only basketid/basketno', () => {
      svc.releaseBasket([{ _id: 'p1', regisdatetime: 'x' } as any]).subscribe();
      const req = http.expectOne(URL);
      expect(req.request.body).toEqual([{ _id: 'p1', basketid: null, basketno: null }]);
      req.flush({ status: 200 });
    });

    it('errors on status 400, and without any HTTP when a row has no id', () => {
      let e1: any, e2: any;
      svc.releaseBasket([{ _id: 'p1' }]).subscribe({ error: (e) => (e1 = e) });
      http.expectOne(URL).flush({ status: 400 });
      svc.releaseBasket([{ _id: '' }]).subscribe({ error: (e) => (e2 = e) });
      http.expectNone(URL);
      expect(e1).toBeTruthy();
      expect(e2).toBeTruthy();
    });
  });

  describe('changeBasket', () => {
    const URL = `${BASE}/packagemaster/updatepackagemaster/update`;

    it('posts only _id/basketid/basketno for every row, one request, no register fields', () => {
      let out: any;
      svc
        .changeBasket({ ...RX, regisdatetime: 'x' } as any, BASKET)
        .subscribe((r) => (out = r));
      const req = http.expectOne(URL);
      expect(req.request.body).toEqual([
        { _id: 'p1', basketid: 'RF123', basketno: '7' },
        { _id: 'p2', basketid: 'RF123', basketno: '7' },
      ]);
      http.expectNone(`${BASE}/order/updaterxopd`);
      req.flush({ status: 200, data: [] });
      expect(out.status).toBe(200);
    });

    it('errors on status 400 and on HTTP failure', () => {
      let e1: any, e2: any;
      svc.changeBasket(RX, BASKET).subscribe({ error: (e) => (e1 = e) });
      http.expectOne(URL).flush({ status: 400, data: 'x' });
      expect(e1).toBeTruthy();
      svc.changeBasket(RX, BASKET).subscribe({ error: (e) => (e2 = e) });
      http
        .expectOne(URL)
        .flush('boom', { status: 500, statusText: 'Server Error' });
      expect(e2).toBeTruthy();
    });

    const bad: [string, any, any][] = [
      ['empty packagemaster', { _id: 'rx1', packagemaster: [] }, BASKET],
      ['missing packagemaster', { _id: 'rx1' }, BASKET],
      ['missing rx._id', { _id: '', packagemaster: [{ _id: 'p1' }] }, BASKET],
      [
        'row with falsy _id',
        { _id: 'rx1', packagemaster: [{ _id: 'p1' }, { _id: '' }] },
        BASKET,
      ],
      ['empty basket.rfid', RX, { rfid: '', no: 7 }],
    ];
    it('a closed job can change basket too', () => {
      svc
        .changeBasket({ ...RX, medtransferdatetime: '2026-12-15', packagemaster: [{ _id: 'p1', medtransferdatetime: '2026-12-15' }] }, BASKET)
        .subscribe();
      http.expectOne(URL).flush({ status: 200 });
    });
    for (const [name, rx, basket] of bad) {
      it(`rejects before any HTTP: ${name}`, () => {
        let err: any;
        svc.changeBasket(rx, basket).subscribe({ error: (e) => (err = e) });
        expect(err).toBeTruthy();
        http.verify();
      });
    }
  });

  describe('input guards (no HTTP when input is unusable)', () => {
    const cases: [string, any, any][] = [
      ['empty packagemaster', { _id: 'rx1', packagemaster: [] }, BASKET],
      ['missing packagemaster', { _id: 'rx1' }, BASKET],
      ['missing rx._id', { _id: '', packagemaster: [{ _id: 'p1' }] }, BASKET],
      [
        'row with falsy _id',
        { _id: 'rx1', packagemaster: [{ _id: 'p1' }, { _id: '' }] },
        BASKET,
      ],
      ['empty basket.rfid', RX, { rfid: '', no: 7 }],
    ];
    for (const [name, rx, basket] of cases) {
      it(`saveRegister rejects (step 1) with ${name}`, () => {
        let err: any;
        svc
          .saveRegister(rx, basket, USER)
          .subscribe({ error: (e) => (err = e) });
        expect(err?.step).toBe(1);
        http.verify();
      });
    }
    it('saveRegister rejects (step 1) with no user id, before any HTTP', () => {
      for (const u of [
        { userID: '', userName: 'T' },
        null as any,
        undefined as any,
      ]) {
        let err: any;
        svc.saveRegister(RX, BASKET, u).subscribe({ error: (e) => (err = e) });
        expect(err?.step).toBe(1);
      }
      http.verify();
    });
    it('closeJob rejects with empty rxId', () => {
      let err: any;
      svc.closeJob('', USER).subscribe({ error: (e) => (err = e) });
      expect(err).toBeTruthy();
      http.verify();
    });
    it('closeJob rejects with empty user id', () => {
      let err: any;
      svc
        .closeJob('rx1', { userID: '', userName: 'T' })
        .subscribe({ error: (e) => (err = e) });
      expect(err).toBeTruthy();
      http.verify();
    });
  });
});
