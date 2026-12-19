import { Component, OnInit, OnDestroy, HostListener, inject, ElementRef, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService, ElectronService } from '../../core/services';

/**
 * Whether the keystroke buffer starts over: typing is slow, a scanner is fast. A badge scan ("gd4|...") that is
 * already under way survives a stall of up to 1.5 s, because right after the program starts the page is still busy
 * and key events arrive in uneven bursts - cutting the code there made the first scan fail.
 */
export function shouldResetScanBuffer(buffer: string, gapMs: number, thresholdMs = 50): boolean {
  if (gapMs <= thresholdMs) return false;
  const b = buffer.toLowerCase();
  const inBadgeScan = b.length > 0 && (b.startsWith('gd4|') || 'gd4|'.startsWith(b));
  return !(inBadgeScan && gapMs <= 1500);
}

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss'
})
export class LoginComponent implements OnInit, OnDestroy {
  username = '';
  password = '';
  isLoading = false;
  errorMessage = '';
  showBarcodeHint = false;
  showExitConfirm = false;
  appVersion = '';
  buildDate = '';

  private barcodeBuffer = '';
  private lastKeyTime = 0;
  private readonly barcodeThreshold = 50; // ms threshold for barcode speed

  private router = inject(Router);
  private authService = inject(AuthService);
  private electronService = inject(ElectronService);

  @ViewChild('usernameInput') usernameInput!: ElementRef;

  ngOnInit() {
    // Focus first field on load
    setTimeout(() => {
      if (this.usernameInput) {
        this.usernameInput.nativeElement.focus();
      }
    }, 500);

    // Get app version & build info
    if (this.electronService.isElectron) {
      this.electronService.ipcRenderer.invoke('app:get-version').then(version => {
        this.appVersion = version;
      }).catch(() => {});

      this.electronService.ipcRenderer.invoke('app:get-build-info').then(build => {
        if (build) {
          const date = new Date(build);
          this.buildDate = `${date.toLocaleDateString()} ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
        }
      }).catch(() => {});
    }
  }

  ngOnDestroy() { }

  @HostListener('window:keydown', ['$event'])
  handleGlobalKeyDown(event: KeyboardEvent) {
    const currentTime = Date.now();
    const timeDiff = currentTime - this.lastKeyTime;

    // Reset buffer if typing is too slow (manual entry)
    if (shouldResetScanBuffer(this.barcodeBuffer, timeDiff, this.barcodeThreshold)) {
      this.barcodeBuffer = '';
    }

    if (event.key === 'Enter') {
      if (this.barcodeBuffer.length > 3) {
        this.onBarcodeScanned(this.barcodeBuffer);
        event.preventDefault();
        this.barcodeBuffer = '';
      }
    } else if (event.key.length === 1) {
      this.barcodeBuffer += event.key;
    }

    this.lastKeyTime = currentTime;
  }

  onBarcodeScanned(code: string) {
    if (this.isLoading) return;
    this.showBarcodeHint = true;
    setTimeout(() => this.showBarcodeHint = false, 3000);

    const barcode = code.split('gd4|')[1] ?? '';
    this.username = barcode;
    this.password = '';
    if (!barcode) {
      this.errorMessage = 'สแกนบัตรไม่สมบูรณ์ กรุณาสแกนอีกครั้ง';
      return;
    }
    // Badge login: the badge itself is the credential, so it has its own call. It is never
    // reachable from the form (a typed password is always checked by the server).
    this.submit(this.authService.loginbarcode(barcode));
  }

  onSubmit() {
    if (this.isLoading) return;
    if (!this.username || !this.password) {
      this.errorMessage = 'Please provide both credentials';
      return;
    }
    this.submit(this.authService.login(this.username, this.password));
  }

  /** One login request at a time: a double Enter / double scan must not send it twice. */
  private submit(request: import('rxjs').Observable<any>) {
    if (this.isLoading) return;
    this.isLoading = true;
    this.errorMessage = '';
    request.subscribe({
      next: (res) => {
        this.isLoading = false;
        if (res?.status == 200 && res.data != null) {
          this.authService.setUser(res.data);
          this.router.navigate(['/']);
        } else {
          this.errorMessage = 'Invalid credentials or connection error. Please try again.';
        }
      },
      error: (err) => {
        this.isLoading = false;
        console.error('Login Error:', err);
        this.errorMessage = 'Invalid credentials or connection error. Please try again.';
      }
    });
  }

  closeApp() {
    this.showExitConfirm = true;
  }

  confirmExit() {
    if (this.electronService.isElectron) {
      this.electronService.ipcRenderer.send('app:quit');
    } else {
      console.log('Close App requested (Browser mode: no action)');
      this.showExitConfirm = false;
    }
  }

  cancelExit() {
    this.showExitConfirm = false;
  }
}
