import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Small JSON files, readable by the owner only. Written to a temp file first, so a crash can't truncate them.
export function createStore(dir) {
  const path = (name) => join(dir, `${name}.json`);
  return {
    async read(name) {
      try {
        return JSON.parse(await readFile(path(name), 'utf8'));
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
    async write(name, value) {
      await mkdir(dir, { recursive: true });
      const temp = `${path(name)}.${process.pid}.tmp`;
      await writeFile(temp, JSON.stringify(value), { mode: 0o600 });
      await rename(temp, path(name));
    },
    async remove(name) {
      await rm(path(name), { force: true });
    },
  };
}
