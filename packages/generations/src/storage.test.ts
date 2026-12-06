import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertSafeKey, createLocalStorage } from './storage.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'avp-storage-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('local storage', () => {
  it('stores, reads and deletes bytes under nested keys', async () => {
    const storage = createLocalStorage(dir);
    await storage.put('uploads/u1/a.png', new Uint8Array([1, 2, 3]));
    expect([...(await storage.get('uploads/u1/a.png'))]).toEqual([1, 2, 3]);
    await storage.delete('uploads/u1/a.png');
    await expect(storage.get('uploads/u1/a.png')).rejects.toThrow();
  });

  it('overwrites atomically and leaves no temp files behind', async () => {
    const storage = createLocalStorage(dir);
    await storage.put('videos/u/v.mp4', new Uint8Array([1]));
    await storage.put('videos/u/v.mp4', new Uint8Array([2, 2]));
    expect([...(await storage.get('videos/u/v.mp4'))]).toEqual([2, 2]);
    expect(await readdir(path.join(dir, 'videos/u'))).toEqual(['v.mp4']);
  });

  it('deleting a missing key is not an error', async () => {
    await expect(createLocalStorage(dir).delete('uploads/none.png')).resolves.toBeUndefined();
  });

  it.each([
    '../escape.png',
    'uploads/../../escape.png',
    '/etc/passwd',
    'uploads//double.png',
    './dot.png',
    'uploads/./dot.png',
    '',
    'with space.png',
    'back\\slash.png',
  ])('rejects the unsafe key %j', async (key) => {
    expect(() => assertSafeKey(key)).toThrow('invalid storage key');
    const storage = createLocalStorage(dir);
    await expect(storage.put(key, new Uint8Array([1]))).rejects.toThrow('invalid storage key');
    await expect(storage.get(key)).rejects.toThrow('invalid storage key');
    await expect(storage.delete(key)).rejects.toThrow('invalid storage key');
  });
});
