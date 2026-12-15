import { TestBed } from '@angular/core/testing';
import { JsondbService } from './jsondb.service';
import { SettingsService } from './settings.service';
import { DEFAULT_SETTINGS } from '../settings/register-settings';

class FakeDb {
  stored: any = null;
  readImpl: () => Promise<any> = async () => this.stored;
  initImpl: () => Promise<void> = async () => {};
  failWrite = false;
  init() { return this.initImpl(); }
  readdata(_f: string) { return this.readImpl(); }
  async writedataOrThrow(_f: string, data: any) {
    if (this.failWrite) throw new Error('disk full');
    this.stored = JSON.parse(JSON.stringify(data));
  }
}

describe('SettingsService', () => {
  let db: FakeDb;
  let svc: SettingsService;
  beforeEach(() => {
    db = new FakeDb();
    TestBed.configureTestingModule({ providers: [{ provide: JsondbService, useValue: db }] });
    svc = TestBed.inject(SettingsService);
  });

  it('load() gives defaults when the file is missing', async () => {
    db.readImpl = async () => null;
    await svc.load();
    expect(svc.settings()).toEqual(DEFAULT_SETTINGS);
  });

  it('load() gives defaults for garbage content', async () => {
    db.readImpl = async () => 'garbage';
    await svc.load();
    expect(svc.settings()).toEqual(DEFAULT_SETTINGS);
  });

  it('load() gives defaults when readdata rejects', async () => {
    db.readImpl = async () => { throw new Error('boom'); };
    await expect(svc.load()).resolves.toBeUndefined();
    expect(svc.settings()).toEqual(DEFAULT_SETTINGS);
  });

  it('load() gives defaults when init rejects', async () => {
    db.initImpl = async () => { throw new Error('ipc'); };
    await expect(svc.load()).resolves.toBeUndefined();
    expect(svc.settings()).toEqual(DEFAULT_SETTINGS);
  });

  it('serverBase() strips trailing slashes', async () => {
    await svc.save({ ...DEFAULT_SETTINGS, serverUrl: 'http://10.0.0.1:6426///' });
    expect(svc.serverBase()).toBe('http://10.0.0.1:6426');
  });

  it('save then load round-trips', async () => {
    await svc.save({ ...DEFAULT_SETTINGS, pollSeconds: 7, serverUrl: 'http://x:1' });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: JsondbService, useValue: db }] });
    const fresh = TestBed.inject(SettingsService);
    await fresh.load();
    expect(fresh.settings().pollSeconds).toBe(7);
    expect(fresh.settings().serverUrl).toBe('http://x:1');
  });

  it('save() rejects and keeps previous settings when the write fails', async () => {
    const before = svc.settings();
    db.failWrite = true;
    await expect(svc.save({ ...DEFAULT_SETTINGS, pollSeconds: 99 })).rejects.toThrow('disk full');
    expect(svc.settings()).toBe(before);
  });
});
