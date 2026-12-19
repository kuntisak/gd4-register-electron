import { Component, EventEmitter, Input, Output } from '@angular/core';

export interface RxChoice { label: string; detail?: string; }

/** One visit (VN) has several prescriptions: the operator picks the one to load. */
@Component({
  selector: 'app-rx-choose-dialog',
  standalone: true,
  template: `
    <div class="overlay" (click)="chosen.emit(null)">
      <div class="card" role="dialog" aria-label="เลือกใบสั่งยา" (click)="$event.stopPropagation()">
        <h3>เลือกใบสั่งยา</h3>
        <p>{{ message }}</p>
        <div class="list">
          @for (o of options; track $index) {
            <button type="button" class="opt" (click)="chosen.emit($index)">
              <strong>{{ o.label }}</strong>
              @if (o.detail) { <span>{{ o.detail }}</span> }
            </button>
          }
        </div>
        <div class="foot"><button type="button" class="btn" (click)="chosen.emit(null)">ยกเลิก</button></div>
      </div>
    </div>
  `,
  styles: [`
    .overlay { position: fixed; inset: 0; background: rgba(15,23,42,.5); z-index: 1000; display: flex; align-items: center; justify-content: center; }
    .card { background: #fff; border-radius: 16px; padding: 22px 26px; width: 460px; max-width: 92vw; max-height: 86vh; display: flex; flex-direction: column; box-shadow: 0 20px 50px rgba(0,0,0,.3); }
    h3 { margin: 0 0 6px; }
    p { margin: 0 0 12px; color: #475569; }
    .list { overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
    .opt { text-align: left; padding: 10px 14px; border: 1px solid #cbd5e1; border-radius: 10px; background: #fff; cursor: pointer; display: flex; flex-direction: column; gap: 2px; }
    .opt:hover, .opt:focus { border-color: #1a73e8; background: #eff6ff; outline: none; }
    .opt span { color: #64748b; font-size: .9rem; }
    .foot { display: flex; justify-content: flex-end; margin-top: 14px; }
    .btn { padding: 8px 18px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; cursor: pointer; }
  `],
})
export class RxChooseDialogComponent {
  @Input() message = '';
  @Input() options: RxChoice[] = [];
  /** Index of the chosen option, or null when cancelled. */
  @Output() chosen = new EventEmitter<number | null>();
}
