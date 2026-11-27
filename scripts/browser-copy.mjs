import { cp, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const source = resolve(process.argv[2] ?? "dist/static");
const destination = resolve(process.argv[3] ?? "dist/web/local");
await mkdir(destination, { recursive: true });
await cp(source, destination, { recursive: true });
