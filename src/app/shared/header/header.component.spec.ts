import { ComponentFixture, TestBed } from '@angular/core/testing';

import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HeaderComponent, pingHost } from './header.component';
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
