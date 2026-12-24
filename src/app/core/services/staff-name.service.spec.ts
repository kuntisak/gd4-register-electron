import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { NEVER, of, throwError } from 'rxjs';
import { StaffNameService } from './staff-name.service';
import { SettingsService } from './settings.service';

describe('StaffNameService', () => {
  function make(post: any) {
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: { post } },
        { provide: SettingsService, useValue: { serverBase: () => 'http://s' } },
      ],
    });
    return TestBed.inject(StaffNameService);
  }
  const found = { status: 200, data: [{ userID: 'PHA000', fullname: ' ทดสอบ ยืนยัน ' }] };

  beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('finds the name whatever the letter case, and asks the server once', async () => {
    const post = vi.fn(() => of(found));
    const svc = make(post);
    expect(await svc.nameOf('pha000')).toBe('ทดสอบ ยืนยัน');
    expect(await svc.nameOf('PHA000')).toBe('ทดสอบ ยืนยัน');
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('http://s/master/login/user/v2', { username: 'pha000' });
  });

  it('unknown id, another person or a server error gives no name; the next call tries again', async () => {
    const post = vi.fn()
      .mockReturnValueOnce(of({ status: 400, data: 'ไม่พบข้อมูลผู้ใช้' }))
      .mockReturnValueOnce(of({ status: 200, data: [{ userID: 'X1', username: 'pha000', fullname: 'คนอื่น' }] }))
      .mockReturnValueOnce(throwError(() => new Error('down')))
      .mockReturnValueOnce(of(found));
    const svc = make(post);
    for (let i = 0; i < 3; i++) expect(await svc.nameOf('pha000')).toBe('');
    expect(await svc.nameOf('pha000')).toBe('ทดสอบ ยืนยัน');
  });

  it('an empty or odd id is not sent to the server', async () => {
    const post = vi.fn();
    const svc = make(post);
    for (const id of [null, undefined, '', '  ', '.*', 'a b']) expect(await svc.nameOf(id)).toBe('');
    expect(post).not.toHaveBeenCalled();
  });

  it('gives up after 2 s so the sheet still prints', async () => {
    vi.useFakeTimers();
    const p = make(vi.fn(() => NEVER)).nameOf('pha000');
    await vi.advanceTimersByTimeAsync(2100);
    expect(await p).toBe('');
  });
});
