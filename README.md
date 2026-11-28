# Comic Bistro

Independent comics, served to every shop. Publishers list books, comic shops
order them at wholesale from a quarterly catalog, Comic Bistro prints to the
count (or the publisher ships from a purchase order) and pays out each cycle.

Express API + React 19 / Vite SPA + Prisma + PostgreSQL, as an npm-workspaces
monorepo. Split out of the Printing Comics codebase; see `CLAUDE.md` for the
map of the code.

```bash
cp -n .env.example .env     # must exist before install (postinstall runs prisma generate)
npm install
npm run db:push             # create the tables
npm run db:seed             # the owner's admin account + brand settings
npm run db:seed:pod         # the Distribution admin + program defaults
npm run dev                 # API :4100, site :5200
```

Production: `/opt/comicbistro`, pm2 (`ecosystem.config.cjs`) behind nginx
(`deploy/nginx.conf`), deployed with `npm run deploy`.

## Card payments

Shops pay their invoices by card in Divinity's white-label hosted checkout,
embedded on the order page. To switch it on for a deployment:

1. Put the partner ID, API key and webhook secret in Admin → Settings →
   Payments (stored encrypted), or `DIVINITY_PARTNER_ID`, `DIVINITY_API_KEY`
   and `DIVINITY_WEBHOOK_SECRET` in `.env`.
2. Register `https://<site>/api/webhooks/divinity` as the webhook URL with
   Divinity.
3. Have Divinity allow the site's address to embed the checkout in a frame.

Until the API key is set, the order page says online payment is unavailable
and staff can still mark orders paid by hand.
