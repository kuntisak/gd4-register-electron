import { Component, inject } from '@angular/core';
import { AuthService } from './core/services/auth.service';
import { ElectronService } from './core/services/electron/electron.service';
import { TranslateService } from '@ngx-translate/core';
import { APP_CONFIG } from '../environments/environment';
import { CommonModule } from '@angular/common';
import { RouterOutlet } from '@angular/router';
import { HeaderComponent } from "./shared/header/header.component";
import { ToastComponent } from './shared/components/toast/toast.component';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss'],
  standalone: true,
  imports: [CommonModule, RouterOutlet, HeaderComponent, ToastComponent]
})
export class AppComponent {
  private electronService = inject(ElectronService);
  private translate = inject(TranslateService);
  private auth = inject(AuthService);

  constructor() {
    this.translate.setDefaultLang('en');
    console.log('APP_CONFIG', APP_CONFIG);

    if (this.electronService.isElectron) {
      console.log('Run in electron');
      void this.electronService.ipcRenderer.invoke('app:get-version').then(v => console.log('App version:', v));
    } else {
      console.log('Run in browser');
    }
  }
}
