import { describe, expect, it } from 'vitest';
import { nextZoomLevel, zoomActionForKey, ZOOM_MAX, ZOOM_MIN } from './zoom';

const key = (k: string, over: Partial<{ control: boolean; meta: boolean; alt: boolean; type: string }> = {}) =>
  zoomActionForKey({ type: 'keyDown', key: k, control: true, meta: false, ...over });

describe('zoomActionForKey', () => {
  it('Ctrl+= and Ctrl++ zoom in (no Shift needed)', () => {
    expect(key('=')).toBe('in');
    expect(key('+')).toBe('in');
  });
  it('Ctrl+- zooms out, Ctrl+0 resets', () => {
    expect(key('-')).toBe('out');
    expect(key('_')).toBe('out');
    expect(key('0')).toBe('reset');
  });
  it('Cmd works too; plain keys, key-up and Alt combos do nothing', () => {
    expect(key('=', { control: false, meta: true })).toBe('in');
    expect(key('=', { control: false })).toBeNull();
    expect(key('=', { type: 'keyUp' })).toBeNull();
    expect(key('=', { alt: true })).toBeNull();
    expect(key('a')).toBeNull();
  });
});

describe('nextZoomLevel', () => {
  it('steps by 0.5 and resets to 0', () => {
    expect(nextZoomLevel(0, 'in')).toBe(0.5);
    expect(nextZoomLevel(0, 'out')).toBe(-0.5);
    expect(nextZoomLevel(-2.5, 'reset')).toBe(0);
  });
  it('stays inside the limits and can climb back from the minimum', () => {
    expect(nextZoomLevel(ZOOM_MAX, 'in')).toBe(ZOOM_MAX);
    expect(nextZoomLevel(ZOOM_MIN, 'out')).toBe(ZOOM_MIN);
    expect(nextZoomLevel(ZOOM_MIN, 'in')).toBe(ZOOM_MIN + 0.5);
  });
});
