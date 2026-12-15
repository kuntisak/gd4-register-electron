import { Component, OnInit, OnDestroy, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { ElectronService } from '../../core/services/electron/electron.service';
import { APP_CONFIG } from '../../../environments/environment';


@Component({
  selector: 'app-header',
  imports: [CommonModule, RouterLink, RouterLinkActive],
  templateUrl: './header.component.html',
  styleUrl: './header.component.scss',
  standalone: true
})
export class HeaderComponent implements OnInit, OnDestroy {
  title: string = 'GD4 Register';

  isNetworkConnected: boolean = false;
  showSubmenu: boolean = false;
  appVersion = '';

  MY: any
  devicename: any
  private pingInterval: any;
  private electronService = inject(ElectronService);
  private router = inject(Router);

  private auth = inject(AuthService)
  showShutdownConfirm: boolean = false;
  assetPath: string = '';

  now = new Date();
  private clockInterval: any;

  get isLoginPage(): boolean {
    return this.router.url === '/login';
  }

  get dateText(): string {
    return this.now.toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }


  ngOnInit() {
    this.assetPath = this.getAssetPath();
    if (this.electronService.isElectron) {
      this.electronService.ipcRenderer.invoke('app:get-version').then((version: string) => {
        this.appVersion = version;
      });
    }
    this.checkNetworkStatus();
    this.clockInterval = setInterval(() => {
      this.now = new Date();
    }, 1000);
    this.pingInterval = setInterval(() => {
      this.checkNetworkStatus();
    }, 5000);
  }

  ngOnDestroy() {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
    }
    if (this.clockInterval) {
      clearInterval(this.clockInterval);
    }
  }

  toggleSubmenu() {
    this.showSubmenu = !this.showSubmenu;
  }

  home() {
    this.router.navigate(['/register']);
  }

  logout() {
    this.auth.logoff()
    this.router.navigate(['/login']);
  }

  closeApp() {
    if (this.electronService.isElectron) {
      this.electronService.ipcRenderer.send('app:quit');
    }
  }

  askShutdown() {
    this.showSubmenu = false;
    this.showShutdownConfirm = true;
  }

  cancelShutdown() {
    this.showShutdownConfirm = false;
  }

  shutdownPC() {
    this.showShutdownConfirm = false;
    if (this.electronService.isElectron) {
      this.electronService.ipcRenderer.send('app:shutdown');
    }
  }

  restartPC() {
    this.showShutdownConfirm = false;
    if (this.electronService.isElectron) {
      this.electronService.ipcRenderer.send('app:restart');
    }
  }

  private getAssetPath(): string {
    if (this.electronService.isElectron) {
      return 'assets';
    }
    return '/assets';
  }

  private checkNetworkStatus() {
    if (this.isLoginPage) {
      return;
    }

    this.MY = this.auth.getUser();
    this.devicename = this.auth.getDeviceName();

    if (this.electronService.isElectron) {
      try {
        const url = new URL(APP_CONFIG.api_url);
        const host = url.hostname;
        const command = process.platform === 'win32' ? `ping -n 1 ${host}` : `ping -c 1 ${host}`;

        this.electronService.childProcess.exec(command, (error: any) => {
          this.isNetworkConnected = !error;
        });
      } catch (e) {
        const host = APP_CONFIG.api_url;
        const command = process.platform === 'win32' ? `ping -n 1 ${host}` : `ping -c 1 ${host}`;
        this.electronService.childProcess.exec(command, (error: any) => {
          this.isNetworkConnected = !error;
        });
      }
    } else {
      this.isNetworkConnected = navigator.onLine;
    }
  }
}
