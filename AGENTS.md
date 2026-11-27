# Working on Tillpool

Read [CONTRIBUTING.md](CONTRIBUTING.md) before changing the project. Use its
validation commands and keep tests on disposable synthetic records.

If `.local/AGENTS.md` or `.local/local-hosting.md` exists, read it before working
on an operator's configured site. These ignored local supplements hold that
checkout's addresses, service paths, maintenance authorization and release checks.
Keep such details out of tracked documentation.

Use [local hosting](docs/reference/local-hosting.md) for portable setup and
verification. When a configured site is part of the authorized task, build both
modes, integrate changes into its configured checkout and refresh the service.
Verify served HTML and entry assets as well as health and access rejection; a
commit or push alone does not update a running service. Documentation-only changes
need no restart when the served app already matches the current build.

Preserve household records, credentials, documents and private configuration.
Never run test writes or agent jobs against a real household. Report unresolved
validation or refresh failures clearly.
