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
      min-width: 380px;
      max-width: 560px;
      background: #ffffff;
      border-radius: 16px;
      padding: 18px 22px;
      display: flex;
      align-items: center;
      gap: 16px;
      box-shadow: 0 14px 36px rgba(15, 23, 42, 0.22);
      border: 1.5px solid #e2e8f0;
      cursor: pointer;
      animation: toastSlideIn 0.28s cubic-bezier(0.175, 0.885, 0.32, 1.275);
      position: relative;
      overflow: hidden;

      &::before {
        content: '';
        position: absolute;
        left: 0;
        top: 0;
        bottom: 0;
        width: 7px;
      }

      &.success {
        background: #ecfdf5;
        border-color: #6ee7b7;
        &::before { background: #059669; }
        .toast-icon { color: #059669; }
        .toast-content { color: #064e3b; }
      }

      &.error {
        background: #fef2f2;
        border-color: #fca5a5;
        &::before { background: #dc2626; }
        .toast-icon { color: #dc2626; }
        .toast-content { color: #7f1d1d; }
      }

      &.warning {
        background: #fffbeb;
        border-color: #fcd34d;
        &::before { background: #d97706; }
        .toast-icon { color: #d97706; }
        .toast-content { color: #78350f; }
      }

      &.info {
        background: #eff6ff;
        border-color: #93c5fd;
        &::before { background: #2563eb; }
        .toast-icon { color: #2563eb; }
        .toast-content { color: #1e3a8a; }
      }

      .toast-icon {
        font-size: 28px;
        flex-shrink: 0;
      }

      .toast-content {
        flex: 1;
        font-size: 1.15rem;
        line-height: 1.45;
        font-weight: 700;
        color: #1e293b;
      }

      .toast-close {
        color: #64748b;
        font-size: 16px;
        opacity: 0.65;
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
