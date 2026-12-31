# Block House (خانه بلوکی)

A modular-home website: block builder, prices, pre-contracts, meetings, realistic walk-through, and an admin panel.

| Part | Technology |
|---|---|
| Server | TypeScript, Node.js 22, Fastify, zod |
| Database | PostgreSQL 16 |
| Website | HTML, CSS and JavaScript, three.js for 3D (no build step) |
| Running it | Docker Compose |

Every library, font and picture is served from this project. The site calls no other server.

## Run with Docker

```sh
git clone https://github.com/SaKhajeh/bolookchin.git && cd bolookchin
cp .env.example .env            # then change POSTGRES_PASSWORD; use letters and digits only
docker compose up -d --build
docker compose exec app node dist/cli.js admin you@example.com   # asks for a password
docker compose exec app node dist/cli.js seed                    # starting blog posts and schedule
```

Open <http://localhost:3000>. The admin panel is at `/login`.
Add `--samples` to `seed` for four made-up customers; the panel has a button that removes them.

## Online demo

Each push to `main` that changes `web/` publishes it at <https://sakhajeh.github.io/bolookchin>. GitHub Pages has no server or database, so visitors' details stay in their own browser and the admin panel does not work there. Turn it on once in **Settings > Pages > Source: GitHub Actions**.

## Run without Docker

Needs Node.js 22+ and PostgreSQL. Create a database, put its address in `.env` as `DATABASE_URL`, then:

```sh
npm install
npm run admin -- you@example.com
npm run seed
npm run dev
```

## Tests

`TEST_DATABASE_URL=postgres://… npm test`. Use a database kept only for tests: **its tables are emptied**.

## Where things are

- `src/rules.ts`: who may read and change what, and what a customer may send. Start here.
- `src/app.ts`: all addresses of the server. `src/auth.ts`: sign-in and visitor cookies.
- `migrations/`: database changes, run in name order at start. Add a new file; never edit an old one.
- `web/index.html`, `web/real.js`, `web/admin.js`: the site, the walk-through and the panel.
- `web/platform.js`: connects those pages to this server.

## How a design is stored

- Positions are in steps of 1.5 m. A block is `{id, t, x, z, r, l, q}`; `q` is its size: `a` 3 × 6, `h` 3 × 3, `n` 1.5 × 6 m. `CAP` in `web/index.html` limits a floor to 14 standard blocks, `MX` a house to 3 floors.
- `x` holds the customer's own choices: `p` open parking level, `g` pitched roof (`OV` 0.8 m eaves, `PITCH`), `s` show the pillars between blocks (otherwise the facade covers them), `d` main door, `w` windows.
- `analyse()` turns blocks and `x` into walls and openings; the sketch, the Studio and the realistic view all draw from it.
- Who sees which design: after sign-up it is kept in the browser (and on the server when there is one). A visitor's design lives in the open tab only. Signing out puts the account's designs away (`block-house-acc`) until the same mobile number is typed again. There is no SMS check yet.
- `u: 2` marks this format. Older designs (3 m grid) are converted when they are read.

## Ready homes and their pictures

`HOMES` in `web/index.html` holds 63 ready homes, about 16 for each number of bedrooms. The questions (first visit, and every new design) choose from them. Each home has a picture in `web/img/h` for every mix of parking level, roof and surroundings. The pictures are made with the site's own realistic view: run `python3 tools/home-pictures.py --force` after changing `HOMES` or the look of `web/real.js`. A missing picture is replaced by the block drawing.

## How the realistic view stays quick

- `web/rv/` has the full files, `web/rv/s/` half-size ones for phones and weak devices. `DEV` at the top of `web/real.js` decides which are used.
- Only the furniture in the customer's design is loaded, nearest first. With three or more blocks placed, the files are fetched in the background while the customer is still arranging (not on data-saver or slow mobile connections).
- Furniture is `.glb` with meshopt-packed geometry and WebP pictures. For a new model, save both sizes and add its size to `BOX` in `web/real.js`.
- `/rv`, `/img` and other pictures are cached by browsers for 7 days. Give a changed file a new name.

| Data | Contents | Read by | Changed by |
|---|---|---|---|
| `cms` | site content, prices, blocks | everyone | admins |
| `draft` | unpublished articles | admins | admins |
| `leads` | a customer's details, designs, requests | that customer, admins | that customer, admins |
| `desk` | the company's answers | that customer, admins | admins |
| `crm` | internal notes | admins | admins |

## Before going live

- Put the server behind HTTPS (Caddy or nginx), set `SECURE_COOKIES=true` and `TRUST_PROXY=true`, and do not expose port 3000 to the internet.
- Back up both the database and the uploads: `docker compose exec db pg_dump -U blockhouse blockhouse > backup.sql`, plus the `uploads` volume.
- Run one copy of the server. Live updates travel inside a single process.
- Customers are recognised by a cookie in their browser. Until phone sign-in is added, another device or cleared cookies means a new customer.
- Prices and schedules are sample figures. Replace them in the panel, and check your rights to each photo (sources are in the gallery and `web/credits.html`).
- Keep the link to `web/credits.html` in the realistic view: the furniture models' licence (CC BY 4.0) requires the credit.
