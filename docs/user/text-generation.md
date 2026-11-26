# Text generation models

M3 Code uses an LLM for lightweight background text tasks: thread titles, branch names, commit messages, PR titles/descriptions, and voice transcript cleanup. Configure the default in **Settings → Threads → Text generation model** (overridable separately in **Settings → Source control & issues** and **Settings → Voice**).

By default, a coding agent handles these tasks by starting a session per request. Adding a dedicated **text generator** API is usually much faster and cheaper.

## Add a text generator

Open **Settings → Providers → Text generators → Add generator** (stored per environment; API keys support [Secrets](./secrets.md)):

- **OpenAI** or **Anthropic** — enter an API key.
- **OpenRouter** — enter an OpenRouter key to use any model it serves.
- **LLM Gateway** — enter an [LLM Gateway](https://llmgateway.io) key to use any model it serves.
- **Custom (OpenAI-compatible)** — enter the base URL of any other endpoint, such as Ollama at
  `http://localhost:11434/v1` or LM Studio. Local endpoints usually need no key. The environment's
  server makes the requests, so on a remote environment `localhost` means that machine, not yours.

Click **Test** beside a model picker to verify the key works, or **Show models** to refresh the catalog. Disabling or removing a generator falls back to the environment's default text generation model.

## Limitations

- **Review guides** always require a coding agent (Codex or Claude), not a text generator—choose one under **Settings → Source control & issues → Review guide model**.
- A [managed policy](./managed-policy.md) that restricts providers also disables text generators.
