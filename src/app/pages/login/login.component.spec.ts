import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of, Subject } from 'rxjs';
import { LoginComponent, shouldResetScanBuffer } from './login.component';
import { AuthService, ElectronService } from '../../core/services';

describe('LoginComponent', () => {
  let auth: { login: any; loginbarcode: any; setUser: any };
  let router: { navigate: any };
  let c: LoginComponent;

  beforeEach(() => {
    auth = {
      login: vi.fn(() => of({ status: 200, data: { userID: 'u1' } })),
      loginbarcode: vi.fn(() => of({ status: 200, data: { userID: 'u1' } })),
      setUser: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers: [
        { provide: AuthService, useValue: auth },
        provideRouter([]),
        { provide: ElectronService, useValue: { isElectron: false } },
      ],
    });
    router = { navigate: vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true) };
    c = TestBed.createComponent(LoginComponent).componentInstance;
  });

  it('a typed password is always checked by the server (no magic password skips it)', () => {
    c.username = 'u1';
    c.password = 'badge-autologin';
    c.onSubmit();
    expect(auth.login).toHaveBeenCalledWith('u1', 'badge-autologin');
    expect(auth.loginbarcode).not.toHaveBeenCalled();
  });

  it('a scanned gd4| badge logs in with the badge call', () => {
    c.onBarcodeScanned('gd4|u1');
    expect(auth.loginbarcode).toHaveBeenCalledWith('u1');
    expect(auth.setUser).toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/']);
  });

  it('a scan without the gd4| prefix is rejected without a request', () => {
    c.onBarcodeScanned('12345678');
    expect(auth.loginbarcode).not.toHaveBeenCalled();
    expect(c.errorMessage).not.toBe('');
  });

  it('a second submit while one is pending sends nothing', () => {
    const pending = new Subject<any>();
    auth.login = vi.fn(() => pending);
    c.username = 'u1';
    c.password = 'p';
    c.onSubmit();
    c.onSubmit();
    expect(auth.login).toHaveBeenCalledTimes(1);
    pending.next({ status: 200, data: { userID: 'u1' } });
    expect(router.navigate).toHaveBeenCalledTimes(1);
  });
});

describe('shouldResetScanBuffer', () => {
  it('keeps a fast burst and restarts slow typing', () => {
    expect(shouldResetScanBuffer('ab', 20)).toBe(false);
    expect(shouldResetScanBuffer('ab', 120)).toBe(true);
    expect(shouldResetScanBuffer('', 500)).toBe(true);
  });

  it('a badge scan under way survives a stall while the page is busy (first scan after start)', () => {
    expect(shouldResetScanBuffer('g', 400)).toBe(false);
    expect(shouldResetScanBuffer('gd4|12', 400)).toBe(false);
    expect(shouldResetScanBuffer('gd4|12', 1600)).toBe(true);
    expect(shouldResetScanBuffer('admin', 400)).toBe(true);
  });
});
