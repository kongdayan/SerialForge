import { SegmentWriter, recoverSegmentedCapture, writeAll } from '../core/recording/SegmentedCapture';
let writer: SegmentWriter | undefined;
let events: FileSystemSyncAccessHandle | undefined;
let eventOffset = 0;
let lastFlush = 0;
let chain = Promise.resolve();
let failed = false;
const encoder = new TextEncoder();
async function create(dir: FileSystemDirectoryHandle, name: string) {
  return (await dir.getFileHandle(name, { create: true })).createSyncAccessHandle();
}
async function store(dir: FileSystemDirectoryHandle, name: string, content: string) {
  const file = await create(dir, name);
  try {
    writeAll(file, encoder.encode(content), 0);
    file.flush();
  } finally {
    file.close();
  }
}
function closeFiles() {
  try {
    writer?.close();
  } finally {
    try {
      events?.flush();
    } finally {
      events?.close();
      events = undefined;
    }
  }
}
async function handle(data: { id?: string; manifest?: string; bytes?: Uint8Array<ArrayBuffer> }) {
  if (failed) return;
  if (data.id) {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(data.id, { create: true });
    const segments = await dir.getDirectoryHandle('segments', { create: true });
    const index = await dir.getDirectoryHandle('index', { create: true });
    const meta = JSON.parse(data.manifest!);
    await store(
      dir,
      'manifest.json',
      JSON.stringify({ ...meta, version: 1, created: new Date().toISOString() }),
    );
    await store(dir, 'profile.json', JSON.stringify(meta.profile));
    events = await create(dir, 'events.jsonl');
    writer = new SegmentWriter((name) => create(name.endsWith('.idx') ? index : segments, name));
    self.postMessage({ ready: true });
  } else if (data.bytes) {
    await writer!.append(data.bytes);
    if (data.bytes[4]! >= 2) {
      const { payload, ...event } = recoverSegmentedCapture(data.bytes)[0]!;
      const line = encoder.encode(
        JSON.stringify({ ...event, text: new TextDecoder().decode(payload) }) + '\n',
      );
      writeAll(events!, line, eventOffset);
      eventOffset += line.length;
    }
    if (performance.now() - lastFlush >= 1000) {
      writer!.flush();
      events!.flush();
      lastFlush = performance.now();
    }
    self.postMessage({ consumed: data.bytes.length });
  } else {
    closeFiles();
    self.postMessage({ closed: true });
  }
}
// Serialize async rotation and final close with writes from earlier messages.
self.onmessage = ({ data }) => {
  chain = chain
    .then(() => handle(data))
    .catch((error) => {
      failed = true;
      try {
        closeFiles();
      } catch {
        /* Preserve the original write error. */
      }
      self.postMessage({ error: String(error) });
    });
};
