import { mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ image: vi.fn(), start: vi.fn() }));
vi.mock('../src/utils/darwin-libproc.js', () => ({ darwinReadExecutableImage: mocks.image }));
vi.mock('../src/utils/process-identity.js', () => ({ readProcessStartIdentity: mocks.start }));
import { probeRunningCodex, probeCodexProcessTree } from '../src/services/codex-session-upgrade.js';

let directory: string;
let pid = 900000;
beforeEach(() => {
  directory = realpathSync(mkdtempSync(join(tmpdir(), 'codex-image-')));
  mocks.image.mockReset(); mocks.start.mockReset().mockReturnValue(new Date(Date.now() + 2000).toString());
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

describe.skipIf(process.platform !== 'darwin')('running Codex mapped image', () => {
  function fixture(name = 'codex') {
    const path = join(directory, name);
    writeFileSync(path, '#!/bin/sh\nprintf "codex-cli 0.172.0\\n"\n', { mode: 0o755 });
    const stat = statSync(path, { bigint: true });
    const row = { pid: ++pid, ppid: 1, command: join(directory, 'missing-proxy-entry') };
    const image = { pid: row.pid, path, dev: String(stat.dev), ino: String(stat.ino), procStart: '123.000001' };
    mocks.image.mockReturnValue(image);
    return { path, row, image };
  }
  it('uses the mapped executable rather than ps comm and preserves native sibling identity', async () => {
    const { path, row } = fixture();
    const result = await probeRunningCodex(row);
    expect(result.path).toBe(path);
    expect(result.version).toBe('0.172.0');
  });
  it('accepts a renamed native image that identifies itself as Codex', async () => {
    const { path, row } = fixture('custom-native');
    expect((await probeRunningCodex(row)).path).toBe(path);
  });
  it.each(['ancestor', 'unrelated', 'alone', 'upgrade'])('handles stable dispatcher %s conservatively', async mode => {
    const { path, row, image } = fixture();
    const parent = { pid: ++pid, ppid: 1, command: '/shim/codex' };
    const dispatcher = join(directory, 'generic-dispatcher');
    writeFileSync(dispatcher, '#!/bin/sh\nexit 126\n', { mode: 0o755 });
    const stat = statSync(dispatcher, { bigint: true });
    mocks.image.mockImplementation((id: number) => id === parent.pid
      ? { ...image, pid: parent.pid, path: dispatcher, dev: String(stat.dev), ino: String(stat.ino) } : image);
    const tree = [parent, ...(mode === 'alone' ? [] : [{ ...row, ppid: mode === 'unrelated' ? 1 : parent.pid, command: path }])];
    const result = probeCodexProcessTree(tree, mode !== 'upgrade');
    if (mode === 'ancestor') expect((await result).map(item => item.pid)).toEqual([row.pid]);
    else await expect(result).rejects.toThrow(mode === 'upgrade' ? 'is a launcher' : 'no verified native descendant');
  });
  it('refuses unavailable kernel evidence', async () => {
    const { row } = fixture(); mocks.image.mockReturnValue(undefined);
    await expect(probeRunningCodex(row)).rejects.toThrow('image is unavailable');
  });
  it('refuses a replaced on-disk inode before probing', async () => {
    const { row, image } = fixture(); mocks.image.mockReturnValue({ ...image, ino: '1' });
    await expect(probeRunningCodex(row)).rejects.toThrow('image was replaced');
  });
  it.each(['procStart', 'ino', 'path'])('refuses changed %s during inspection', async field => {
    const { row, image } = fixture();
    mocks.image.mockReturnValueOnce(image).mockReturnValue({ ...image, [field]: 'changed' });
    await expect(probeRunningCodex(row)).rejects.toThrow('changed during inspection');
  });
});
