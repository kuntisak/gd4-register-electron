import {TestBed} from '@angular/core/testing';

import { ElectronService } from './electron.service';

describe('ElectronService', () => {
  beforeEach(() => TestBed.configureTestingModule({}));

  it('should be created', () => {
    const service: ElectronService = TestBed.inject(ElectronService);
    expect(service).toBeTruthy();
  });

  describe('require()', () => {
    const w = window as any;
    let saved: { require: any; process: any };
    beforeEach(() => { saved = { require: w.require, process: w.process }; });
    afterEach(() => { w.require = saved.require; w.process = saved.process; });

    it('falls back to the app.asar node_modules when the plain require cannot find the module', () => {
      const seen: string[] = [];
      w.require = (m: string) => { seen.push(m); if (m === 'serialport') throw new Error('not found'); return { ok: m }; };
      w.process = { resourcesPath: 'C:\\App\\resources' };
      const r = TestBed.inject(ElectronService).require('serialport');
      expect(r.ok).toBe('C:\\App\\resources/app.asar/node_modules/serialport');
      expect(seen[0]).toBe('serialport');
    });

    it('rethrows the first error when the fallback fails too, or there is no resources path', () => {
      w.require = () => { throw new Error('first'); };
      w.process = { resourcesPath: '/r' };
      expect(() => TestBed.inject(ElectronService).require('x')).toThrow('first');
      w.process = undefined;
      expect(() => TestBed.inject(ElectronService).require('x')).toThrow('first');
    });
  });
});
