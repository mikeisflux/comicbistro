# Comic Bistro

Distribution for independent comics: publishers list books, comic shops order
them at wholesale from a quarterly catalog, we print to the count (or the
publisher ships from a purchase order) and pay out each cycle. Split out of
the Printing Comics codebase (`mikeisflux/printingcomics`), which keeps the
printing storefront; this repo keeps only Distribution and the shared
machinery around it.

Express API + React 19/Vite SPA + Prisma + PostgreSQL, as an npm-workspaces monorepo.

## Hard rule: file size

No code file over 1,500 lines. Over the limit, split it into smaller linked files. Details in `.claude/rules/file-size.md`.

## Robots on the public forms

Three layers, in `server/src/index.ts` and the routes: reCAPTCHA v3 (`lib/recaptcha.ts`; OFF until both keys are saved and the switch is on in Admin → Settings → Spam protection), a random-letter-name check that works with or without reCAPTCHA (`lib/signup-guard.ts`, used by register and `/pod/request-info`), and rate limits (five sign-ups an hour per address). Admin → Users shows a banner counting robot sign-ups already on file (`GET /admin/users/meta/junk`) with one-click removal. Every new public form gets all three.

## Mailboxes

One shared company inbox (the SendGrid "from" address) plus a private mailbox per staff member (`User.mailbox`, `EmailThread.ownerId`; null owner = shared). `lib/mailbox.ts` holds the rules. SendGrid Inbound Parse receives every address at the domain; the webhook files a message under the mailbox it was sent to. A manager without a mailbox is stopped by `components/admin/MailboxGate.tsx` on their next visit to the admin and must approve first initial + last name at the domain (`/api/admin/mailbox`). A mailbox opens the Email inbox ONLY (own conversations and the shared inbox, switched at the top of the list); campaigns, templates, subscribers and other people's mailboxes need the Email permission or an admin. Replies and new mail in a mailbox, and that manager's CRM invitations, go out from the mailbox address. Mail from one of a manager's CRM contacts is logged on the contact. `User.mailbox` is unique in code, not in the database, because the deploy's `db push` stops on a new unique constraint: never add `@unique` to an existing table.

## Repo layout

Run `npm` commands from the repo root unless noted.

- `server/` — Express API (TypeScript, ESM)
  - `src/routes/` — `pod.ts` (public pages, publisher portal, retailer portal; the retailer
    router is also mounted at `/api/v1/retail` for POS integrations), `admin/`
    (`pod.ts`, `pod-preflight.ts`, `users.ts`, `settings.ts`, `email.ts`, `media.ts`,
    `security.ts`, `backup.ts`, `coupons.ts`), `auth.ts`, `account.ts`, `orders.ts` (the pay
    page), `files.ts`, `previews.ts`, `config.ts`, `contact.ts`, `newsletter.ts`, `webhooks/`
  - `src/lib/pod/` — everything Distribution (see below); `src/lib/` — shared: settings,
    crypto, `sendgrid.ts` (all outgoing email), `email-html.ts` (wrap/btn/esc/storeName/baseUrl), customer accounts and
    magic links, storage/R2, `manual-order.ts` (pay link, payable, mark paid), `paid-order.ts`,
    `payments/divinity/` (card payments), email campaigns/threads/attachments, permissions, sessions
  - `src/generated/prisma/` — generated client (gitignored); `dist/` — build output
- `web/` — React SPA: the public site, the publisher portal (`/publisher`), the wholesale
  portal (`/retailer`) and the admin (`/admin`). `src/pages/pod/*` are the site and portals,
  `src/pages/admin/pod/*` the admin section, `src/components/pod/ui.tsx` the shared pieces,
  `src/styles/pod.css` the design tokens (honey gold, coffee, cream), `src/styles/global.css`
  the shell (`BistroLayout.tsx`) and admin styles.
- `prisma/` — `schema/*.prisma` (one file per area: base, shop, site-tools, distribution, crm; the generator and datasource live in `base.prisma`), `seed.ts` (owner admin + brand settings), `seed-pod.ts`
  (Distribution admin + program defaults; run by every deploy)
- `deploy/nginx.conf`, `ecosystem.config.cjs` (pm2), `scripts/deploy.sh`,
  `scripts/generate-brand-images.mjs` (share card + favicon via Playwright)

## Setup & build

```bash
cp -n .env.example .env   # MUST exist before install: postinstall runs `prisma generate`
npm install
npm run db:push           # tables (this project tracks schema with db push)
npm run db:seed && npm run db:seed:pod
npm run build             # prisma generate -> server tsc -> web tsc + vite build
npm run dev               # API :4100, site :5200
```

Typecheck only: `npm --workspace server run typecheck`, `npm --workspace web run typecheck`.
Prerequisites: Node 22+, PostgreSQL, `poppler-utils` (`pdfinfo`, `pdftoppm`) for preflight and previews.
Production: `/opt/comicbistro`, pm2 + nginx, `npm run deploy`.

## How Distribution works (the code map)

- Publishers are the `Partner` model (the name stayed when the code was split; every row
  is a publisher and the word a person sees is always "publisher"). Their users carry
  `partnerId`; comic shops are `Retailer`, users carry `retailerId`. Listings (`Listing`, one
  per cover; `catalogKey` = SERIESCODE-last5(UPC)) are reviewed by staff; a `CatalogCycle`
  publishes a snapshot (`CatalogCycleItem`); shops order at MSRP × tier
  (`lib/pod/wholesale.ts`, mirrored in `web/src/lib/wholesale.ts`, keep in step); locking the
  cycle at FOC raises `ProductionOrder`s (we print), `PurchaseOrder`s (publisher ships) and
  `PartnerLedgerEntry` rows; `PayoutStatement`s sweep the ledger.
- Print cost: `estimatePrintCost` (lib/pod/catalog.ts) reads the print cost table in
  Distribution settings (`PodSettings.printCosts`: per copy, by format, interior color, page
  count and run size, interpolated; `printUnitCost` in `lib/pod/settings.ts`). Edit it under
  Distribution settings; the defaults came from the press price list.
- Money is posted as deltas: `applyListingDelta` brings one listing's raised units
  (`CatalogCycleItem.raisedUnits`) and ledger in line with the shops' live orders;
  `lockCycle` runs it per eligible listing, `cancelRetailerOrder` with the order gone.
  `PartnerLedgerEntry.ref` names the running total an entry belongs to
  (`sale:<cycle>:<listing>`, `commission:…`, `printing:<run>:retailer`, `printing:<run>:addon`,
  `return:<id>`); `reconcileRunPrinting` charges every run under those refs; a cancelled run
  hands its copies back (`adjustRaisedForRun`); consignment pulls are counted on
  `CatalogCycleItem.pulledUnits`; `moveListingCycle` is the one way a listing changes catalog.
- Wholesale orders are billed later: shipping is set when packed, so they are payable
  (`orderPayable`, the portal `payLink`, `/order/:number?t=…&pay=1`) while PENDING, SHIPPED or
  DELIVERED and paying keeps a shipped status (`paidStatusFor`). Every paid path sends the
  wholesale receipt through `sendPaidReceipt`; a paid order is voided with a refund record
  from `/admin/pod/orders`.
- Card payments are Divinity's white-label hosted checkout (`lib/payments/divinity/`, the same
  partner API IndieCrowdfund uses), embedded in an iframe on the order page
  (`web/src/components/PayOrderCard.tsx`); no processor script loads on our origin. The page
  opens a session (`POST /api/orders/:number/pay/checkout`, one per order total via the
  idempotency key), the frame reports by postMessage, and the outcome is always read back from
  Divinity (`/pay/confirm` → `confirmOrderCheckout`). `recordOrderPaid` is the one place a card
  payment marks an order paid; the signed webhook (`/api/webhooks/divinity`,
  `X-Webhook-Signature: t=…,v1=…`) calls it too, and a compare-and-set lets only one settle.
  iPhones, iPads and in-app browsers get the checkout as a full page and return with
  `?session_id=`. Our order id travels as the API's `pledgeId`. A declined card leaves the
  order open to pay; a refund made at Divinity is noted on the order and staff void it.
  Credentials: Admin → Settings → Payments (`divinity.*`, encrypted) or `DIVINITY_*` in `.env`.
- Shipping is shared: we ship our lines from `/admin/pod/fulfillment`, the publisher theirs
  from the purchase order (carrier + tracking); `lib/pod/fulfillment.ts` marks the order
  SHIPPED and sends the shipped email (with the POS invoice attached) once every line has gone.
- Files: uploads go through `requireUploadType`; who may open a file is decided in
  `lib/pod/file-access.ts`, used by `/uploads/pod` (index.ts), `/api/files/pod` and
  `/api/previews`; every `/uploads` path must be plain. Print PDFs are preflighted with
  `pdfinfo` on upload (`lib/pod/preflight.ts`). File specs for publishers are on `/specs`.
- Portal seats only ever go to CUSTOMER accounts (`ensurePortalAccount`); staff sign-in
  links last one hour. Staff view: an ADMIN, or STAFF holding `pod`, opens `/publisher` or
  `/retailer` and picks who to view as (`web/src/lib/view-as.ts`; the API client sends
  `X-View-As-Partner` / `X-View-As-Retailer`; the server honors it only for such staff).
- POS integration (`/retailer/integrations`, public guide `/pos`): `lib/pod/pos-files.ts`
  builds invoice/shipments/catalog files in `diamond`, `generic`, `shopify`, `lightspeed`,
  `rmh`, `rmh_receive` layouts; `lib/pod/integration.ts` holds the documents, the shop's
  integration key (`pcr_…`) and webhooks (`RetailerWebhookDelivery`); live connections
  (`RetailerPosConnection`, `RetailerPosSync`) live in `lib/pod/pos-connect/` (Lightspeed
  X-Series by personal token, R-Series by OAuth, Shopify) orchestrated by `lib/pod/pos-sync.ts`;
  our own app credentials are the `pod.posApps` setting (`/admin/pod/pos-apps`). In tests
  `POS_MOCK_BASE` points every adapter at a local stand-in.
- Admin permissions: `pod`, `preflight` (the price-free file desk), `email`, `marketing`
  (discount codes), `products` (media library), `shop` (the merch shop), `accounting`, `settings`, `users`. `/admin` is the
  Distribution overview. `npm run db:seed:pod` creates the Distribution admin
  (`POD_ADMIN_EMAIL`/`POD_ADMIN_PASSWORD`) with `passwordSetAt: null`, so the first login is
  forced through `/account/setup`.
- Public URLs: `/` (landing; `/publishers` and `/retailers` scroll to their sections),
  `/catalog`, `/catalog/:key`, `/apply`, `/handbook`, `/specs`, `/pos`, `/publishers/:slug`.
  Legal pages (`web/src/pages/Legal.tsx`): `/terms`, `/privacy`, `/returns`, `/copyright`; they point at
  the portals for rates and allowances instead of quoting them, so keep numbers out of them.
  `/distribution/*` and `/print-on-demand/*` redirect to the same pages at the root.
- The merch shop sells to anyone, no account needed. `ShopProduct` / `ShopVariant` (stock and SKU live on the
  variant; `stock` null = not counted); `lib/shop.ts` prices carts from the database, creates the order
  (`source: "shop"`), takes stock when it is paid (`takeShopStock`, called from `settlePaidOrder`) and sends
  the shop receipt. Public API `routes/shop.ts` (`/api/shop`), pages `web/src/pages/shop/Shop.tsx` (`/shop`,
  `/shop/:slug`, `/shop/cart`), cart in `web/src/store/cart.ts` (localStorage). Checkout lands on the normal
  order page and pays through the same card checkout. Every control is `/admin/shop`
  (`routes/admin/shop.ts`, `web/src/pages/admin/Shop.tsx`, permission `shop`): products, stock, orders
  (ship / cancel / record refund) and settings (`shop.settings`: open or closed, flat shipping, free-shipping
  threshold, one-state sales tax). The Shop menu link only shows while the shop is open.
- Shipping is EasyPost (`lib/shipping/easypost.ts`; key in Admin → Settings → Shipping or `EASYPOST_API_KEY`;
  an `EZTK` key is test mode). Ship-from address and boxes are the `shipping.from` / `shipping.boxes` settings.
  The shop quotes live rates at checkout (`POST /api/shop/rates`; the shopper's choice is a shipment id + rate
  id that the server reads back from EasyPost, never a price from the browser) and falls back to the flat
  rate when EasyPost is not set up. Labels are bought with `LabelMaker` (`web/src/components/admin/`) on shop
  orders and in the wholesale fulfillment drawer, through `/api/admin/shipping` (per-order permission: `shop`
  or `pod`). A wholesale label's cost is added to the unpaid invoice as shipping; voiding takes it back.
  `/api/webhooks/easypost` (HMAC, `easypost.webhookSecret`) marks shipments and orders delivered.
  `EASYPOST_API_URL` points the client at a stand-in for tests.
- Wholesale books are not returnable: `requestReturn` refuses unsold returns; claims are for damaged,
  misprinted, wrong or short copies only.
- Brand art lives in `web/public/brand/`: `logo.webp` (header, footer, landing band; dark surfaces only, its
  silver half vanishes on cream), `logo-small.png` (emails), `book-flourish.png`, `cup-scene.webp` (keeps its
  own dark background), `mascot.webp` / `mascot-head.*` and the home-page fly-in (`MascotFlyby.tsx`).
  `scripts/generate-brand-images.mjs` rebuilds the favicon and share card from those files.
- The catalog is juried and listing costs a one-time fee per series (`lib/pod/listing-fee.ts`, `ListingFee`,
  `PodSettings.listingFeeCents`, default $150, 0 = off). Approving the first listing of a series raises the fee as
  an Order with `source: "listing_fee"` and emails the bill; that series' listings stay APPROVED and out of every
  catalog (`publishCycle` skips them, scheduling is refused) until the fee is paid (`onListingFeePaid`, called from
  `settlePaidOrder`) or staff waive it on the listing page. Series = series code, else series name, else title.
  Publisher applications carry `finishedIssues`, `sampleUrl`, `salesHistory`; shop applications must confirm a
  brick-and-mortar store (`Retailer.storefront`) and are free. Keep "juried", the fee and "free for shops" in step
  across `/apply`, the landing page, the handbook and the Terms.
- Sentinel is the built-in bug catcher (`lib/sentinel.ts`, `ErrorReport`, `/admin/sentinel`, settings permission):
  the error handler records every 500, the process hooks record unhandled rejections, and browsers post crashes
  and uncaught errors to `POST /api/errors` (`web/src/lib/sentinel.ts`, `components/CrashScreen.tsx` as every
  route's `errorElement`). One row per fingerprint with a count; a resolved bug reopens if it recurs.
- The bot blocker (`lib/bot-blocker.ts`, ported from IndieCrowdfund; `BlockedIP`, `SuspiciousActivity`) runs as
  `botGuard` right after the session is attached: scanner paths and attack-tool user agents are blocked for a week
  on sight, API floods earn strikes (five in an hour = one hour), staff sessions, crawlers, loopback and webhooks
  are exempt. nginx must forward scanner paths to the API (the block in `deploy/nginx.conf`). Blocks are appended
  to `/tmp/botblock-pending` for the firewall watcher in `deploy/botblock/`. Admin → Security lists and unblocks.
- Press releases live in `web/src/pages/Press.tsx` (`/press`, `/press/:slug`; add new ones to `RELEASES`). The
  Divinity Comics network banner (`components/NetworkBanner.tsx`, served by IndieCrowdfund) sits in the public
  footer only: never on the portals, cart, account or pay pages.
- Every listing has a cover-price floor (`PodSettings.minMsrpCents`, $9.99): refused at publisher submit and at
  staff approve, and stated on `/apply`, the handbook, the landing FAQ and the listing form.
- Commission is one rate (`PodSettings.commissionBps`, 15%) on the wholesale total, the same whether we print or the
  publisher ships; printing is a separate ledger line and never changes it. The three per-fulfillment fields mirror
  it. Consignment is not offered: the enum value and its code paths remain for safety, but no form offers it and the
  Inventory page is out of the menu.
- Admin → Settings has a Test button per integration (`lib/connection-tests.ts`, `POST /api/admin/settings/test/
  email|payments|shipping`): harmless real calls with the saved key (SendGrid scopes and sender check, a made-up
  Divinity checkout session, an EasyPost address list) reported as ok / warn / fail checks; email can also send one
  real test message.
- Accounts: the login page links to `/forgot-password` (single-use hour-long reset links, `lib/password-reset.ts`).
  A new account is emailed a confirmation link (`lib/email-verification.ts`, `User.emailVerifiedAt`,
  `GET /api/auth/verify-email`, `POST /api/auth/resend-verification`); it can sign in meanwhile and sees a reminder
  on `/account`. Signing in from any emailed link, or resetting a password, confirms the address too. Accounts that
  existed before the feature are marked confirmed once by `seed-pod`.
- Google reCAPTCHA v3 (`lib/recaptcha.ts`, `web/src/lib/captcha.ts`) guards login, register, forgot password, both
  applications and the contact form: the API client adds `X-Captcha-Token` for those paths and `requireCaptcha` in
  `index.ts` checks it. Keys and the on switch are Admin → Settings → Spam protection (`recaptcha.*`); it turns on
  only after a live test, fails open if Google is unreachable or the secret is wrong, and `RECAPTCHA_DISABLED=1`
  forces it off. `RECAPTCHA_VERIFY_URL` points it at a stand-in for tests.
- Admin exemptions (`lib/exemptions.ts`, `User.exemptions` + `exemptionNote`, the Admin exemptions tab on a user's
  page, `PUT /api/admin/users/:id/exemptions`): `salesTax` zeroes tax on shop orders with that email (`priceCart`),
  `listingFee` waives the series fee for the account's publisher (`ensureListingFee`), `commission` makes that
  publisher's commission 0 (`applyListingDelta` and the purchase-order paths). A publisher is exempt through any
  member account or its contact email. A reason is required and every change is a `UserEvent`.
- File prep and the File Checker (`/file-prep`, `/file-check`; `web/src/pages/FilePrep.tsx`, `FileCheck.tsx`,
  shared pieces and the diagram palette in `components/GuideParts.tsx`) are ported from the Printing Comics
  storefront, which runs the same press. `lib/pdf-inspect.ts` reads inside a PDF (CMYK or spot color, live
  transparency, masks, page wrappers, image resolution and format, unembedded fonts, PDF version) with
  `pdfimages` / `pdffonts`; `lib/print-specs.ts` measures pages against a trim; `lib/file-check.ts` builds the
  pass / fail report; `POST /api/file-check` reads an uploaded PDF and deletes it, storing nothing. A listing's
  own print PDFs get the same content checks through `lib/pod/preflight.ts`. Covers are four single pages, or
  one wrap for a trade (a wrap's size is left to a person).
- Accounting (`/admin/accounting`, permission `accounting`; `lib/accounting.ts`, `routes/admin/accounting.ts`,
  `web/src/pages/admin/Accounting.tsx`): payments received (all sources, CSV), unpaid wholesale invoices with age,
  each publisher's ledger balance (due now on issued statements, accrued, paid), and manager commission. Commission
  follows the SHOP: `Retailer.managerId` (a staff or admin account; null = the `accounting.defaultManagerId`
  setting) earns the publisher's rate on what that shop paid for books (after the order discount, before shipping
  and tax) once the order is CAPTURED; publishers exempt from commission earn nothing. It is computed from orders
  on every request, never stored; `ManagerPayout` rows record what was actually paid to a manager. A shop that
  signs up on its own is dealt to the managers in turn when it is approved (`assignByRotation`, the ordered
  `accounting.rotation` setting, `Retailer.managerSource = "rotation"`); one staff assign by hand is left alone. Publisher
  payouts themselves are still issued and paid under `/admin/pod/payouts`.
- The site follows the joint venture agreement (Article 4.5 and Article 5), so keep these in step with it. An owners'
  imprint (`Partner.ownerImprint`, the switch in the publisher editor) pays no distribution charge and is charged
  the card processor's fee on its share of each card payment at cost (`chargeOwnerCardFees` from `settlePaidOrder`,
  rate in `accounting.cardFee`, ledger ref `cardfee:<order>:<publisher>`). Managers are staff accounts added under
  Accounting → Shops & managers (`POST /api/admin/accounting/managers` creates and invites one); a shop a manager
  adds is theirs, any other shop is dealt out by rotation. A paid order's commission is fixed to the shop's manager
  of that moment (`Order.commissionManagerId`), so reassigning a shop, or a manager leaving (`reassignShopsOf`),
  never moves what was already earned. A manager without the `accounting` permission sees only their own figures
  at `/admin/my-commission`.
- Managers are paid monthly (agreement 5.4; `lib/manager-statements.ts`, `ManagerStatement`): an hourly job started
  in `index.ts` closes last month the first time it runs in a new month (Central time, `accounting.lastClosedMonth`),
  writing one statement per manager from `commissionLines` for that month, due the 15th. Managers are emailed their
  statement; the Distribution notice address and every admin get the list to pay, then reminders three days before,
  on the day, and every three days while late (`reminderStage`). "Mark paid" (`payStatement`) records the linked
  `ManagerPayout` and emails the manager; deleting that payout reopens the statement. The site moves no
  money. Screens: Managers → Monthly statements, the Accounting overview banner, `/admin/my-commission`.
- Trades and hardcovers (agreement 6.2; `lib/book-terms.ts`, the `accounting.bookSchedule` setting, Accounting →
  Trades & hardcovers, admin only to change): once switched on, listings whose format is `graphic_novel`,
  `trade_paperback` or `hardcover` are charged Critical Blast's share (ledger kind COMMISSION, ref
  `cbfee:<cycle>:<listing>`) and the managers' distribution charge only if the schedule says so. `chargeRates` is the
  one place that decides both rates; `applyListingDelta`, the purchase-order lines (which remember their rates) and
  `commissionLines` all read it. Owners' imprints and exempt publishers are never charged. Off by default.
- Managers have their own section, `/admin/managers` (`web/src/pages/admin/Managers.tsx`; the API stays under
  `/api/admin/accounting`): the directory (`GET /directory`), one manager's page (status, money, statements, payout
  details, what is on file in `User.managerProfile`), monthly statements, and Shops & rotation. `User.isManager` marks
  a manager (`managerIds()` also marks anyone in the rotation, the default manager or holding shops). Making someone a
  manager (`PUT /managers/:id/status`, the Add form, or the button on a user's page) goes through
  `grantManagerAccess`: staff role plus `MANAGER_PERMISSIONS` (`pod`), never Accounting; a publisher's or shop's login
  is refused. A manager never sees another manager's money: the guard at the top of `routes/admin/accounting.ts`
  refuses `/directory`, `/managers`, `/statements`, `/payouts` and manager payout accounts to any manager who is not
  an admin, even one holding Accounting. Old `/admin/accounting?tab=managers|shops` links redirect.
- Payout details (`lib/payout-accounts.ts`, `PayoutAccount`, `PayoutAccountAccess`, `components/PayoutAccountCard.tsx`)
  are how a publisher or a manager is paid: bank (routing checksum verified), PayPal, Zelle, check or other, plus
  mailing address and tax ID. Everything is one AES-256-GCM blob (`encryptSecret`, keyed from `JWT_SECRET`, so
  changing that secret makes them unreadable); responses carry only a masked summary. Owners enter their own
  (publisher portal profile `/pod/publisher/payout-account`, a manager's My commission `/admin/my-payout-account`),
  staff with Accounting can enter them, and only an admin can reveal the full numbers
  (`POST /api/admin/accounting/payout-accounts/:kind/:id/reveal`), which is logged. Never return or log the decrypted
  data anywhere else. The old free-text `Partner.payoutMethod` / `payoutDetails` fields are no longer shown.
- Large uploads go up in parts (`lib/chunked-upload.ts`, `/api/uploads/chunked`, `web/src/api/chunked.ts`): `api.postForm`
  cuts any single file over 6 MB into 8 MB parts (three at once, each with its own deadline and retries), then posts
  the form with `chunkedUploadId` in place of the file. On the server wrap a multer `single('file')` in `withChunks`
  (`listingFile` for listing uploads) and the route gets an ordinary `req.file` either way; never add a route that
  needs a big file in one request. Signed out, a file may be 400 MB. Parts wait in `upload-staging/` beside the uploads
  folder (`CHUNK_STAGING_DIR`), swept after a day.
- A publisher application can carry a PDF of a comic for the jury (`lib/application-samples.ts`,
  `POST /api/pod/apply/sample`, `PartnerApplication.sampleFile*`; a PDF or a link is required). It is kept outside the
  public uploads folder (`application-samples/`, `APPLICATION_SAMPLES_DIR`) and served only by the staff routes
  `/api/admin/pod/publishers/applications/:id/sample` (the PDF) and `/sample/pages/:n` (a page as an image). Staff read
  it in the browser with `components/admin/PdfReader.tsx` from the Applications tab.
- The live POS adapters follow the vendors' dated API versions, checked against their documentation in December 2026:
  Lightspeed X-Series `2026-10` (`LIGHTSPEED_X_API_VERSION`; a title is a STANDARD product family whose codes are our
  catalog id as CUSTOM, which becomes the SKU, plus the barcode; unknown fields are refused; stock arrives as a supplier
  consignment taken OPEN → DISPATCHED → RECEIVED), Shopify `2026-10` (`SHOPIFY_API_VERSION`; every inventory mutation
  carries `@idempotent` and `changeFromQuantity`), Lightspeed R-Series V3 (scopes `employee:inventory` and
  `employee:product_cost`). Each dated version lasts about a year and a retired one is answered by an older-shaped
  fallback, so move both constants forward before October 2027. None has run against a real store yet.
- A box that fails to reach a shop's POS is never dropped: the shop is emailed once (`sendPosPushFailedEmail`), the
  Integrations page shows "Send again", and `retryFailedPosPushes` (hourly, `startPosRetries` in `index.ts`) retries for
  three days. A retry skips titles an earlier attempt already received (`RetailerPosSync.detail`), so nothing is
  counted twice. The shop application asks which POS the shop runs (`Retailer.posSystem`, `posSystemOther`), and
  Distribution settings shows the tally (`posSystemTally`) for deciding what to connect next.
- The demo (`lib/demo-context.ts`, `lib/pod/demo.ts`, the Demo portals strip on `/admin/pod`, the demo card in the
  view-as picker): staff holding `pod` open either portal as a made-up publisher (Demo Press) and shop (Demo Comic Shop)
  by naming `demo` as the view-as id. It is a second world in the same database: the flagged tables in `DEMO_MODELS`
  carry `demo`, their children are reached through `DEMO_VIA`, and the client extension in `db.ts` narrows every query
  to the world of the request (an AsyncLocalStorage context set by `requirePartner` / `requireRetailer`), flagging
  whatever is created inside. So admin, accounting, the public catalog and the hourly jobs never see a demo row, and
  `sendEmail` sends nothing from inside. Sample data is made by running the real workflow (`build` in `demo.ts`) on
  first use; "Reset the demo" (`POST /api/pod/staff/demo/reset`) wipes and rebuilds it. Demo documents are numbered
  `DEMO-…` and catalog ids start `DEMO-`. A NEW TABLE THAT HOLDS BUSINESS DATA MUST GO IN `DEMO_MODELS` (with a `demo`
  column) OR `DEMO_VIA`, or its rows will show in both worlds; raw SQL is not narrowed, so do not use it on those
  tables. A database call is lazy, so wrap with `runInDemo` / `runAcrossWorlds`, never `store.run` directly.
- The managers' CRM (`/admin/crm`, permission `pod`; `lib/crm.ts`, `routes/admin/crm.ts`, `web/src/pages/admin/Crm.tsx`,
  `styles/crm.css`; `CrmContact`, `CrmActivity`, `CrmTask`) tracks the shops and publishers being courted. The pipeline
  is lead → contacted → interested → invited → applied → confirmed, plus lost. The first four are set by hand; APPLIED
  AND CONFIRMED ARE NEVER SET BY HAND: `reconcile` reads them from the real `Retailer` / `PartnerApplication` / `Partner`
  rows on every read, and `crmApplicationChanged` (called from both `/apply` routes and the admin approve / decline
  routes) moves the card and emails its owner at once. A contact is tied to its application by the invitation link
  (`inviteToken`, `/apply?as=…&invite=…`, which also prefills the form through `GET /api/pod/apply/invite/:token`), or
  failing that by email. A shop that applies through a manager's link is that manager's shop from the start
  (`Retailer.managerSource = "crm"`, agreement 5.3), so rotation skips it; an email-only match credits nobody. Every
  manager sees every contact; only the owner or an admin changes one, and an unowned contact goes to whoever works it
  first. ONE LEAD, ONE MANAGER: a lead belongs to whoever begins contact (logs a touch, moves it, invites) until it is
  filled (confirmed) or given up (marked lost, or released). Taking a free lead is one conditional write (`claim` in
  `routes/admin/crm.ts`), so of two managers reaching at once exactly one wins and the other gets a 409 naming the
  holder; a lost lead can be reopened by anyone and becomes theirs; someone else's live lead cannot be added a second
  time. A manager may hold at most 100 leads they have not contacted (`UNTOUCHED_LIMIT`) and change at most 100 at a
  time in bulk (`BULK_LIMIT`); admins are not limited and are the only ones who hand leads out. The list view is built
  for a long lead sheet (stage chips, tick boxes, `POST /bulk`, 50 a page); the board is one stage at a time behind manila-folder tabs (60 cards, "Show more"); a card is dragged onto a TAB to change its stage. Import Filters: type, owner, tag, region (worked out from the state by `REGIONS` in routes/admin/crm.ts, not from the imported tag), state, first letter of the name, contact details (`has`), plus a sort menu on the board. Each board tab has Comic shops / Publishers buttons (both types are fetched together and narrowed in the browser; `kind` only goes to the export). Import asks "What is in this file?" and will not run until shops or publishers is chosen. PUBLIC "tell me more": `/info` (`pages/pod/RequestInfo.tsx`) posts `POST /api/pod/request-info` -> `crmInfoRequest()` in lib/crm.ts: a new contact is created Interested, priority high, tag "requested info", unclaimed, and every CRM user is emailed; a contact already on file (same email, or same type and name) is warmed up in place, keeps its manager, and only that manager is emailed. A hidden field catches robots.
  (`POST /import`, up to 10,000 rows, `createMany`) reads name, address, city, state, zip, region (a tag) and status
  (Closed → lost, anything else a tag); a row with the same name at the same street address is skipped.
  CRM tables are real-world only: they are not in `DEMO_MODELS` and are never read from inside the demo.
- Never name the card processor anywhere a person can see; say "card processor". The default card fee is 2.9% + 30¢.
- Wording: American spelling everywhere; "publisher", never "partner", anywhere a person can see.
