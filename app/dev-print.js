"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEV_PRINT_KEEP = void 0;
exports.printsToPdf = printsToPdf;
exports.devPrintName = devPrintName;
exports.saveDevPrint = saveDevPrint;
/**
 * Development only: "printing" saves the PDF in <project>/dev-prints instead of sending it to a printer.
 * An installed or portable program never does this (its PDFs hold patient data and are deleted).
 */
const fs = require("fs");
const path = require("path");
/** The PDFs can hold patient data: only the newest ones are kept. */
exports.DEV_PRINT_KEEP = 50;
/** True when prints go to PDF files. GD4_DEV_PRINT=printer sends them to the real printer in development too. */
function printsToPdf(isPackaged, env) {
    var _a;
    return !isPackaged && ((_a = env['GD4_DEV_PRINT']) !== null && _a !== void 0 ? _a : '').trim().toLowerCase() !== 'printer';
}
/** e.g. "20261224-153012-042-guide.pdf": sorts by time. */
function devPrintName(kind, now) {
    const p = (n, l = 2) => String(n).padStart(l, '0');
    const at = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}-${p(now.getMilliseconds(), 3)}`;
    return `${at}-${kind === 'guide' || kind === 'sticker' ? kind : 'print'}.pdf`;
}
/** Copies the PDF into `dir`, drops the oldest copies over the limit, and returns the new file's path. */
function saveDevPrint(pdfPath_1, dir_1, kind_1) {
    return __awaiter(this, arguments, void 0, function* (pdfPath, dir, kind, now = new Date()) {
        yield fs.promises.mkdir(dir, { recursive: true });
        const target = path.join(dir, devPrintName(kind, now));
        yield fs.promises.copyFile(pdfPath, target);
        const ours = (yield fs.promises.readdir(dir)).filter(f => /^\d{8}-\d{6}-\d{3}-(guide|sticker|print)\.pdf$/.test(f)).sort();
        for (const old of ours.slice(0, -exports.DEV_PRINT_KEEP))
            yield fs.promises.unlink(path.join(dir, old)).catch(() => { });
        return target;
    });
}
//# sourceMappingURL=dev-print.js.map