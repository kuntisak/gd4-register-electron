import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ToastService } from '../../../core/services/toast.service';

@Component({
  selector: 'app-toast',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="toast-container">
      @for (toast of toasts(); track toast.id) {
        <div class="toast-item" [class]="toast.type" (click)="remove(toast.id)">
          <div class="toast-icon">
            @if (toast.type === 'success') { <i class="fas fa-check-circle"></i> }
            @if (toast.type === 'error') { <i class="fas fa-exclamation-circle"></i> }
            @if (toast.type === 'warning') { <i class="fas fa-exclamation-triangle"></i> }
            @if (toast.type === 'info') { <i class="fas fa-info-circle"></i> }
          </div>
          <div class="toast-content">
            {{ toast.message }}
          </div>
          <div class="toast-close">
            <i class="fas fa-times"></i>
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    .toast-container {
      position: fixed;
      top: 24px;
      right: 24px;
      z-index: 9999;
      display: flex;
      flex-direction: column;
      gap: 12px;
      pointer-events: none;
    }

    .toast-item {
      pointer-events: auto;
      min-width: 300px;
      max-width: 450px;
      background: rgba(255, 255, 255, 0.85);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border-radius: 16px;
      padding: 16px 20px;
      display: flex;
      align-items: center;
      gap: 16px;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.1);
      border: 1px solid rgba(255, 255, 255, 0.5);
      cursor: pointer;
      animation: toastSlideIn 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275);
      position: relative;
      overflow: hidden;

      &::before {
        content: '';
        position: absolute;
        left: 0;
        top: 0;
        bottom: 0;
        width: 6px;
      }

      &.success {
        &::before { background: #10b981; }
        .toast-icon { color: #10b981; }
      }

      &.error {
        &::before { background: #f43f5e; }
        .toast-icon { color: #f43f5e; }
      }

      &.warning {
        &::before { background: #f59e0b; }
        .toast-icon { color: #f59e0b; }
      }

      &.info {
        &::before { background: #3b82f6; }
        .toast-icon { color: #3b82f6; }
      }

      .toast-icon {
        font-size: 24px;
        flex-shrink: 0;
      }

      .toast-content {
        flex: 1;
        font-size: 15px;
        font-weight: 600;
        color: #1e293b;
      }

      .toast-close {
        color: #94a3b8;
        font-size: 14px;
        opacity: 0.5;
        transition: opacity 0.2s;

        &:hover {
          opacity: 1;
        }
      }
    }

    @keyframes toastSlideIn {
      from {
        opacity: 0;
        transform: translateX(100px) scale(0.9);
      }
      to {
        opacity: 1;
        transform: translateX(0) scale(1);
      }
    }
  `]
})
export class ToastComponent {
  private toastService = inject(ToastService);
  toasts = this.toastService.getToasts();

  remove(id: number) {
    this.toastService.remove(id);
  }
}
