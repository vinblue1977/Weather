# Weather

An iPhone-first weather app (a PWA you add to the Home Screen) for US cities:

- Forecast for the next days, with wind, rain and snow
- A radar map with rain, snow and wind layers
- A list of cities you choose
- Push notifications for severe weather (National Weather Service alerts)

Built on serverless AWS (CDK in Python, DynamoDB, Lambda, S3 and CloudFront) with a Preact frontend.
Every AWS resource carries the same set of tags (see `infra/tags.py`).

## Status

Bootstrapped; the severe-weather alert poller, push and API backend are built (the first deploy is a manual step, see below). The approved design mock is in [`docs/design/mock/`](docs/design/mock/) (dark, Outfit font) and the
implementation plan is in [`docs/PLAN.md`](docs/PLAN.md).

Deploys: merges to `main` deploy to AWS from GitHub Actions (OIDC); one-time setup in [`docs/deploy.md`](docs/deploy.md).

## License

MIT
