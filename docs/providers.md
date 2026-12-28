# The AIs, and their terms

What the app can ask, on which terms, as read on each company's own pages in November and December 2026. Terms and limits change:
the newest word is theirs. The version the app reads is `config/cloud-providers.json`; the models and prices are in
`config/models.json`, the limits in `config/usage-limits.json`.

## Rules

1. **Only the maker's own platform, or a known company's.** No relays, no shared keys, no endpoints without an owner.
2. **Whether it learns from your words** is read in its terms and shown beside it: `local`, `no training`, `may train` or
   `trial terms`. What nobody has read counts as `may train`. A question marked as private goes only to the first two.
3. **A judge counts only once it is measured** (see [how ideas are graded](grading-design.md)). Until then a
   comparison of two ideas by it isn't shown as a ranking. The checks are filled by judges on your own computer.
4. **No key, no tower.** In the town it is a building site.

## Those you can connect

| Id | Pages | What it costs | Learns from it? | How the app asks |
|---|---|---|---|---|
| `mock` | (built in) | Nothing | `local` | The practice AI. It makes its answers up, and its ideas never count |
| `ollama` | [docs](https://docs.ollama.com/api) | Nothing | `local` | `/api/chat` and `/api/embed` on your computer. It needs `qwen3.5:4b`, `gemma4:e2b-it-qat` and `embeddinggemma` |
| `claude-cli` | [docs](https://code.claude.com/docs/en/cli-reference) | Your Claude plan, or your API key | `may train`, until you confirm in Settings that you've turned it off at Claude; not with an API key | Your own Claude Code (`claude -p`), unchanged, with no tools |
| `groq` | [docs](https://console.groq.com/docs) | Free, with a limit each minute and each day | `no training`: its services agreement rules it out. It may keep logs for 30 days | Vercel AI SDK |
| `gemini` | [docs](https://aistudio.google.com/docs/pricing) | Free, with a small limit each day | `may train`: on the free plan Google uses it, and people may read it | Vercel AI SDK |
| `openrouter` | [docs](https://openrouter.ai/docs) | Free models, 50 requests a day; 1,000 once you have bought 10 credits. A failed request counts | `may train`: it depends on who runs the free model | OpenRouter's provider for the AI SDK |
| `nvidia` | [docs](https://docs.api.nvidia.com/nim/docs/product) | A free key | `trial terms`: for trying things out, not for real use, and nothing confidential | OpenAI's format |

Cloudflare and Cohere are in the config too. They only judge in measurements and never play. OpenAI, xAI and Mistral
have an entry with their terms, and nothing asks them.

## Groq's minute

Seen on about twenty real requests to `openai/gpt-oss-120b` on the free plan in December 2026, for whoever meets the same.

- **The JSON Schema counts as part of what is sent**, about half of a grading request.
- **A request is counted as it starts**, at what it sends and sometimes about 2,500 more. The same request was let through at about
  7,000 tokens and refused at 9,436 (a 413, "Request too large", with the code `rate_limit_exceeded`). So none may come
  near 8,000, and this judge gets four ideas at a time (`ideasPerCall`).
- **With no limit sent, Groq stops an answer at about 3,000 tokens** and throws it away with a 400,
  `json_validate_failed`. Its thinking counts. So the app always sends a limit (`sendOutputCap`,
  `thinkingAllowance`). That limit isn't counted against the minute.

## Adding one

An entry in `config/cloud-providers.json` with its terms and their date, a model in `config/models.json`, limits in
`config/usage-limits.json`, and a scripted answer in `server/src/testing/fake-cloud.ts`. Say in the pull request what you read
and on which page.
