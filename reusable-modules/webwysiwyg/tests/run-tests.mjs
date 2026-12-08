import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const editorPath = 'src/components/icreate';
const upstream = (await readdir(new URL('../' + editorPath + '/', import.meta.url)))
  .filter(name => name.endsWith('.test.mjs'))
  .map(name => editorPath + '/' + name);
const result = spawnSync(process.execPath, ['--test', ...upstream, 'tests/reference.test.mjs'], {
  cwd: root,
  env: { ...process.env, ICREATE_CANVAS_MODULE: '@napi-rs/canvas' },
  stdio: 'inherit',
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
