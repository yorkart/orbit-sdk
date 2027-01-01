import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, lstat } from 'node:fs/promises';
import { join } from 'node:path';

export class CommandError extends Error {
  constructor(status, code, message) {
    super(message);
    this.info = { kind: 'command', status, code, message };
  }
}
export function command(policy, { kind, command, args, ...extra }, signal) {
  if (Object.keys(extra).length || kind !== 'process:exec' || !Array.isArray(args) || args.length > 128 ||
      !args.every(v => typeof v === 'string') || !validArgs(args) || Buffer.byteLength(JSON.stringify(args)) > 131072) throw Error();
  for (const rule of policy.rules) {
    if (command !== rule.command || !matches(rule.args, args)) continue;
    if (!rule.path) throw unavailable();
    if (rule.granted) return runProgram(rule.path, args, signal, policy.env);
  }
  throw new CommandError(403, 'plugin_command_denied', 'Command not authorized. Review permissions in Settings → Plugins.');
}
function validArgs(values) {
    return values.every((value)=>value.length <= 8192 && !/[\uD800-\uDFFF]/u.test(value) && !value.includes('\0'));
}
function matches(rule, values) {
    const prefix = rule.at(-1) === '*';
    const count = rule.length - Number(prefix);
    if (prefix ? values.length < count : values.length !== count) return false;
    for(let i = 0; i < count; i++)if (rule[i] !== values[i]) return false;
    return true;
}
function unavailable() {
    return new CommandError(422, 'plugin_command_missing', 'Command unavailable. Check installation and PATH for the Orbit Server user.');
}
const failure = ()=>new CommandError(422, 'plugin_command_failed', 'Command failed. Verify the tool is installed and sign in as the Orbit Server user.');
let running = 0;
function parseOutput(bytes) {
    return JSON.parse(new TextDecoder('utf-8', {
        fatal: true
    }).decode(bytes), (key, value)=>{
        if (/^(?:authorization|password|passphrase|secret|client[_-]?secret|api[_-]?key|private[_-]?key|(?:(?:access|refresh|id|auth|private)[_-]?)?token)$/iu.test(key)) throw new CommandError(422, 'plugin_command_sensitive', 'Command output contains credential fields. Select only the required data.');
        return value;
    });
}
export async function runProgram(file, values, signal, env) {
    signal.throwIfAborted();
    if (running >= 8) throw new CommandError(429, 'plugin_command_busy', 'Too many connector commands. Retry later.');
    running++;
    try {
        const stop = AbortSignal.any([
            signal,
            AbortSignal.timeout(10000)
        ]);
        return await new Promise((resolve, reject)=>{
            const child = spawn(file, values, {
                shell: false,
                cwd: '/',
                env,
                stdio: [
                    'ignore',
                    'pipe',
                    'pipe'
                ]
            });
            let bytes = 0, errors = 0;
            const chunks = [];
            let stopped;
            const terminate = (reason)=>{
                if (stopped) return;
                stopped = reason;
                if (child.pid) {
                    child.kill('SIGKILL');
                }
                child.stdout.destroy();
                child.stderr.destroy();
            };
            const cancel = ()=>terminate(new CommandError(504, 'plugin_command_timeout', 'Connector command cancelled or timed out'));
            const overflow = ()=>terminate(new CommandError(422, 'plugin_command_output', 'Connector output too large'));
            stop.addEventListener('abort', cancel, {
                once: true
            });
            child.stdout.on('data', (chunk)=>{
                if ((bytes += chunk.length) > 2 * 1024 * 1024) overflow();
                else chunks.push(chunk);
            });
            child.stderr.on('data', (chunk)=>{
                if ((errors += chunk.length) > 65536) overflow();
            });
            child.stdout.on('error', ()=>terminate(failure()));
            child.stderr.on('error', ()=>terminate(failure()));
            child.on('error', (error)=>terminate(error.code === 'ENOENT' ? unavailable() : failure()));
            child.once('close', (code)=>{
                stop.removeEventListener('abort', cancel);
                if (stopped || code !== 0) return reject(stopped ?? failure());
                try {
                    resolve(parseOutput(Buffer.concat(chunks)));
                } catch (error) {
                    reject(error instanceof CommandError ? error : new CommandError(422, 'plugin_command_json', 'Expected JSON output. Check the command and Server login.'));
                }
            });
        });
    } catch (error) {
        if (error instanceof CommandError) throw error;
        throw failure();
    } finally{
        running--;
    }
}


// Only an approved package can receive a managed tool. The executable and profile
// are selected outside the handler and never exposed to its JS realm.
export async function tool({ file, env, cwd }, { args, input, download }, signal) {
  const dir = download ? await mkdtemp(join(cwd, 'download-')) : cwd;
  try {
    const result = await new Promise((resolve, reject) => {
      const child = spawn(file, args, { cwd: dir, env: { ...env, NODE_NO_WARNINGS: '1' }, signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]), killSignal: 'SIGKILL' });
      let output = '', diagnostic = '';
      child.stdin.on('error', () => {});
      child.stdin.end(input);
      child.stdout.setEncoding('utf8').on('data', chunk => {
        output += chunk;
        if (output.length > 4194304) child.kill('SIGKILL');
      });
      child.stderr.setEncoding('utf8').on('data', chunk => { diagnostic = (diagnostic + chunk).slice(0, 8192); });
      child.once('error', reject);
      child.once('close', code => resolve({ output, diagnostic, ok: code === 0 }));
    });
    if (!download || !result.ok) return result;
    const entries = await readdir(dir, { withFileTypes: true });
    if (entries.length !== 1 || !entries[0].isFile()) throw Error();
    const path = join(dir, entries[0].name);
    const stat = await lstat(path);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 5242880) throw Error();
    return { ok: true, bytes: (await readFile(path, { signal })).toString('base64') };
  } finally {
    if (download) await rm(dir, { recursive: true, force: true });
  }
}

export async function* watch({ file, env, cwd }, { args, ready }, signal) {
  const child = spawn(file, args, { cwd, env, signal, killSignal: 'SIGKILL' });
  const stop = () => child.kill('SIGKILL');
  const timeout = setTimeout(stop, 45000);
  let started = false, pending = '', message = '';
  child.once('error', stop);
  child.stdin.on('error', stop);
  child.stderr.setEncoding('utf8').on('data', chunk => {
    if (started) return;
    pending += chunk;
    const lines = pending.split('\n');
    pending = lines.pop().slice(-8192);
    if (lines.some(line => line.startsWith(ready))) {
      clearTimeout(timeout);
      started = true;
      notify(true);
    }
  });
  let notify;
  const readySignal = new Promise(resolve => { notify = resolve; });
  child.once('close', () => notify(false));
  try {
    if (!await readySignal) throw Error();
    yield { ready: true };
    for await (const chunk of child.stdout.setEncoding('utf8')) {
      message += chunk;
      let i;
      while ((i = message.indexOf('\n')) !== -1) {
        const line = message.slice(0, i);
        message = message.slice(i + 1);
        if (line.length > 1048576) throw Error();
        if (line.trim()) yield { event: JSON.parse(line) };
      }
      if (message.length > 1048576) throw Error();
    }
    throw Error();
  } finally { clearTimeout(timeout); stop(); }
}
