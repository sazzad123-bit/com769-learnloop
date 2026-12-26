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
