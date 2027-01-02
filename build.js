#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { defineImConnector, defineGitConnector, encodeBundle, filename, registry } from './index.js';
import { execFileSync } from 'node:child_process';
import { connect } from './bridge.js';

const string = { type: 'string' };
const { values, positionals: [command, input, ...extra] } = parseArgs({ allowPositionals: true,
  options: { out: string, name: string, version: string, 'base-url': string } });
if (!['build', 'validate', 'registry'].includes(command) || extra.length) {
  throw Error('Usage: orbit-plugin validate|build [plugin-directory] [--out dist] or registry [dist] --name NAME --version VERSION [--base-url HTTPS_URL]');
}

async function compile(directory) {
  const read = file => readFile(join(directory, file), 'utf8');
  const { frontend, git, api, type = 'connector', ...manifest } = JSON.parse(await read('plugin.json'));
  if (api !== 3 || type !== 'connector' || Object.keys(manifest).some(k => !['id', 'name', 'nameI18n', 'version', 'description', 'descriptionI18n', 'icon', 'origin', 'capabilities'].includes(k)))
    throw Error('Unsupported plugin manifest in ' + directory);
  if (git && (manifest.capabilities || Object.keys(git).some(k => !['noun', 'reviewPath', 'webOrigin', 'replies',
    'artifact', 'layout', 'issuePath', 'preserveCase', 'workbench', 'features', 'authentication'].includes(k)))) throw Error('Invalid Git metadata');
  if (frontend && Object.keys(frontend).some(k => !['settings', 'size'].includes(k))) throw Error('Invalid frontend metadata');
  if (frontend && !/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\.html$/.test(frontend.settings)) throw Error('Invalid settings path');
  const handlers = await read('backend.js');
  execFileSync(process.execPath, ['--check', '--input-type=module'], { input: handlers, stdio: ['pipe', 'ignore', 'pipe'] });
  const ui = frontend ? { size: frontend.size, html: '<script>window.orbit=(' + connect.toString() + ')()</script>' + await read(frontend.settings) } : {};
  const options = { ...manifest, ...ui, handlers };
  const plugin = git ? defineGitConnector({ ...options, ...git, skill: await read('SKILL.md') }) : defineImConnector(options);
  return [filename(plugin), encodeBundle(plugin)];
}

if (command === 'registry') {
  const dir = input ?? 'dist';
  const files = (await readdir(dir)).filter(name => name.endsWith('.orbit')).sort();
  if (!files.length) throw Error('No .orbit archives found');
  const index = registry(await Promise.all(files.map(name => readFile(join(dir, name)))),
    { name: values.name, version: values.version, baseUrl: values['base-url'] });
  const checksums = index.plugins.map((item, i) => {
    if (filename(item) !== files[i]) throw Error('Unexpected archive filename ' + files[i]);
    return item.distribution.sha256 + '  ' + files[i];
  });
  const json = JSON.stringify(index, null, 2) + '\n';
  checksums.push(createHash('sha256').update(json).digest('hex') + '  registry.json');
  await writeFile(join(dir, 'registry.json'), json);
  await writeFile(join(dir, 'checksums.txt'), checksums.join('\n') + '\n');
} else {
  const dir = input ?? 'plugins';
  const entries = await readdir(dir, { withFileTypes: true });
  const dirs = entries.some(row => row.name === 'plugin.json') ? [dir]
    : entries.filter(row => row.isDirectory() && !row.name.startsWith('.')).map(row => join(dir, row.name)).sort();
  if (!dirs.length) throw Error('No plugins found in ' + dir);
  const builds = await Promise.all(dirs.map(compile));
  registry(builds.map(([, bytes]) => bytes), { name: 'Validation', version: 'local' });
  if (command === 'build') {
    const out = values.out ?? 'dist';
    await mkdir(out, { recursive: true });
    for (const [file, bytes] of builds) await writeFile(join(out, file), bytes);
  }
  console.log(command + ': ' + builds.map(([file]) => file).join(', '));
}
