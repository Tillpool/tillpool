# Historical build-glob mitigation

On 2026-11-18 GitHub withdrew the [picomatch advisory](https://github.com/advisories/GHSA-fc5q-39xc-vjpf).
Tillpool uses trusted repository build globs. Household records do not supply build patterns.
The November 25 dependency refresh retires the local parser patch and its advisory exception.
The full-tree audit now fails for any reported advisory. The [testing matrix](testing-matrix.md)
and Git history retain the original investigation.
