# Bulbula documentation

New here? Start with the [Quickstart](../README.md#-quickstart) in the main README.

## Self-hosting

- [Running Bulbula with Docker](./self-hosting/docker.md): the all-in-one image and Docker
  Compose, using your own Postgres or S3 bucket, scaling workers, backups and updates.
- [Exposing the engine to carriers](./self-hosting/tunnels.md): tunnels for local work,
  `PUBLIC_URL`, and the console settings for Twilio, Plivo and Telnyx.
- [Deploying to a single server](./deployment/single-server.md): Compose behind a Cloudflare
  tunnel, with day-to-day operations.
- [Configuration](./configuration.md): every environment variable, which app reads it, and its
  default.

## Contributing

- [CONTRIBUTING.md](../CONTRIBUTING.md): development setup, the checks a pull request must pass,
  and a step-by-step guide to adding a provider.
- [AGENTS.md](../AGENTS.md): the code conventions review and lint enforce.

## Design notes

Proposals and working notes for larger changes. They describe plans, not shipped behaviour.

- [Generic SIP trunks](./design/generic-sip.md)
- [Provider expansion](./design/provider-expansion.md)
