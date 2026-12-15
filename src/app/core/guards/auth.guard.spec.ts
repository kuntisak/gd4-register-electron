import { TestBed } from '@angular/core/testing';
import { Router, UrlTree, provideRouter } from '@angular/router';
import { authGuard } from './auth.guard';
import { AuthService } from '../services/auth.service';

describe('authGuard', () => {
  function run(user: any) {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AuthService, useValue: { getUser: () => user } }],
    });
    return TestBed.runInInjectionContext(() => authGuard({} as any, {} as any));
  }

  it('lets a signed-in user through', () => {
    expect(run({ userID: 'u1' })).toBe(true);
  });

  it('sends everyone else to /login', () => {
    const r = run(null) as UrlTree;
    expect(TestBed.inject(Router).serializeUrl(r)).toBe('/login');
  });
});
