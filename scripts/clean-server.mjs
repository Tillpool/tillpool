import { rm } from "node:fs/promises";

// TypeScript does not remove output for deleted sources or tests.
await rm(new URL("../build/", import.meta.url), { recursive: true, force: true });
