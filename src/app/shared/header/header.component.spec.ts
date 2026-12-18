import { ComponentFixture, TestBed } from '@angular/core/testing';

import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { HeaderComponent, pingHost } from './header.component';
import { signal } from '@angular/core';
import { SettingsService } from '../../core/services/settings.service';
import { UpdateService } from '../../core/services/update.service';
import { RegisterQueueService } from '../../core/services/register-queue.service';

describe('HeaderComponent', () => {
  let component: HeaderComponent;
  let fixture: ComponentFixture<HeaderComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [HeaderComponent],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()]
    })
    .compileComponents();

    fixture = TestBed.createComponent(HeaderComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});

describe('HeaderComponent logout', () => {
  it('stops the register queue (polling + auto print) on logout', async () => {
    const queue = { stop: vi.fn() };
    await TestBed.configureTestingModule({
      imports: [HeaderComponent],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), { provide: RegisterQueueService, useValue: queue }]
    }).compileComponents();
    const c = TestBed.createComponent(HeaderComponent).componentInstance;
    c.logout();
    expect(queue.stop).toHaveBeenCalledTimes(1);
  });
});

describe('pingHost', () => {
  it('returns safe hostnames only', () => {
    expect(pingHost('http://192.168.34.246:6426')).toBe('192.168.34.246');
    expect(pingHost('https://srv-1.local/')).toBe('srv-1.local');
    expect(pingHost('http://-n5/')).toBe('');
    expect(pingHost('not a url')).toBe('');
    expect(pingHost('http://[::1]/')).toBe('');
  });
});

describe('HeaderComponent computer badge', () => {
  const URL = 'http://h:1/device/all';
  async function setup(name: ReturnType<typeof signal<string>>) {
    await TestBed.configureTestingModule({
      imports: [HeaderComponent],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: RegisterQueueService, useValue: { stop: vi.fn() } },
        { provide: SettingsService, useValue: { computerName: () => name(), serverBase: () => 'http://h:1' } }]
    }).compileComponents();
    const fixture = TestBed.createComponent(HeaderComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    const badge = () => (fixture.nativeElement.querySelector('.device-badge .value') as HTMLElement).textContent!.replace(/\s+/g, ' ').trim();
    return { fixture, http, badge };
  }

  it('the version badge and the menu item both open the update info dialog', async () => {
    const name = signal('PC-A');
    const { fixture } = await setup(name);
    vi.spyOn(TestBed.inject(UpdateService), 'checkNow').mockResolvedValue(undefined);
    fixture.componentInstance.appVersion = '2.0.0';
    fixture.detectChanges();
    const badge = fixture.nativeElement.querySelector('button.version-badge') as HTMLButtonElement;
    expect(badge.textContent!.trim()).toBe('v2.0.0');
    expect(fixture.componentInstance.showUpdateInfo).toBe(false);
    badge.click();
    expect(fixture.componentInstance.showUpdateInfo).toBe(true);
    fixture.componentInstance.showUpdateInfo = false;
    fixture.componentInstance.checkUpdate();
    expect(fixture.componentInstance.showUpdateInfo).toBe(true);
  });

  it('shows the computer name until devices are known (or when the lookup fails) and follows settings changes', async () => {
    const name = signal('PC-A');
    const { fixture, http, badge } = await setup(name);
    expect(badge()).toBe('PC-A');
    http.expectOne(URL).error(new ProgressEvent('error'));
    fixture.detectChanges();
    expect(badge()).toBe('PC-A');
    name.set('PC-B');
    fixture.detectChanges();
    expect(badge()).toBe('PC-B');
    http.expectOne(URL).flush({ status: 400, data: 'x' });
    fixture.detectChanges();
    expect(badge()).toBe('PC-B');
  });

  it('shows every device of the computer zone in sortOrder and marks the own ones', async () => {
    const { fixture, http, badge } = await setup(signal('PC-A'));
    const own = http.expectOne(r => r.url === URL && r.body.computerName === 'PC-A');
    own.flush({ status: 200, data: [{ deviceName: 'LED-X3', sortOrder: 1, orderzone: 10, computerName: 'PC-A' }] });
    const zone = http.expectOne(r => r.url === URL && r.body.orderzone === 10);
    zone.flush({ status: 200, data: [
      { deviceName: 'BULKY', sortOrder: 14, orderzone: 10, computerName: 'PC-C' },
      { deviceName: 'LED-X3', sortOrder: 1, orderzone: 10, computerName: 'PC-A' },
      { deviceName: 'LED-Z3', sortOrder: 0, orderzone: 10, computerName: 'PC-B' },
    ] });
    fixture.detectChanges();
    expect(badge()).toBe('LED-Z3 · LED-X3 · BULKY');
    const mine = [...fixture.nativeElement.querySelectorAll('.device-badge .dev.mine')].map((e: any) => e.textContent.trim());
    expect(mine).toEqual(['LED-X3']);
    expect((fixture.nativeElement.querySelector('.badge-text') as HTMLElement).title).toBe('PC-A: LED-Z3, LED-X3, BULKY');
  });

  it('a computer with no devices falls back to the computer name', async () => {
    const { fixture, http, badge } = await setup(signal('PC-Z'));
    http.expectOne(URL).flush({ status: 200, data: [] });
    fixture.detectChanges();
    expect(badge()).toBe('PC-Z');
  });
});
