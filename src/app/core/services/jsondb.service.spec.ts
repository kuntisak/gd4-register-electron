import { ElectronJSONFileAdapter } from './jsondb.service';

function fakeFs(initial: Record<string, string> = {}) {
  const files: Record<string, string> = { ...initial };
  return {
    files,
    existsSync: (f: string) => f in files,
    readFileSync: (f: string) => files[f],
    writeFileSync: vi.fn((f: string, d: string) => { files[f] = d; }),
    renameSync: vi.fn((a: string, b: string) => { files[b] = files[a]; delete files[a]; }),
    copyFileSync: vi.fn((a: string, b: string) => { files[b] = files[a]; }),
  };
}

describe('ElectronJSONFileAdapter', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('writes through a temp file that is renamed over the target', async () => {
    const fs = fakeFs();
    await new ElectronJSONFileAdapter('s.json', fs).write({ a: 1 });
    expect(fs.writeFileSync.mock.calls[0][0]).toBe('s.json.tmp');
    expect(fs.renameSync).toHaveBeenCalledWith('s.json.tmp', 's.json');
    expect(JSON.parse(fs.files['s.json'])).toEqual({ a: 1 });
    expect('s.json.tmp' in fs.files).toBe(false);
  });

  it('reads a file that starts with a BOM', async () => {
    const fs = fakeFs({ 's.json': '﻿{"a":2}' });
    expect(await new ElectronJSONFileAdapter('s.json', fs).read()).toEqual({ a: 2 });
  });

  it('keeps a corrupted file as .bad and reads as empty', async () => {
    const fs = fakeFs({ 's.json': '{"a":' });
    expect(await new ElectronJSONFileAdapter('s.json', fs).read()).toBeNull();
    expect(fs.files['s.json.bad']).toBe('{"a":');
  });

  it('strict mode still throws on a failed write', async () => {
    const fs = fakeFs();
    fs.writeFileSync.mockImplementation(() => { throw new Error('disk full'); });
    await expect(new ElectronJSONFileAdapter('s.json', fs, true).write({})).rejects.toThrow('disk full');
  });
});
