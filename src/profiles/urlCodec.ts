import { openThingSchema, type OpenThingProfile } from './schema/openThingSchema';
import { RxRules } from '../core/protocol/matcher/RxRules';

const compressed = 32768,
  expanded = 131072;
export function cleanProfile(input: unknown) {
  // Schema allow-list discards all runtime data, drafts and field values, retaining secret flags.
  const profile = openThingSchema.parse(input);
  new RxRules([...profile.attributes, ...profile.actions]);
  return profile;
}
export function parseProfile(json: string) {
  if (json.length > expanded || new TextEncoder().encode(json).length > expanded)
    throw Error('Profile 超过 128 KiB');
  return cleanProfile(JSON.parse(json));
}
async function transform(data: Uint8Array<ArrayBuffer>, inflate: boolean) {
  const limit = inflate ? expanded : compressed;
  const stream = inflate ? new DecompressionStream('deflate-raw') : new CompressionStream('deflate-raw');
  const reader = new Blob([data]).stream().pipeThrough(stream).getReader();
  const output = new Uint8Array(limit);
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return output.slice(0, size);
    if (size + value.length > limit) {
      await reader.cancel();
      throw Error(inflate ? 'Profile 解压超过 128 KiB' : 'Profile 压缩超过 32 KiB');
    }
    output.set(value, size);
    size += value.length;
  }
}
export async function encodeProfileHash(profile: OpenThingProfile) {
  const data = new TextEncoder().encode(JSON.stringify(cleanProfile(profile)));
  if (data.length > expanded) throw Error('Profile 超过 128 KiB');
  const bytes = await transform(data, false);
  return (
    '#profile=' +
    btoa(String.fromCharCode(...bytes))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replaceAll('=', '')
  );
}
export async function decodeProfileHash(hash: string) {
  if (hash.length > 9 + Math.ceil((compressed * 4) / 3) || !/^#profile=[A-Za-z0-9_-]+$/.test(hash))
    throw Error('Profile 链接无效或超过 32 KiB');
  const bytes = Uint8Array.from(atob(hash.slice(9).replaceAll('-', '+').replaceAll('_', '/')), (s) =>
    s.charCodeAt(0),
  );
  if (bytes.length > compressed) throw Error('Profile 压缩超过 32 KiB');
  return parseProfile(new TextDecoder('utf-8', { fatal: true }).decode(await transform(bytes, true)));
}
