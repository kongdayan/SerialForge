import { useState } from 'react';
import { recoveredCapture } from '../../core/recording/SessionRecorder';
import { loadReplay, run, useBench } from '../../stores/workbench';

async function entries(dir: FileSystemDirectoryHandle) {
  const names: string[] = [];
  // DOM.AsyncIterable is not part of the baseline TS libraries.
  const directory = dir as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> };
  for await (const name of directory.keys()) names.push(name);
  return names.sort();
}
export function ArchiveBrowser() {
  const runtime = useBench((s) => s.runtime);
  const [files, setFiles] = useState<{ label: string; dir: FileSystemDirectoryHandle; name: string }[]>([]);
  const [selected, setSelected] = useState(0);
  const [loaded, setLoaded] = useState(false);
  if (!navigator.storage?.getDirectory) return null;
  async function scan() {
    const root = await navigator.storage.getDirectory();
    const list: typeof files = [];
    for (const id of await entries(root)) {
      if (!id.startsWith('serialforge-')) continue;
      const dir = await root.getDirectoryHandle(id);
      const segments = await dir.getDirectoryHandle('segments');
      for (const name of await entries(segments)) {
        if (!name.endsWith('.bin')) continue;
        list.push({ label: id.slice(12, 20) + ' / ' + name, dir, name });
      }
    }
    setFiles(list);
    setSelected(0);
    setLoaded(true);
  }
  async function read(save = false) {
    const { dir, name } = files[selected]!;
    const segments = await dir.getDirectoryHandle('segments');
    const file = await (await segments.getFileHandle(name)).getFile();
    if (save) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      return;
    }
    const meta = await (await dir.getFileHandle('manifest.json')).getFile();
    const { profile, mode } = JSON.parse(await meta.text());
    const capture = recoveredCapture(new Uint8Array(await file.arrayBuffer()), profile, mode);
    if (runtime === useBench.getState().runtime) loadReplay(capture);
  }
  return (
    <fieldset className="grid gap-2" disabled={runtime.state !== 'disconnected'}>
      <button onClick={() => run(scan)}>查找 OPFS 录制分段</button>
      {loaded &&
        (!files.length ? (
          <small>未发现分段</small>
        ) : (
          <>
            <select aria-label="录制分段" value={selected} onChange={(e) => setSelected(+e.target.value)}>
              {files.map(({ label }, i) => (
                <option key={i} value={i}>
                  {label}
                </option>
              ))}
            </select>
            <div className="row">
              <button onClick={() => run(() => read())}>恢复并载入</button>
              <button onClick={() => run(() => read(true))}>导出 .bin</button>
            </div>
          </>
        ))}
    </fieldset>
  );
}
