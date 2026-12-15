/**
 * Page zoom keys. Electron's default menu binds Zoom In to Ctrl+Plus, which on most
 * keyboards needs Shift, so Ctrl+= could zoom out (Ctrl+-) but never back in.
 * These helpers are pure; main.ts applies them with webContents.setZoomLevel.
 */
export type ZoomAction = 'in' | 'out' | 'reset';

export const ZOOM_STEP = 0.5;
export const ZOOM_MIN = -3;
export const ZOOM_MAX = 3;

export interface ZoomKeyInput {
  type: string;
  key: string;
  control: boolean;
  meta: boolean;
  alt?: boolean;
}

/** Ctrl/Cmd + (= or + or numpad +) / (- or _ or numpad -) / 0. Anything else: null. */
export function zoomActionForKey(input: ZoomKeyInput): ZoomAction | null {
  if (input.type !== 'keyDown' || input.alt || !(input.control || input.meta)) return null;
  switch (input.key) {
    case '=':
    case '+':
      return 'in';
    case '-':
    case '_':
      return 'out';
    case '0':
      return 'reset';
    default:
      return null;
  }
}

/** Next zoom level (0 = 100 %), kept inside [ZOOM_MIN, ZOOM_MAX]. */
export function nextZoomLevel(level: number, action: ZoomAction): number {
  if (action === 'reset') return 0;
  const next = level + (action === 'in' ? ZOOM_STEP : -ZOOM_STEP);
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next));
}
