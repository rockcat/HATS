# One data directory

Everything the installation accumulates lives in a single directory outside
the repository, named by `HATS_DATA`:

```
F:\workspace\
  HATS\          the runner and the services — runtime_data holds only shipped defaults
  hats-data\     THE data       — mounted by the runner and every service
    projects\          team state, events, kanban, agent-credentials.json
    project-server\    project definitions
    avatars\           GLB and VRM models, backgrounds
    piper_voices\      TTS voice models
    config\            the MCP catalogue, and what Settings saves (settings.env, settings.key)
    data\              model pricing, Google tokens, users
```

Set it in `.env`:

```
HATS_DATA=F:/workspace/hats-data
```

When it is unset, `docker-compose.yml` (the runner) falls back to the
repository's own `runtime_data`, so a standalone runner on its own machine
still works, and `docker-compose.services.yml` to `../hats-data`.

## Why outside both repositories

It was inside them, and both had one. They diverged, and the way we found out
was an agent losing her email login.

`agent-credentials.json` is deliberately a runner-local sidecar — a shared
Agent Template Library and a shared project store are the wrong place for a secret —
so the runner reads it from whatever data directory it has mounted. The
runner container was mounting the copy in its own repository, which had been
created from nothing the day before:

```
HATS\runtime_data\projects\agent-credentials.json    20,668 bytes, 38 entries
hats-runner\runtime_data\projects\...                   476 bytes,  2 entries
```

Poppy was in both. In one she had `email-imap`, `google-workspace`,
`google-calendar-personal` and `memory`; in the other, nothing but a team
context. Nothing was lost and nothing was misfiled — the runner was simply
reading the wrong one, and no error says so. The project definitions arrived
over HTTP from the project server and were correct, so the team assembled
perfectly and quietly had no credentials.

The same divergence had reached further than that:

| | HATS | runner |
| --- | --- | --- |
| `projects/paige/team-events.jsonl` | 27,993,281 | 6,652 |
| `projects/paige/team-state.json` | 110,542 | 14,068 |
| `projects/` | 644 files | 11 files |
| `piper_voices/` | 27 files | none |

## Merging the two

The HATS copy was the base, being a superset of everything. Two files came
from the runner's, because there "newest" and "biggest" disagreed and newest
was right:

- `data/google-tokens.json` — the runner had refreshed it. The HATS copy had
  expired three days earlier.
- `projects/agents.json` — two agents rather than one.

Everything else in the runner's copy was a stub it had written itself against
an empty directory.

## Avatars

They used to be committed, 136MB of them, and duplicated in both repositories
with identical content. They are installation assets rather than source — a
deployment chooses its avatars the way it chooses its voices — so they live
here now and `runtime_data/` is ignored wholesale.

They remain in the git history, so a fresh clone is still large. Removing
them from history is a rewrite and a separate decision.

`runtime_data/outputs/` went the same way: it held work agents produced, not
code.

## Backing up

One directory. `projects/` and `data/` are the irreplaceable parts —
`piper_voices/` can be fetched again with `scripts/download-voices.mjs`, and
`avatars/` is static.

Note that `data/` holds live OAuth tokens and `projects/agent-credentials.json`
holds mail passwords. Back it up somewhere that fact is acceptable.

`config/settings.key` is the key that `config/settings.env` is encrypted with
(see below). Back them up together, or the saved secrets cannot be read.

## Settings, and their secrets

What the Settings panel saves goes in `config/settings.env`. That includes
any API key and every key an MCP server needs, so nothing has to be added to
`.env` by hand. A saved value takes effect at once (an MCP server gets it the
next time it starts) and is applied again on every start, over `.env`.

Secret values (names ending `_KEY`, `_TOKEN`, `_SECRET`, `_PASSWORD` or
`_PASS`) are written encrypted, as `enc:v1:…`. The key is:

- `HATS_SECRET_KEY`, if it is set in `.env`: any passphrase. The data
  directory alone is then not enough to read the secrets. Lose the passphrase
  and they have to be set again.
- Otherwise `config/settings.key`, made on first use. That keeps the settings
  file unreadable on its own, but anyone with the whole data directory has the
  key too.

A new version of the runner reads what an older one wrote: `v1` names the
scheme, and the key stays in the data directory or `.env`, never in the
image. Set `HATS_SECRET_KEY` later and the runner still reads the old values,
then rewrites them with the new key.

Run from the repository rather than Docker, Settings writes `.env` itself,
which stays plain: Node reads it as it is.
