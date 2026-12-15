import { ComponentFixture, TestBed } from '@angular/core/testing';

import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HeaderComponent, pingHost } from './header.component';
import { signal } from '@angular/core';
import { SettingsService } from '../../core/services/settings.service';
import { RegisterQueueService } from '../../core/services/register-queue.service';

describe('HeaderComponent', () => {
  let component: HeaderComponent;
  let fixture: ComponentFixture<HeaderComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [HeaderComponent],
      providers: [provideRouter([]), provideHttpClient()]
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
      providers: [provideRouter([]), provideHttpClient(), { provide: RegisterQueueService, useValue: queue }]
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
  it('shows the effective computer name and follows settings changes', async () => {
    const name = signal('PC-A');
    await TestBed.configureTestingModule({
      imports: [HeaderComponent],
      providers: [provideRouter([]), provideHttpClient(),
        { provide: RegisterQueueService, useValue: { stop: vi.fn() } },
        { provide: SettingsService, useValue: { computerName: () => name(), serverBase: () => 'http://h:1' } }]
    }).compileComponents();
    const fixture = TestBed.createComponent(HeaderComponent);
    fixture.detectChanges();
    const badge = () => (fixture.nativeElement.querySelector('.device-badge .value') as HTMLElement).textContent!.trim();
    expect(badge()).toBe('PC-A');
    name.set('PC-B');
    fixture.detectChanges();
    expect(badge()).toBe('PC-B');
  });
});
