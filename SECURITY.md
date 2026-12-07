# Security Policy

The Avenx VS Code extension is covered by the security policy of the Avenx language server:
[Avenx-JS/language-server SECURITY.md](https://github.com/Avenx-JS/language-server/blob/main/SECURITY.md). It lists
the supported versions, what to expect after a report, and the threat model.

## Reporting a Vulnerability

**Please do not create a public GitHub issue for security vulnerabilities.**

Report them privately through **GitHub Security Advisories** (private vulnerability reporting) on this repository, or
on [Avenx-JS/language-server](https://github.com/Avenx-JS/language-server/security/advisories/new) when the
language server is involved.

Of particular interest for the extension are issues where opening an untrusted workspace leads to code execution, for
example through the save-time `avenx check` fallback or the project's `avenx-core`, both of which must stay off in
Restricted Mode.
