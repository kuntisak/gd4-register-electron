import { Component, OnInit, OnDestroy, HostListener, inject, ElementRef, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService, ElectronService } from '../../core/services';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule],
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
      });

      this.electronService.ipcRenderer.invoke('app:get-build-info').then(build => {
        if (build) {
          const date = new Date(build);
          this.buildDate = `${date.toLocaleDateString()} ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
        }
      });
    }
  }

  ngOnDestroy() { }

  @HostListener('window:keydown', ['$event'])
  handleGlobalKeyDown(event: KeyboardEvent) {
    const currentTime = Date.now();
    const timeDiff = currentTime - this.lastKeyTime;

    // Reset buffer if typing is too slow (manual entry)
    if (timeDiff > this.barcodeThreshold) {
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
    console.log('Barcode recognized:', code);
    this.showBarcodeHint = true;

    const barcode = code.split("gd4|")[1] ?? '';
    console.log('Barcode:', barcode);

    this.username = barcode;
    this.password = 'badge-autologin'; // Simulator for badge-based auth

    // Auto login after scanning
    this.onSubmit();

    setTimeout(() => this.showBarcodeHint = false, 3000);
  }

  onSubmit() {
    if (!this.username || !this.password) {
      this.errorMessage = 'Please provide both credentials';
      return;
    }

    this.isLoading = true;
    this.errorMessage = '';
    if (this.password == 'badge-autologin') {
      // Real Authentication from API
      this.authService.loginbarcode(this.username).subscribe({
        next: (res) => {
          this.isLoading = false;
          if (res.status == 200 && res.data != null) {
            console.log('Login Success:', res);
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
    } else {
      this.authService.login(this.username, this.password).subscribe({
        next: (res) => {
          this.isLoading = false;
          if (res.status == 200 && res.data != null) {
            console.log('Login Success:', res);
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
