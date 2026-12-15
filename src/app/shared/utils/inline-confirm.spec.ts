import { inlineConfirm } from './inline-confirm';

const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const btn = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent === label) as HTMLButtonElement;

describe('inlineConfirm', () => {
  afterEach(() => { document.querySelectorAll('[role=dialog]').forEach(d => d.parentElement?.remove()); });

  it('Enter confirms while OK has the focus', async () => {
    const p = inlineConfirm('x');
    key('Enter');
    expect(await p).toBe(true);
  });

  it('Enter on the focused Cancel button cancels', async () => {
    const p = inlineConfirm('x');
    btn('ยกเลิก').focus();
    key('Enter');
    expect(await p).toBe(false);
  });

  it('Escape cancels', async () => {
    const p = inlineConfirm('x');
    key('Escape');
    expect(await p).toBe(false);
  });

  it('a second call while one is open shares it (no stacked dialogs)', async () => {
    const p1 = inlineConfirm('x');
    const p2 = inlineConfirm('x');
    expect(document.querySelectorAll('[role=dialog]').length).toBe(1);
    btn('ตกลง').click();
    expect(await p1).toBe(true);
    expect(await p2).toBe(true);
  });
});
