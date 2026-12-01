# Deploying weche.afriye.co.ke

Server: 5.189.186.68 (shared with other projects). Folder: `~/weche`. SSH: `ssh weche` (key `~/.ssh/weche_deploy`).

1. Copy `deploy/docker-compose.yml` to `~/weche/` and create `~/weche/.env` from `deploy/.env.example`.
2. Build images on the server (from a checkout of `web/`):
   `docker build -t weche-web web && docker build --target tools -t weche-tools web`
3. `docker compose up -d db`, then `docker compose run --rm tools` (migrations), then `docker compose up -d web`.
4. Bootstrap the first people and committee (see "First members" below).
5. The app listens on `172.18.0.1:3140` (the Docker bridge the shared Caddy sits on; not public). Routing the domain to it is done in the server's shared edge proxy (see below).

## First members (bootstrap order)
Nobody can join without an invitation, an invitation needs an inviter who is linked to their person record, and an approval needs two committee members. So, in this order:

1. **Import the people** (the 15 families). Keep the CSV OUTSIDE the build context (`web/.dockerignore` refuses `*.csv`, so it is never baked into an image) and mount it read-only for the one run:
   ```sh
   docker compose run --rm -v "$PWD/people.csv:/data/people.csv:ro" tools npm run people:import -- /data/people.csv --dry-run
   docker compose run --rm -v "$PWD/people.csv:/data/people.csv:ro" tools npm run people:import -- /data/people.csv
   rm people.csv   # it holds personal data: delete it from the server afterwards
   ```
2. **Create at least TWO committee accounts** (two must agree on every approval). Roles `member,committee` for a family member who sits on the committee (or `secretary`, `treasurer`, `legal`, `admin` instead of `committee`). A generated password is printed once; ask the person to choose their own at `/reset`.
   ```sh
   docker compose run --rm tools npm run account:create -- grace@example.com member,committee
   ```
3. **Link each of them to their person record** (the family name and the `ref` column of the CSV):
   ```sh
   docker compose run --rm tools npm run account:link -- grace@example.com David d-12
   ```
4. They sign in on the family site and **invite** others from Home ("Invite someone"); invited people join and the committee approves them on the committee site.

## Two sites, one app
`weche.afriye.co.ke` is the family site and `admin.afriye.co.ke` the committee site. Both proxy to the same container (`172.18.0.1:3140`); the app hands each portal's pages to its own site (`FAMILY_ORIGIN`, `COMMITTEE_ORIGIN`): `/home` and every `/join` page live on the family site, `/overview` on the committee site. Emails to applicants and members (reset, invitation, resume, question, welcome) use `APP_URL`, the family site. Sessions are per host, so each site has its own sign-in.

Edge proxy requirements:
- **Both hosts need a block** in the shared Caddyfile, each proxying to `172.18.0.1:3140`.
- **Pass the Host header through unchanged** (Caddy's default for `reverse_proxy`; do not add `header_up Host ...`). The app reads `X-Forwarded-Host` first, then `Host`, to tell the sites apart; if both were rewritten, the split would silently turn off.
- **Do not log secret paths**: access logs must not record the paths of `/reset/new/*`, `/join/*` and `/join/resume/*` (the tokens are in the path). Either turn access logging off for these hosts or filter those paths out.

## Open: routing the domain
Ports 80 and 443 belong to another project's Caddy (`akad-edge-caddy-1`, config not readable by our user). Either its owner adds a `weche.afriye.co.ke` block that proxies to this app, or we move to a proxy both projects share.

## Sign-in codes and email
Sent by email through SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`). If delivery fails, sign-in fails; nothing is logged. The web container refuses to start in production when `AUTH_SECRET` is missing, shorter than 32 characters or the development placeholder, or when `SMTP_HOST`/`MAIL_FROM` are missing (src/modules/startupChecks.ts).
