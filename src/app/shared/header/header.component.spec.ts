import { ComponentFixture, TestBed } from '@angular/core/testing';

import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HeaderComponent, pingHost } from './header.component';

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

describe('pingHost', () => {
  it('returns safe hostnames only', () => {
    expect(pingHost('http://192.168.34.246:6426')).toBe('192.168.34.246');
    expect(pingHost('https://srv-1.local/')).toBe('srv-1.local');
    expect(pingHost('http://-n5/')).toBe('');
    expect(pingHost('not a url')).toBe('');
    expect(pingHost('http://[::1]/')).toBe('');
  });
});
