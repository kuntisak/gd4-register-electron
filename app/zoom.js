"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ZOOM_MAX = exports.ZOOM_MIN = exports.ZOOM_STEP = void 0;
exports.zoomActionForKey = zoomActionForKey;
exports.nextZoomLevel = nextZoomLevel;
exports.ZOOM_STEP = 0.5;
exports.ZOOM_MIN = -3;
exports.ZOOM_MAX = 3;
/** Ctrl/Cmd + (= or + or numpad +) / (- or _ or numpad -) / 0. Anything else: null. */
function zoomActionForKey(input) {
    if (input.type !== 'keyDown' || input.alt || !(input.control || input.meta))
        return null;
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
function nextZoomLevel(level, action) {
    if (action === 'reset')
        return 0;
    const next = level + (action === 'in' ? exports.ZOOM_STEP : -exports.ZOOM_STEP);
    return Math.min(exports.ZOOM_MAX, Math.max(exports.ZOOM_MIN, next));
}
//# sourceMappingURL=zoom.js.map