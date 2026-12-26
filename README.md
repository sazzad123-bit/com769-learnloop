# LearnLoop

COM769 Coursework 2, Ulster University. A vertical feed of short science explainers with automatic captions, caption translation on demand and search by spoken words.

**Stack:** Azure Functions on Flex Consumption (Node 20) for the web app, the API and the caption worker; Cosmos DB; Blob Storage; a Storage queue; Azure AI Speech and Translator (F0). Region: Switzerland North.

| Folder | Purpose |
|---|---|
| `web/` | Function app that serves the HTML pages and the `/api` routes |
| `worker/` | Function app with the queue-triggered caption worker |
| `scripts/` | Environment settings and the NASA seed script |
| `tests/` | Jest tests |
| `load/` | k6 load tests |

Video clips come from the NASA Image and Video Library. NASA does not endorse this app.

## Pipeline

![ci](https://github.com/sazzad123-bit/com769-learnloop/actions/workflows/ci.yml/badge.svg) ![deploy](https://github.com/sazzad123-bit/com769-learnloop/actions/workflows/deploy.yml/badge.svg)

| Workflow | When it runs | What it does |
| --- | --- | --- |
| ci | every push and pull request, nightly at 02:17 UTC | Jest tests and a syntax check; the nightly run also checks the live feed and search |
| deploy | push to main that touches web or worker | tests, then deploys both function apps through OIDC (no stored password), then a live smoke test |
| preview | pull request into main | tests, then deploys the web app to func-learnloop-preview-tq6j for review |
