# Running several projects at once

A runner holds one project at a time. To have several projects working at the
same time, run one runner per project. All of them use the same services: the
Agent Template Library, the Project Server and the Speech Service. Those run
once, exactly as they do for a single runner.

```
  browser :4100 ──> runner (evan)  ──┐
  browser :4101 ──> runner (paige) ──┼──> Agent Template Library :4001
  browser :4102 ──> runner (…)     ──┤    Project Server         :4002
                                     └──> Speech Service         :4005
```

## From the launcher

On an installation made with `install.sh`, every project runs this way. The
runner manager's page, the **launcher** at port 4000, lists every project
with its runner, and starts, stops and opens them; new projects and imports
are made there too. Each runner is told where the runner manager and the
auth service are (`RUNNER_MANAGER_URL`, `AUTH_SERVICE_URL`). Then, in a
runner's dashboard:

- **The project badge lists every project with its runner**, and ends with a
  link back to the launcher. Choosing a
  running one opens that runner's dashboard.
- **A project with no runner has a Launch button**, for admins. The runner
  manager starts a runner for it on the next free port in `RUNNER_PORTS`
  (4100–4199 by default), following every rule below. It waits for the runner
  to report in, then opens it. A stopped runner it started can be launched
  again the same way.
- **One sign-in works on every runner.** Users, sessions and API keys live in
  the auth service, in `data/users.json`: the file the runner used before, so
  existing logins and keys carry on.

The runner manager needs the Docker socket to start runners, which gives it
full control of Docker on that machine. It only ever starts runner
containers, and only for an admin. Without the socket it still lists runners.

Every runner reports in, including ones written by hand as below, so they
appear in the list too. Launched runners keep their data under
`data/runners/<project>`; removing one leaves that folder in place.

### Extra folders for one project

A launched runner sees only its own data. Some MCP servers have to run from
a checkout on this machine, with credentials kept on it: a local admin server
that reads a product's database, say. Mount what they need into that
project's runner alone, in `data/config/runner-mounts.json`:

```json
{
  "precis": [
    { "source": "F:/workspace/publishing-services", "target": "/mnt/publishing-services" },
    { "source": "precis-admin-node-modules", "target": "/mnt/publishing-services/node_modules" },
    { "source": "C:/Users/me/.aws", "target": "/root/.aws" }
  ]
}
```

- A source is a folder on the host or a Docker volume's name. Every mount is
  read-only.
- The file is read at each launch: Stop and Start the runner for a change to
  take effect. If the file is wrong, launching says why and the runner is left
  as it was.
- A checkout made on Windows or macOS has `node_modules` for that system,
  which Linux cannot run. Mount a volume over it holding a Linux install, as
  above. To make or refresh it:

  ```bash
  docker run --rm -v F:/workspace/publishing-services:/src:ro \
    -v precis-admin-node-modules:/out node:24-slim \
    sh -c "cp /src/package.json /src/package-lock.json /tmp/ && cd /tmp && npm ci && cp -a node_modules/. /out/"
  ```

Then give the server's catalogue entry the mounted folder as its working
folder (`/mnt/publishing-services`) in that runner's MCP editor. Mounting
credentials gives that runner's agents what they can read, so mount only what
the project needs.

## Rules each runner must follow

| Rule | Why | How |
|---|---|---|
| Its own port, the same inside the container as outside | Each runner is a separate dashboard, and Google sign-in returns to `localhost:<the runner's port>`. | `TEAM_RUNNER_PORT: 4101` and `ports: ["4101:4101"]` |
| One fixed project | Two runners on one project would overwrite each other's team state and board. | `TEAM_PROJECT` and `HATS_PROJECT_LOCKED=1` |
| Its own data folder | Every runner writes logins, Google tokens, the MCP catalogue, telemetry and global scheduled actions. Runners sharing one folder lose each other's changes. | A folder per runner, such as `./runners/paige` |
| Its project's folder, mounted from the shared data folder | The project's files stay where they are, and nothing is copied. | A second volume onto `/app/runtime_data/projects/<project>` |

`HATS_PROJECT_LOCKED` stops a runner switching to another project, from the
dashboard or the API. The project badge then shows the project's name but
does not open the switcher.

## From a checkout of this repository

`docker-compose.multi.yml` runs two runners, for `evan` on port 4100 and for
`paige` on port 4101. Stop the launcher first, since it starts runners on those ports:

```bash
docker compose down
docker compose -f docker-compose.multi.yml up -d --build
```

It uses your existing `.env`, including `HATS_DATA`, which is where the
projects are, and the services already running on this machine.

To add a project, copy one of the runner blocks, then change:

- the service name, such as `runner-rhoda`
- the port, in both `TEAM_RUNNER_PORT` and `ports`, such as `4102` and `"4102:4102"`
- `TEAM_PROJECT`, such as `Rhoda`, matching the project's folder name
- the project name in both volume paths

Then run `docker compose -f docker-compose.multi.yml up -d` again.

## On an installation made with install.sh

The installed `docker-compose.yml` already runs the services and one runner,
`hats`. Add the other runners in a `docker-compose.override.yml` beside it.
Compose reads that file automatically, and `install.sh` leaves it alone.

```yaml
x-runner: &runner
  image: ghcr.io/rockcat/hats/runner:${HATS_VERSION:-latest}
  platform: ${HATS_PLATFORM:-linux/amd64}
  restart: unless-stopped
  env_file: [.env]
  extra_hosts: ["host.docker.internal:host-gateway"]
  depends_on:
    agent-library: { condition: service_healthy }
    project-server: { condition: service_healthy }

x-runner-env: &runner-env
  NODE_ENV: production
  RUNTIME_DIR: /app/runtime_data
  AGENT_LIBRARY_URL: http://agent-library:4001
  PROJECT_SERVER_URL: http://project-server:4002
  SPEECH_SERVICE_URL: http://speech-service:4005
  HATS_PROJECT_LOCKED: "1"

services:
  # The installed runner, kept on its own project.
  hats:
    environment:
      TEAM_PROJECT: evan
      HATS_PROJECT_LOCKED: "1"

  runner-paige:
    <<: *runner
    ports: ["4101:4101"]
    environment: { <<: *runner-env, TEAM_RUNNER_PORT: 4101, TEAM_PROJECT: paige }
    volumes:
      - ./runners/paige:/app/runtime_data
      - ${HATS_DATA:-./data}/projects/paige:/app/runtime_data/projects/paige
```

Then run `docker compose up -d`.

## What is shared and what is not

| Shared by every runner | Separate for each runner |
|---|---|
| Agent templates, in the library | Dashboard logins and API keys, unless the runners share the auth service |
| Project definitions, in the Project Server | Google connections, which need setting up on each runner |
| Voices, from the Speech Service | The MCP catalogue and the tools found on servers |
| `.env`: model keys, admin login, Brave key | Global scheduled actions |
| The project's own files, board and history | Telemetry and costs |

Each project agent keeps its own settings and limits, so this changes nothing
for agents.

## Things to know

- **Google sign-in** returns to `http://localhost:<the runner's port>/api/auth/google/callback`.
  Add each runner's callback to your Google OAuth client's authorised redirect
  URIs, for example `http://localhost:4101/api/auth/google/callback`. This
  is why each runner uses the same port inside its container as outside.
- **Phone pairing** uses `HATS_PUBLIC_URL` when it is set. Set it per runner,
  in its `environment`, so each one's QR code names its own port.
- **Two runners editing the same agent template at the same moment**: the
  last save wins. Each runner's own copy of an agent is unaffected.
- **Opening a project on a second runner while another has it open** is what
  the lock prevents. Do not give two runners the same `TEAM_PROJECT`. A
  runner with a runner manager never switches projects either, locked or not:
  another project means another runner.
- **Memory and cost** grow with each runner. Every runner is a full process,
  and its agents spend against their own hourly budgets.
