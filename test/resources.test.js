import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, chmod, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { zipSync } from 'fflate';
import { defineImConnector, encodeBundle, decodeBundle, registry } from '../index.js';
import { validResources, provisionTool } from '../resources.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const target = process.platform + '-' + process.arch;
const binary = Buffer.from('verified');
const archive = zipSync({ [process.platform === 'win32' ? 'example.exe' : 'example']: binary });
const asset = { url: 'https://example.org/tool.zip', format: 'zip', sha256: hash(archive), binarySha256: hash(binary) };
const tool = { binary: 'example', version: '1.0.0', targets: { [target]: asset }, env: { EXAMPLE_CLI_HOME: '$profile' } };
const manifest = { id:'orbit-example', name:'Example', version:'1.0.0', capabilities:['message.send'],
  origin:'https://api.example.org', html:'<p>Test</p>', handlers:'({})', resources:{ tool } };

test('only the archive contains a constrained tool recipe', () => {
  const bundle = encodeBundle(defineImConnector(manifest));
  assert.deepEqual(decodeBundle(bundle).resources, { tool });
  assert.equal(registry([bundle], { name:'Example', version:'2' }).plugins[0].resources, undefined);
  for (const override of [{ binary:'../bad' }, { installer:'run.sh' }, { env:{ PATH:'1' } },
    { targets:{ [target]:{ ...asset, url:'http://example.org' } } },
    { targets:{ [target]:{ ...asset, binarySha256:'' } } }])
    assert.throws(() => defineImConnector({ ...manifest, resources:{ tool:{ ...tool,...override } } }), /resources/);
  for (const domains of [['example.com'], ['org'], ['.example.org']])
    assert.equal(validResources({ domains, headers:['test'] }, manifest.origin), false);
  assert.equal(validResources({ domains:['example.org'], headers:['host'] }, manifest.origin), false);
  assert.equal(validResources({ domains:['example.org'], headers:['client-id'] }, manifest.origin), true);
});

test('cache repair, bounded redirects, cancellation and upgrade rollback', async t => {
  const root = await mkdtemp(join(tmpdir(), 'tools-'));
  t.after(() => rm(root, { recursive:true, force:true }));
  let calls = 0;
  const request = async (url, options) => {
    assert.equal(options.redirect, 'manual');
    assert.equal(options.credentials, 'omit');
    calls++;
    return new Response(archive);
  };
  const path = await provisionTool(tool, root, request);
  assert.equal(await provisionTool(tool, root, request), path);
  assert.equal(calls, 1);
  await chmod(path, 0o700);
  await writeFile(path, 'tampered');
  await chmod(path, 0o500);
  await provisionTool(tool, root, request);
  assert.equal(calls, 2);
  const upgrade = { ...tool, version:'2.0.0' };
  await assert.rejects(provisionTool(upgrade, root, () => new Response('wrong')), /archive checksum/);
  await assert.rejects(provisionTool(upgrade, root, () => Response.redirect('http://other.example.org/')), /Unsafe/);
  await assert.rejects(provisionTool({ ...upgrade, targets:{ [target]:{ ...asset, binarySha256:hash('bad') } } }, root, request), /executable checksum/);
  await assert.rejects(provisionTool(upgrade, root, request, AbortSignal.abort()), /abort/i);
  assert.deepEqual(await readFile(path), binary);
  assert.notEqual(await provisionTool(upgrade, root, request), path);
});

test('socket access is a separate reviewed resource for declared listeners', () => {
  const resources = { socketDomains:['example.org'] };
  assert.throws(() => defineImConnector({ ...manifest,resources }), /resources/);
  const plugin = defineImConnector({ ...manifest, capabilities:['message.listen'],resources });
  const bytes = encodeBundle(plugin);
  assert.deepEqual(decodeBundle(bytes).resources,resources);
  assert.equal(registry([bytes],{name:'Example',version:'2'}).plugins[0].resources,undefined);
  assert.throws(() => encodeBundle({ ...plugin, capabilities:['message.send'] }), /resources/);
});
