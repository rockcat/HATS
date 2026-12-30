# Installing HATS on a new machine

Everything runs from published images, so the machine needs only Docker:
no source checkout, Node, Python or compiler.

## What you need

- **Docker.** Docker Desktop on Windows or Mac; Docker Engine with the compose plugin on Linux.

That's all. The repository and images are public, so no GitHub account is needed.

## Install

Download `install.ps1` (Windows) or `install.sh` (Linux/Mac) from this folder on GitHub, then run it.

Windows:
```
powershell -ExecutionPolicy Bypass -File install.ps1
```

Linux or Mac:
```
bash install.sh
```

The installer asks for your Anthropic key, and makes a random password for the `admin` user: it shows it at the end, and keeps it in `.env`. Change it in the dashboard under Settings, Users. It then:

1. creates the installation folder, `C:\hats` or `~/hats`;
2. downloads voices and the images;
3. starts everything, and waits until the launcher answers.

The launcher is then at http://localhost:4000. It lists every project. Each project runs on a runner of its own, on a port from 4100: **Start** one, then **Open** it to reach its dashboard. Create a project there too. A project's runner keeps running, through restarts of the machine, until you **Stop** it.

The installation folder ends up like this:

```
hats/
  docker-compose.yml   from this folder; replaced on each install
  .env                 your keys and passwords; never replaced
  data/                everything the installation keeps
```

To add other API keys later, edit `.env`, then run `docker compose up -d` in that folder. Runners already running keep the old values until they are stopped and started again from the launcher.

## Moving a project in

The simplest way is in the browser. On the old machine, open the project's dashboard and its project menu (the project name at the top of the side menu): **Export this project** downloads it as one zip, with the agents' passwords if you tick **Include passwords**. The launcher's **Export** does the same for a project that isn't running. On the new machine, **Import a project…** in the launcher at http://localhost:4000 adds it; then **Start** it. Only admins see these.

Or from a terminal:

1. **Export it on the old machine,** from the HATS folder:
   ```
   node --env-file=.env scripts/project-transfer.mjs export paige --credentials
   ```
   `--credentials` includes the agents' mail and calendar logins. Leave it out to set those up again by hand.
2. **Copy the zip into `data/`** on the new machine.
3. **Import it:**
   ```
   docker compose exec -e TEAM_RUNNER_URL=http://localhost:4000 runner-manager node scripts/project-transfer.mjs import /app/runtime_data/paige.hats.zip
   ```
   The import lists any voices the project's agents use that aren't installed. Fetch them by running the installer again with those voices:
   - Windows: `-Voices en_GB-alba-medium`
   - Linux/Mac: `HATS_VOICES="en_GB-alba-medium"`
4. **Delete the zip** once it's imported, if it included credentials.

## Updating

Run the installer again, even a copy you downloaded long ago: it first fetches the current installer, saves it over the old one and runs that. It then fetches the current compose file and images and restarts the containers, and the launcher moves every running project's runner onto the new image. Your `.env` and `data/` are left alone.

Installations from before the launcher ran one runner on port 3001. Updating retires it, and the launcher starts the project it had open on a runner of its own, with copies of its settings, Google sign-ins, passwords and schedules. Other projects get the same copies the first time they are started.

To stay on one release, set `HATS_VERSION=0.1.3` in `.env`. The default is `latest`.

## Images

| Image | Built from | Visibility |
|---|---|---|
| `ghcr.io/rockcat/hats/runner` | `Dockerfile` | public |
| `ghcr.io/rockcat/hats/services` | `Dockerfile.services`, target `services` | public |
| `ghcr.io/rockcat/hats/speech` | `Dockerfile.services`, target `speech` | public |

`.github/workflows/docker.yml` builds and pushes all three on every push to `main` (tagged `latest`) and on a `v*` tag (tagged with the version). They come from one checkout, so a change to a shared package reaches every image in the same build.
