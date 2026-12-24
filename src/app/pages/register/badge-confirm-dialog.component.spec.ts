import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { BadgeConfirmDialogComponent } from './badge-confirm-dialog.component';
import { AuthService } from '../../core/services/auth.service';

describe('BadgeConfirmDialogComponent', () => {
  let auth: { loginbarcode: any; login: any };
  let c: BadgeConfirmDialogComponent;
  let confirmed: any[];
  let cancelled = 0;

  beforeEach(() => {
    auth = { loginbarcode: vi.fn(() => of({ status: 200, data: { userID: 'u7', userName: 'Pharmacist', fullname: 'Full Name' } })),
      // /master/login answers the stored user: "username", not "userName".
      login: vi.fn(() => of({ status: 200, data: { userID: 'U8', username: 'U8', fullname: 'Typed Name' } })) };
    TestBed.configureTestingModule({ imports: [BadgeConfirmDialogComponent], providers: [{ provide: AuthService, useValue: auth }] });
    c = TestBed.createComponent(BadgeConfirmDialogComponent).componentInstance;
    confirmed = [];
    cancelled = 0;
    c.confirmed.subscribe(u => confirmed.push(u));
    c.cancelled.subscribe(() => cancelled++);
  });

  it('a gd4| badge is looked up and the user is returned', () => {
    c.code = 'gd4|abc123';
    c.submit();
    expect(auth.loginbarcode).toHaveBeenCalledWith('abc123');
    expect(confirmed).toEqual([{ userID: 'u7', userName: 'Pharmacist', fullname: 'Full Name' }]);
  });

  it('a code without gd4| is refused without a request', () => {
    c.code = 'abc123';
    c.submit();
    expect(auth.loginbarcode).not.toHaveBeenCalled();
    expect(c.error).toContain('ไม่ใช่บัตร');
    expect(confirmed).toEqual([]);
  });

  it('a typed username and password are checked by the server and the user is returned', () => {
    c.username = ' u8 ';
    c.password = 'test-pass';
    c.submitLogin();
    expect(auth.login).toHaveBeenCalledWith('u8', 'test-pass');
    expect(confirmed).toEqual([{ userID: 'U8', userName: 'U8', fullname: 'Typed Name' }]);
    expect(c.password).toBe('');
  });

  it('a wrong password (200 without a user) or a missing field confirms nobody', () => {
    c.username = 'u8';
    c.submitLogin();
    expect(auth.login).not.toHaveBeenCalled();
    auth.login.mockReturnValueOnce(of({ status: 200, data: null }));
    c.password = 'wrong';
    c.submitLogin();
    expect(c.error).toContain('ไม่ถูกต้อง');
    expect(c.busy).toBe(false);
    expect(confirmed).toEqual([]);
  });

  it('a badge scanned into the username or password field is taken as a badge', () => {
    c.username = 'gd4|abc123';
    c.usernameEnter();
    c.username = 'u8';
    c.password = 'gd4|xyz';
    c.submitLogin();
    expect(auth.loginbarcode.mock.calls).toEqual([['abc123'], ['xyz']]);
    expect(auth.login).not.toHaveBeenCalled();
    expect(c.username).toBe('');
  });

  it('the username and password fields are offered for closing only', () => {
    for (const [purpose, shown] of [['close', true], ['prepare', false]] as const) {
      const f = TestBed.createComponent(BadgeConfirmDialogComponent);
      f.componentRef.setInput('purpose', purpose);
      f.detectChanges();
      expect(!!f.nativeElement.querySelector('#close-password')).toBe(shown);
      expect(!!f.nativeElement.querySelector('#badge-scan-input')).toBe(true);
    }
  });

  it('unknown badge or server fault shows an error and stays open', () => {
    auth.loginbarcode.mockReturnValueOnce(of({ status: 400, data: {} }));
    c.code = 'gd4|x';
    c.submit();
    expect(c.error).toContain('ไม่พบบัตร');
    auth.loginbarcode.mockReturnValueOnce(throwError(() => new Error('down')));
    c.code = 'gd4|x';
    c.submit();
    expect(c.error).toContain('เชื่อมต่อ');
    expect(confirmed).toEqual([]);
    expect(cancelled).toBe(0);
  });
});
