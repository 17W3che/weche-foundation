# Deploying weche.afriye.co.ke

Server: 5.189.186.68 (shared with other projects). Folder: `~/weche`. SSH: `ssh weche` (key `~/.ssh/weche_deploy`).

1. Copy `deploy/docker-compose.yml` to `~/weche/` and create `~/weche/.env` from `deploy/.env.example`.
2. Build images on the server (from a checkout of `web/`):
   `docker build -t weche-web web && docker build --target tools -t weche-tools web`
3. `docker compose up -d db`, then `docker compose run --rm tools` (migrations), then `docker compose up -d web`.
4. Create the first accounts (a generated password is printed once):
   `docker compose run --rm tools npm run account:create -- name@example.com member,admin`
5. The app listens on `172.18.0.1:3140` (the Docker bridge the shared Caddy sits on; not public). Routing the domain to it is done in the server's shared edge proxy (see below).

## Two sites, one app
`weche.afriye.co.ke` is the family site and `admin.afriye.co.ke` the committee site. Both proxy to the same container (`172.18.0.1:3140`); the app hands each portal's pages to its own site (`FAMILY_ORIGIN`, `COMMITTEE_ORIGIN`). Sessions are per host, so each site has its own sign-in. Both hosts need a block in the shared Caddyfile.

## Open: routing the domain
Ports 80 and 443 belong to another project's Caddy (`akad-edge-caddy-1`, config not readable by our user). Either its owner adds a `weche.afriye.co.ke` block that proxies to this app, or we move to a proxy both projects share.

## Sign-in codes
Sent by email through SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`). If delivery fails, sign-in fails; nothing is logged.
