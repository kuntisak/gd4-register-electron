/**
 * In-page replacement for window.confirm().
 * The native confirm() in Electron on Windows can leave the whole window
 * unable to focus <input> elements after it closes.
 */
let openDialog: Promise<boolean> | null = null;

export function inlineConfirm(message: string): Promise<boolean> {
  // One dialog at a time: a second call (double click) shares the open one instead of stacking another
  // whose keyboard handler would also answer the same Enter.
  if (openDialog) return openDialog;
  const p = new Promise<boolean>((resolve) => {
    const overlay = document.createElement('div');
    overlay.style.cssText =
      'position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:2147483647;display:flex;align-items:center;justify-content:center;';

    const box = document.createElement('div');
    box.setAttribute('role', 'dialog');
    box.style.cssText =
      'background:#fff;color:#000;border-radius:8px;padding:20px 24px;min-width:300px;max-width:80vw;box-shadow:0 4px 24px rgba(0,0,0,.35);font-size:16px;';

    const text = document.createElement('div');
    text.textContent = message;
    text.style.cssText = 'margin-bottom:20px;white-space:pre-wrap;';

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;justify-content:flex-end;gap:10px;';

    const done = (result: boolean) => {
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      openDialog = null;
      resolve(result);
    };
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
        if (Date.now() - lastOtherKeyAt > scanGapMs) done(document.activeElement !== cancelBtn);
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
      b.textContent = label;
      b.style.cssText = `padding:6px 20px;border-radius:4px;border:1px solid #1a73e8;cursor:pointer;font-size:15px;${
        primary ? 'background:#1a73e8;color:#fff;' : 'background:#fff;color:#1a73e8;'
      }`;
      b.addEventListener('click', () => done(result));
      return b;
    };

    const okBtn = mkBtn('ตกลง', true, true);
    const cancelBtn = mkBtn('ยกเลิก', false, false);
    actions.append(okBtn, cancelBtn);
    box.append(text, actions);
    overlay.append(box);
    document.body.append(overlay);
    document.addEventListener('keydown', onKey, true);
    okBtn.focus();
  });
  openDialog = p;
  return p;
}
