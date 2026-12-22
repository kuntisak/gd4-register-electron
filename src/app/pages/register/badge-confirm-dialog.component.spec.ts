import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { BadgeConfirmDialogComponent } from './badge-confirm-dialog.component';
import { AuthService } from '../../core/services/auth.service';

describe('BadgeConfirmDialogComponent', () => {
  let auth: { loginbarcode: any };
  let c: BadgeConfirmDialogComponent;
  let confirmed: any[];
  let cancelled = 0;

  beforeEach(() => {
    auth = { loginbarcode: vi.fn(() => of({ status: 200, data: { userID: 'u7', userName: 'Pharmacist', fullname: 'Full Name' } })) };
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
