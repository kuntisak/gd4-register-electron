/* SystemJS module definition */
declare const nodeModule: NodeModule;
interface NodeModule {
  id: string;
}
interface Window {
  process: any;
  require: any;
}

// Allow importing 'qrcode' package without types
declare module 'qrcode';
declare module 'qrcode/lib/browser';
