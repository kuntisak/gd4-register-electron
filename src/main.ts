import { enableProdMode, inject, provideAppInitializer, provideZoneChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { importProvidersFrom } from '@angular/core';
import { provideRouter, withHashLocation } from '@angular/router';
import { authGuard } from './app/core/guards/auth.guard';

import { AppComponent } from './app/app.component';
import { APP_CONFIG } from './environments/environment';
import { SettingsService } from './app/core/services/settings.service';
import { CoreModule } from './app/core/core.module';
import { SharedModule } from './app/shared/shared.module';
import { provideTranslateService } from '@ngx-translate/core';
import { provideTranslateHttpLoader } from '@ngx-translate/http-loader';
import { PageNotFoundComponent } from './app/shared/components';
import { LoginComponent } from './app/pages/login/login.component';
import { provideAnimations } from '@angular/platform-browser/animations';

if (APP_CONFIG.production) {
  enableProdMode();
}

bootstrapApplication(AppComponent, {
  providers: [
    provideZoneChangeDetection(),
    provideAppInitializer(() => inject(SettingsService).load()),
    provideHttpClient(withInterceptorsFromDi()),
    provideTranslateService({
      loader: provideTranslateHttpLoader({
        prefix: './assets/i18n/',
        suffix: '.json'
      }),
      fallbackLang: 'en',
      lang: 'en'
    }),
    provideRouter([
      { path: '', redirectTo: '/register', pathMatch: 'full' },
      { path: 'login', component: LoginComponent },
      {
        path: 'register',
        canActivate: [authGuard],
        loadComponent: () => import('./app/pages/register/register.component').then(m => m.RegisterComponent)
      },
      {
        path: 'baskets',
        canActivate: [authGuard],
        loadComponent: () => import('./app/pages/basket-management/basket-management.component').then(m => m.BasketManagementComponent)
      },
      {
        path: 'settings',
        loadComponent: () => import('./app/pages/settings/settings.component').then(m => m.SettingsComponent)
      },
      { path: '**', component: PageNotFoundComponent }
    ], withHashLocation()),
    importProvidersFrom(
      CoreModule,
      SharedModule
    ), provideAnimations()
  ]
}).catch(err => console.error(err));
