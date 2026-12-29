import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const cwd = join(root, 'tools/tailcat-wasm');
const go = (...args) => execFileSync('go', args, { cwd, encoding: 'utf8' }).trim();
const tags = go('run', './cmd/wasmtags');
const temp = mkdtempSync(join(tmpdir(), 'serialforge-'));
try {
  const wasm = join(temp, 'tailcat.wasm');
  execFileSync('go', ['build', '-tags', tags, '-ldflags=-s -w', '-o', wasm, '.'], {
    cwd,
    env: { ...process.env, GOOS: 'js', GOARCH: 'wasm' },
    stdio: 'inherit',
  });
  const dir = join(root, 'public/tailcat');
  mkdirSync(dir, { recursive: true });
  const output = join(dir, 'tailcat.wasm.gz');
  writeFileSync(output, gzipSync(readFileSync(wasm), { level: 9 }));
  const bytes = readFileSync(output);
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b || bytes.length >= 12 * 1024 * 1024)
    throw new Error('Invalid compressed Tailcat WASM');
  const vendor = join(root, 'src/workers/vendor');
  mkdirSync(vendor, { recursive: true });
  const goroot = go('env', 'GOROOT');
  const runtime = join(vendor, 'wasm_exec.js');
  copyFileSync(join(goroot, 'lib/wasm/wasm_exec.js'), runtime);
  // Toolchain downloads live in the read-only Go module cache.
  chmodSync(runtime, 0o644);
  copyFileSync(join(goroot, 'LICENSE'), join(vendor, 'LICENSE'));
  chmodSync(join(vendor, 'LICENSE'), 0o644);
  console.log('tailcat.wasm.gz', bytes.length, 'bytes');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
