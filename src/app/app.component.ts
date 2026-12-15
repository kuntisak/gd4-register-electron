import { Component, inject } from '@angular/core';
import { AuthService } from './core/services/auth.service';
import { ElectronService } from './core/services/electron/electron.service';
import { TranslateService } from '@ngx-translate/core';
import { APP_CONFIG } from '../environments/environment';
import { CommonModule } from '@angular/common';
import { RouterOutlet } from '@angular/router';
import { HeaderComponent } from "./shared/header/header.component";
import { ToastComponent } from './shared/components/toast/toast.component';
import { UpdateBannerComponent } from './shared/components/update-banner/update-banner.component';
import { UpdateService } from './core/services/update.service';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss'],
  standalone: true,
  imports: [CommonModule, RouterOutlet, HeaderComponent, ToastComponent, UpdateBannerComponent]
})
export class AppComponent {
  private electronService = inject(ElectronService);
  private translate = inject(TranslateService);
  private auth = inject(AuthService);
  private updateService = inject(UpdateService);

  constructor() {
    this.translate.setDefaultLang('en');
    console.log('APP_CONFIG', APP_CONFIG);

    if (this.electronService.isElectron) {
      this.updateService.start();
      console.log('Run in electron');
      void this.electronService.ipcRenderer.invoke('app:get-version').then(v => console.log('App version:', v)).catch(() => {});
    } else {
      console.log('Run in browser');
    }
  }
}
