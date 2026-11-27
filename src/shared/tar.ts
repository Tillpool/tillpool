import { check } from "./validation.js";

/** POSIX ustar regular files, restricted relative paths, deterministic metadata. */
export function tarHeader(name: string, size: number): Uint8Array<ArrayBuffer> {
  check(
    /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,99}$/.test(name) &&
      !name.split("/").some((part) => part === ".." || part === "" || part === "."),
    "Invalid archive filename.",
  );
  check(Number.isSafeInteger(size) && size >= 0, "Invalid archive member size.");
  const encoder = new TextEncoder(),
    header = new Uint8Array(512);
  const put = (offset: number, value: string) => header.set(encoder.encode(value), offset);
  const octal = size.toString(8);
  check(octal.length < 12, "Archive member is too large.");
  put(0, name);
  put(100, "0000600\0");
  put(108, "0000000\0");
  put(116, "0000000\0");
  put(124, octal.padStart(11, "0") + "\0");
  put(136, "00000000000\0");
  put(148, "        ");
  put(156, "0");
  put(257, "ustar\0");
  put(263, "00");
  put(
    148,
    header
      .reduce((sum, byte) => sum + byte, 0)
      .toString(8)
      .padStart(6, "0") + "\0 ",
  );
  return header;
}

export interface TarMember {
  name: string;
  size: number;
  content: AsyncIterable<Uint8Array>;
}

/** Checks declared lengths and keeps output bounded even if an adapter yields a large chunk. */
export async function* streamTarArchive(
  members: AsyncIterable<TarMember>,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const names = new Set<string>();
  for await (const member of members) {
    check(!names.has(member.name), "Duplicate archive filename.");
    names.add(member.name);
    yield tarHeader(member.name, member.size);
    let size = 0;
    for await (const bytes of member.content) {
      size += bytes.length;
      check(size <= member.size, `Archive member size mismatch: ${member.name}`);
      for (let offset = 0; offset < bytes.length; offset += 1024 * 1024)
        yield new Uint8Array(bytes.subarray(offset, offset + 1024 * 1024));
    }
    check(size === member.size, `Archive member size mismatch: ${member.name}`);
    yield new Uint8Array((512 - (size % 512)) % 512);
  }
  yield new Uint8Array(1024);
}
