import { Component, OnInit, OnDestroy, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { ElectronService } from '../../core/services/electron/electron.service';
import { SettingsService } from '../../core/services/settings.service';
import { RegisterQueueService } from '../../core/services/register-queue.service';

/**
 * Hostname of the server URL if it is safe to put in a ping command line
 * (letters, digits, dots, hyphens; never starting with '-'), else ''.
 */
export function pingHost(serverUrl: string): string {
  try {
    const host = new URL(serverUrl).hostname;
    return /^[A-Za-z0-9][A-Za-z0-9.\-]*$/.test(host) ? host : '';
  } catch {
    return '';
  }
}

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
  private pingInterval: any;
  private electronService = inject(ElectronService);
  private router = inject(Router);

  private auth = inject(AuthService)
  private settings = inject(SettingsService);
  private queue = inject(RegisterQueueService);
  showShutdownConfirm: boolean = false;
  assetPath: string = '';

  now = new Date();
  private clockInterval: any;

  /** Effective computer name (same value sent to the API); read live from settings. */
  get computerName(): string {
    return this.settings.computerName();
  }

  /** Host shown in the connection tooltip. */
  get serverHost(): string {
    return pingHost(this.settings.serverBase()) || '-';
  }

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
    // The queue is a root singleton: without this the next user inherits the poll timer and auto print.
    this.queue.stop();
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

    if (this.electronService.isElectron) {
      try {
        const host = pingHost(this.settings.serverBase());
        if (!host) throw new Error('bad host');
        const command = process.platform === 'win32' ? `ping -n 1 ${host}` : `ping -c 1 ${host}`;

        this.electronService.childProcess.exec(command, (error: any) => {
          this.isNetworkConnected = !error;
        });
      } catch (e) {
        // Invalid server URL: never build a shell command from it.
        this.isNetworkConnected = false;
      }
    } else {
      this.isNetworkConnected = navigator.onLine;
    }
  }
}
