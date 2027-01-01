// Build-time only. Workers receive one inert expression, never a module loader.
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export async function compileBackend(directory) {
  const root = resolve(directory);
  let config;
  try { config = JSON.parse(await readFile(resolve(root, 'bundle.json'), 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return (await readFile(resolve(root, 'backend.js'), 'utf8')).trim();
  }
  const { entry, alias = {}, inject = [] } = config;
  function local(path) {
    if (typeof path !== 'string' || !/^[\w-]+(?:\/[\w-]+)*\.m?js$/.test(path)) throw Error('Invalid bundle path');
    return resolve(root, path);
  }
  if (Object.keys(config).some(k => !['entry','alias','inject'].includes(k)) || !Array.isArray(inject) ||
      !alias || typeof alias !== 'object' || Array.isArray(alias)) throw Error('Invalid bundle options');
  const result = await build({
    entryPoints: [local(entry)], alias: Object.fromEntries(Object.entries(alias).map(([name,path]) => [name,local(path)])),
    inject: inject.map(local), bundle: true, write: false, platform: 'browser', mainFields: ['module', 'browser', 'main'], target: 'es2022', format: 'iife',
    globalName: 'backend', minify: true, legalComments: 'inline', logLevel: 'silent',
    logOverride: { 'unsupported-require-call': 'error', 'unsupported-dynamic-import': 'error' },
    define: { global: 'globalThis' },
  });
  return '(() => {\n' + result.outputFiles[0].text + '\nreturn backend.default; })()';
}
