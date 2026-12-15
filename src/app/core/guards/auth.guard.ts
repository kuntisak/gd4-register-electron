import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';

/** Pages that act on prescriptions need a signed-in user; without one the app starts at the login page. */
export const authGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return auth.getUser() ? true : inject(Router).createUrlTree(['/login']);
};
