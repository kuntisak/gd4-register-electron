/**
 * In-page replacement for window.confirm().
 * The native confirm() in Electron on Windows can leave the whole window
 * unable to focus <input> elements after it closes.
 */
let openDialog: Promise<boolean> | null = null;
const STYLE_ID = 'gd4-inline-confirm-style';

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .gd4-cf-overlay {
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.56);
      backdrop-filter: blur(5px);
      z-index: 2147483647;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      animation: gd4CfFade 150ms ease-out;
    }
    .gd4-cf-box {
      width: 520px;
      max-width: 92vw;
      background: #ffffff;
      color: #0f172a;
      border-radius: 18px;
      overflow: hidden;
      border: 1px solid rgba(255, 255, 255, 0.2);
      box-shadow: 0 24px 60px rgba(15, 23, 42, 0.34);
      font-family: 'NotoSansThai', sans-serif;
      animation: gd4CfPop 190ms cubic-bezier(0.16, 1, 0.3, 1);
    }
    .gd4-cf-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      padding: 18px 24px;
      background: linear-gradient(120deg, #16233f 0%, #1e325c 60%, #2d4266 100%);
      color: #ffffff;
    }
    .gd4-cf-head-left {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
    }
    .gd4-cf-icon {
      width: 40px;
      height: 40px;
      border-radius: 12px;
      background: rgba(255, 213, 79, 0.16);
      border: 1px solid rgba(255, 213, 79, 0.38);
      color: #ffd54f;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 1.15rem;
      flex-shrink: 0;
    }
    .gd4-cf-title {
      margin: 0;
      font-size: 1.15rem;
      font-weight: 700;
      color: #ffffff;
      line-height: 1.25;
    }
    .gd4-cf-close {
      width: 32px;
      height: 32px;
      border-radius: 9px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(255, 255, 255, 0.08);
      color: rgba(255, 255, 255, 0.85);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      font-size: 0.95rem;
      flex-shrink: 0;
      transition: background 140ms ease, color 140ms ease;
    }
    .gd4-cf-close:hover {
      background: rgba(255, 255, 255, 0.18);
      color: #ffffff;
    }
    .gd4-cf-body {
      padding: 26px 28px 24px;
      font-size: 1.1rem;
      line-height: 1.75;
      color: #1e293b;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .gd4-cf-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 16px 24px;
      background: #f8fafc;
      border-top: 1px solid #e2e8f0;
    }
    .gd4-cf-hint {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 0.85rem;
      color: #64748b;
      white-space: nowrap;
    }
    .gd4-cf-hint kbd {
      display: inline-flex;
      align-items: center;
      padding: 2px 7px;
      font-family: inherit;
      font-size: 0.78rem;
      font-weight: 600;
      color: #475569;
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      border-bottom-width: 2px;
      border-radius: 5px;
    }
    .gd4-cf-actions {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-shrink: 0;
    }
    .gd4-cf-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      min-width: 112px;
      height: 42px;
      padding: 0 22px;
      border-radius: 10px;
      font-family: inherit;
      font-size: 1rem;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
      transition: background 140ms ease, border-color 140ms ease, box-shadow 140ms ease, transform 100ms ease;
    }
    .gd4-cf-btn:active {
      transform: translateY(1px);
    }
    .gd4-cf-btn-cancel {
      background: #ffffff;
      color: #334155;
      border: 1px solid #cbd5e1;
    }
    .gd4-cf-btn-cancel:hover {
      background: #f1f5f9;
      border-color: #94a3b8;
      color: #0f172a;
    }
    .gd4-cf-btn-cancel:focus-visible {
      outline: none;
      box-shadow: 0 0 0 3px rgba(100, 116, 139, 0.25);
    }
    .gd4-cf-btn-ok {
      background: linear-gradient(135deg, #1d4ed8 0%, #1e40af 100%);
      color: #ffffff;
      border: 1px solid #1e40af;
      box-shadow: 0 2px 8px rgba(29, 78, 216, 0.28);
    }
    .gd4-cf-btn-ok:hover {
      background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%);
    }
    .gd4-cf-btn-ok:focus-visible {
      outline: none;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.35);
    }
    @keyframes gd4CfFade {
      from { opacity: 0; }
      to { opacity: 1; }
    }
    @keyframes gd4CfPop {
      from { opacity: 0; transform: translateY(10px) scale(0.98); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
  `;
  document.head.append(style);
}

export function inlineConfirm(message: string): Promise<boolean> {
  // One dialog at a time: a second call (double click) shares the open one instead of stacking another
  // whose keyboard handler would also answer the same Enter.
  if (openDialog) return openDialog;
  ensureStyles();
  const p = new Promise<boolean>((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'gd4-cf-overlay';

    const box = document.createElement('div');
    box.className = 'gd4-cf-box';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'ยืนยันการทำรายการ');

    const head = document.createElement('div');
    head.className = 'gd4-cf-head';

    const headLeft = document.createElement('div');
    headLeft.className = 'gd4-cf-head-left';

    const iconWrap = document.createElement('div');
    iconWrap.className = 'gd4-cf-icon';
    iconWrap.setAttribute('aria-hidden', 'true');
    const icon = document.createElement('i');
    icon.className = 'fas fa-circle-question';
    iconWrap.append(icon);

    const title = document.createElement('h3');
    title.className = 'gd4-cf-title';
    title.textContent = 'ยืนยันการทำรายการ';
    headLeft.append(iconWrap, title);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'gd4-cf-close';
    closeBtn.setAttribute('aria-label', 'ปิด');
    const closeIcon = document.createElement('i');
    closeIcon.className = 'fas fa-xmark';
    closeIcon.setAttribute('aria-hidden', 'true');
    closeBtn.append(closeIcon);

    head.append(headLeft, closeBtn);

    const text = document.createElement('div');
    text.className = 'gd4-cf-body';
    text.textContent = message;

    const foot = document.createElement('div');
    foot.className = 'gd4-cf-foot';

    const hint = document.createElement('span');
    hint.className = 'gd4-cf-hint';
    const kbdEnter = document.createElement('kbd');
    kbdEnter.textContent = 'Enter';
    const kbdEsc = document.createElement('kbd');
    kbdEsc.textContent = 'Esc';
    hint.append(kbdEnter, ' ยืนยัน · ', kbdEsc, ' ยกเลิก');

    const actions = document.createElement('div');
    actions.className = 'gd4-cf-actions';

    const done = (result: boolean) => {
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      openDialog = null;
      resolve(result);
    };

    closeBtn.addEventListener('click', () => done(false));

    // A barcode/badge scanner types its code in a burst and ends with Enter.
    // While the dialog is open that Enter must not count as "OK" (a delete
    // would go through from a stray scan), so Enter only confirms when no other
    // key arrived just before it. Like the native confirm(), keys never reach
    // the page underneath while the dialog is up.
    const scanGapMs = 100;
    let lastOtherKeyAt = 0;
    const onKey = (e: KeyboardEvent) => {
      e.stopImmediatePropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        done(false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        // Enter answers with the focused button (Cancel stays Cancel), like a native dialog.
        if (Date.now() - lastOtherKeyAt > scanGapMs) done(document.activeElement !== cancelBtn && document.activeElement !== closeBtn);
      } else if (e.key === 'Tab') {
        // let focus move between the two buttons
      } else {
        e.preventDefault();
        lastOtherKeyAt = Date.now();
      }
    };

    const mkBtn = (label: string, primary: boolean, result: boolean) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `gd4-cf-btn ${primary ? 'gd4-cf-btn-ok' : 'gd4-cf-btn-cancel'}`;
      const bIcon = document.createElement('i');
      bIcon.className = `fas ${primary ? 'fa-check' : 'fa-xmark'}`;
      bIcon.setAttribute('aria-hidden', 'true');
      b.append(bIcon, document.createTextNode(label));
      b.addEventListener('click', () => done(result));
      return b;
    };

    const cancelBtn = mkBtn('ยกเลิก', false, false);
    const okBtn = mkBtn('ตกลง', true, true);
    actions.append(cancelBtn, okBtn);
    foot.append(hint, actions);
    box.append(head, text, foot);
    overlay.append(box);
    document.body.append(overlay);
    document.addEventListener('keydown', onKey, true);
    okBtn.focus();
  });
  openDialog = p;
  return p;
}
