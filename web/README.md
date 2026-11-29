# Weche Platform (web)

The Weche Foundation family and committee portals: a Next.js 16 / TypeScript app with Drizzle and Postgres.

## Run

```
cp .env.example .env     # then adjust if needed
npm install
npm run db:migrate && npm run db:seed
npm run dev
```

Checks: `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:integration`, `npm run test:e2e`, `npm run build`.

Architecture, decisions, local setup details and follow-ups: [docs/engineering/sprint-1-notes.md](../docs/engineering/sprint-1-notes.md).
