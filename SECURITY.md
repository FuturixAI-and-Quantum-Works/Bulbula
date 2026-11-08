# Security policy

Bulbula holds provider API keys and places phone calls that cost money, so we take reports
seriously and fix them first.

## Reporting a vulnerability

**Please do not open a public issue, discussion or pull request for a security problem.**

Report it privately through GitHub instead:

1. Open the repository's [Security tab](https://github.com/FuturixAI-and-Quantum-Works/Bulbula/security).
2. Choose **Report a vulnerability**.
3. Describe the problem, the version or commit you tested, and the steps to reproduce it.

We aim to acknowledge a report within three working days and to keep you updated until it is
fixed. Once a fix is released, we publish an advisory and credit you, unless you prefer not to
be named.

## Supported versions

Fixes land on `main` and in the next published image. Run the latest image to get them.

## In scope

Anything that lets someone do what they should not, for example:

- Reading or using another workspace's data, calls or provider keys.
- Decrypting stored provider keys without `CREDENTIAL_ENCRYPTION_KEY`.
- Getting the engine to accept a forged carrier webhook, open a call's audio stream, or place a
  call without `ENGINE_INTERNAL_TOKEN`.
- Making an agent tool, knowledge source or webhook reach a private network address while
  `OUTBOUND_ALLOW_PRIVATE_NETWORKS` is off.
- Secrets or API keys written to logs.

## Hardening your install

- Back up `CREDENTIAL_ENCRYPTION_KEY` somewhere other than the server, and never commit `.env`.
- Serve Bulbula over HTTPS only. Carriers and browsers need it anyway.
- Keep `ENGINE_INTERNAL_TOKEN` set. The engine's `POST /calls` route places calls on your
  carrier account.
- Exotel cannot sign its webhooks, so its secret travels in the callback URL and can appear in
  access logs. Treat those logs as sensitive.
