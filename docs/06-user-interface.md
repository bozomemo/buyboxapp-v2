# 06 — User Interface (target specification)

Next.js 16 (App Router), TypeScript, Tailwind. Implementation home: `apps/web`.

The UI is the operator's entire control surface. Turkish labels are given verbatim where the
operator already knows the app by them; the interface language is Turkish.

---

## 1. Navigation

| Route                  | Screen             | Purpose                                                                  |
| ---------------------- | ------------------ | ------------------------------------------------------------------------ |
| `/`                    | Dashboard          | Health, budget, alerts, job status, what the bot is doing right now      |
| `/stock`               | Stock items        | Physical products, costs, per-marketplace preferences                    |
| `/listings`            | Listings           | The main working grid, filterable by marketplace                         |
| `/listings/[id]`       | Listing detail     | Everything about one listing, including its decision history             |
| `/brands`              | Brands             | Marka bazlı gezinme — click a brand, see its listings (§12.1)            |
| `/competitors`         | Competitor history | Time-series reporting over the retained scrape data                      |
| `/competitors/sellers` | Competitor sellers | The same archive by seller: overlap, pricing behaviour, identity linking |
| `/tracked-products`    | Tracked products   | Products we do not sell, watched for price/rank by link (§12.2)          |
| `/alerts`              | Alerts             | Open competitor conditions and the rules that raise them                 |
| `/jobs`                | Jobs               | Run history, manual triggers, schedules                                  |
| `/events`              | Event log          | Persisted, filterable operation log                                      |
| `/settings/*`          | Settings           | Marketplaces, fees, policies, product sources, retention                 |
| `/setup`               | Setup wizard       | First run and re-configuration (doc 10 §6)                               |
| `/rehber`, `/rehber/[id]` | Kullanım Rehberi | The in-app user guide (doc 19). **Rehber** in the _Sistem_ nav group; the header's "?" link opens the current screen's topic. Added 2026-11-17 |
| `/login`, `/account`, `/settings/users` | Sign-in and users | Sign-in, one's own account, user management (§10, doc 18). Added 2026-09-27 |

**Two modules (doc 17 §1, 2026-09-19).** The routes above from `/stock` to `/alerts` belong to the
**seller** module. The **brand** module adds:

| Route | Screen | Purpose |
|-------|--------|---------|
| `/brand/products` | Stok | The brand manager's own products: PSF, min, max, cards; Excel import (doc 17 §2–§3). **Built 2026-09-20** except the import (11.3): search, kartsız filter, inline create/edit, delete. Prices are typed in major units and parsed exactly; the _Üst sınır_ column marks a bound that is PSF standing in for an unset max |
| `/brand/products/[id]` | Ürün detayı | Linked cards with multipliers, barcode suggestions, all sellers across cards per unit. **Built 2026-09-20**; the seller view **built 2026-11-29** (_Satıcılar (birim başına)_: every offer of every linked card's latest look, cheapest per unit first by exact cross-multiplication, card price, display-only unit price, stock × multiplier, the alarm's own verdict per offer, a per-seller total, and the cards whose last look was unread named above it). Each card shows its own scaled PSF, min and upper bound, its multiplier is editable in place, _Birincil yap_ hands the primary over, and a suggestion fills the add-card form but still asks the multiplier |
| `/brand/listings` | İlanlar | Linked cards + favourites, with buybox and band status (doc 17 §4.1). **Built 2026-09-20**: search, marketplace filter, favourite star, per-unit band beside a display-only unit price (_Birim buybox_ since 2026-11-03), live verdict, Excel export. _Açık ihlal_ (how long the card's oldest open violation has been open, linked to Alarmlar; also in the export) **built 2026-11-12** with 11.6. **2026-11-04:** _Komisyon_, _Tahmini kâr_ (+ %, breakdown on hover) and _0 kâr fiyatı_ — the reseller profit estimate (doc 17 §8), with the missing input named when it cannot be computed |
| `/brand/profit` | Kâr Ayarları | The profit estimate's non-product inputs (doc 17 §8.1–§8.2): fixed per-sale fee, desi table, commission tariff workbook upload (preview → confirm) and the loaded periods. **Built 2026-11-04** |
| `/brand/alerts` | Alarmlar | Price-band violations, open then resolved (doc 17 §5.4). **Built 2026-11-12** (11.6): staleness banner first (listings lane, `BAND_STALE_AFTER_MS`); open violations grouped by brand product with card, kind, buybox seller, price (_kuponlu_ marked), card-level bound, gap %, duration; resolved in the last 7 days with the reason; Excel export of both. Dashboard: _Fiyat bandı ihlali_ card beside the brand figures, never without the staleness |
| `/settings/modules` | Modüller | Enable/disable the two modules (doc 17 §1.3) |
| `/settings/notifications` | Bildirimler | **Built 2026-11-17** (11.7): each channel's readiness as the worker sees it (never the credential), outbox counts per state, _Test gönder_ per channel (`settings.manage`), e-mail and SMS recipients one per line. Alarmlar shows each violation's delivery per channel, with the waiting reason on hover |
| `/settings/notifications` | Bildirimler | Channels, recipients, test send (doc 17 §6) |

together with the existing brand-audit screens (§12.2, §12.4). A module that is disabled has its
nav group hidden, its pages redirected to `/settings/modules` and its API routes refused (409);
with both enabled, a header switch (_Satış / Marka / Tümü_, default _Tümü_) chooses which group is
shown. The dashboard drops the seller's sections and warnings while the seller module is off, and
the Jobs screen marks a disabled module's jobs _Modül kapalı_ and refuses to run them. This **supersedes** the 2026-09-03 decision in §12.4
(_Panel ve gezinme_) not to hide groups per install type.

---

## 2. Dashboard

The first thing the operator sees. Answers **"is it working, and is it safe?"** — and, when the
answer is no, says what to do about it.

The list below used to be six equally-weighted bullets, and the screen was built the same way:
kill switches, budgets, phase counts, an alert list and a log side by side, leaving the operator
to combine them into a judgement. Rebuilt 2026-09-05 around the judgement itself. The content is
the same; the ranking is the point.

**Ordered by what the operator needs first:**

1. **Verdict** — one sentence stating the conclusion (_Her şey yolunda_ / _Çalışıyor — bakılması
   gereken N konu var_ / _Sistem düzgün çalışmıyor_ / _Sistem duraklatıldı_), with the three
   states that make it up as chips beside it: jobs running, price submission on/off, worker
   alive. Never one of the three alone — each is misleading without the others. Carries the
   last-refreshed time and a manual refresh, because the screen re-reads itself every 30s.
2. **Attention list** — everything an operator could act on _today_ that the system will not fix
   by itself, each row with the single link that acts on it. Explicitly empty-stated
   ("Şu an müdahale gerektiren bir şey yok") rather than absent. Admission rule: a deliberate
   configuration (automation switched off, a budget at 70%) is not a fault and does not appear.
   Sources include `/api/health`'s own warnings, passed through verbatim so this screen and
   `/jobs` cannot disagree about what is wrong.
3. **Safety switches** — the **price-submission** kill switch is operated here; it lives nowhere
   else. The **system pause** is _read-only_ here: it already sits in the header, one click from
   every screen (R-UI-9), and a second copy of it was one setting with two buttons and two
   confirmation wordings. Confirmation is asked only in the direction that lets real money move;
   stopping is always one click.
4. **Marketplaces** — per marketplace: kill-switch state (a badge) beside its action (a button),
   never one control whose label is its state. Update budget as _remaining_ first, with the
   consumed/allowance ratio underneath and a bar that turns amber below the reserve and red at
   exhaustion (`role="progressbar"` with a Turkish `aria-valuetext`). Health: last successful
   import, last buybox observation, last successful competitor scrape — all as elapsed time, not
   absolute clock time. Reachability and scrape failure rate are **not** shown: they live in the
   worker's memory and the web process cannot read them, and a permanent "bilinmiyor" row
   carries no information (see `/api/dashboard`'s header note).
5. **Phase distribution** — how many listings are in `SEEKING` / `CLIMBING` / `REFINING` /
   `OPTIMUM` / `BLOCKED`. A healthy system is overwhelmingly `OPTIMUM`. Each tile links to
   `/listings?phases=<phase>` (§4.5 cross-navigation); `BLOCKED` carries warning weight, the rest
   do not.
6. **Recent decisions** — the last N price changes: old → new with a direction mark, the reason
   in Turkish (from the `DecisionReason` enum, not the core's English `explanation`, which is
   built for the log and stays as the tooltip), and the submission outcome as a badge. No pager:
   the feed is bounded, and a control that can never page reads as a promise of more behind it.
7. **Brand audit** (§12.4) — drawn only when a brand is watched. Three summary numbers open; the
   per-brand table and the 30-day trend behind a `<details>`.
8. **System log** — the last 20 `app_events` rows at `warn` and above, in a `<details>`, closed.
   Named for what it is: it previously headed a section called _Aktif Uyarılar_ while the real
   open-alert count was a different number from a different table a few hundred pixels away.

**Rules this screen holds to:**

- A count is never shown without the freshness of the data behind it. Zero open alerts behind a
  scraper that has not succeeded in a day is "we have not looked", and reads as "nothing is
  wrong" unless something says otherwise first.
- No English enum reaches the screen. `price_submissions.state`, `DecisionReason` and
  `RepricingPhase` are translated in `apps/web/src/lib/labels.ts`, shared with the listing detail
  (§5) so the two cannot spell one fact two ways.
- Colour is never the only carrier of a state (WCAG 2.2 AA, 1.4.1): every badge, count and bar
  carries the word too.
- A failed refresh over a previously-loaded screen says so and stamps the data's age. Stale
  numbers under a green verdict are worse than no numbers.

## 3. Stock items (`/stock`)

Reworked 2026-09-06 (doc 15 §6, Phase 2.6) around this screen's stated task — **"Maliyetler doğru
mu?"** ("are the costs correct?"). Every listing's floor price (doc 02) is computed from a stock
item's `unitCost`; a zero or missing cost does not just look wrong here, it silently drops that
item out of automation (§below). The screen used to be one flat table with no way to find those
rows and no column preferences at all (R-UI-12 gap) — rebuilt around finding and fixing them.

**Ordered by what the operator needs first:**

1. **Stok Kalemleri** — the grid, with a search box (stock code / product name) and two problem
   filters ("Yalnızca maliyeti bilinmeyenler", "Yalnızca aşırı listelenenler") directly above it,
   since scanning for those two problems _is_ the primary task. Column preferences
   (`useColumnPrefs`, the same mechanism `/listings` uses) let the operator hide/reorder/resize
   columns and remember the result per browser.
2. **İçe Aktarma** and **Paket Düzenleyici** — both collapsed behind a closed `<details>` below the
   grid. Neither is part of the everyday cost-triage pass: import happens once per refresh cycle
   from the configured source, and bundle editing is occasional. Collapsing them stops two setup
   panels from competing with the grid for the first look at the screen.

**Grid columns** — Stok Kodu, Ürün İsmi, Birim Fiyat and Stok Miktarı are always visible; per
marketplace, Çarpan and Oto BB are visible by default (the two levers an operator actually edits)
and Satış Stok is hidden by default (supporting detail already surfaced by the row/cell
highlighting below); Kaynak is hidden by default (secondary — read occasionally, not scanned).
Çarpan and Oto BB are two independent columns, each saving through its own request, so hiding one
via the column menu never hides editing for the other.

| Column                   | Field                | Editable           | Default |
| ------------------------ | -------------------- | ------------------ | ------- |
| Stok Kodu                | `baseStockCode`      | no                 | visible |
| Ürün İsmi                | `name`               | manual source only | visible |
| Birim Fiyat              | `unitCost`           | manual source only | visible |
| Stok Miktarı             | `unitStock`          | manual source only | visible |
| `<Pazaryeri>` Çarpan     | `priceMultiplier`    | **yes**            | visible |
| `<Pazaryeri>` Oto BB     | `autoRepriceEnabled` | **yes**            | visible |
| `<Pazaryeri>` Satış Stok | derived              | no                 | hidden  |
| Kaynak                   | `sourceCode`         | no                 | hidden  |

**Row highlighting** (semantics preserved from the legacy app; colour is never the only carrier —
each also shows a labelled `Chip` in the relevant cell, not just a coloured row, per §10):

| Condition                                                 | Effect                                                                          |
| --------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `unitCost == 0`                                           | row red, Birim Fiyat cell shows a "Maliyet yok" chip — excluded from automation |
| Total offered across marketplaces > physical stock        | row amber, Stok Miktarı cell shows an "Aşırı listelenmiş" chip                  |
| Offered stock 0 on a marketplace while physical stock > 0 | that marketplace's Satış Stok cell shows a "Fırsat" chip                        |

**Actions:** add a stock item manually (the screen's one accent-styled primary action, in the
header) · import from the configured source, behind the İçe Aktarma section (with a preview of
the first 20 rows before committing) · edit column mapping for the Excel source · open the bundle
editor, behind the Paket Düzenleyici section · export the full catalogue to CSV regardless of the
current search/filter (the filters narrow what is _looked at_, not what leaves the app).

**Bundle editor:** add and remove members with quantity. No five-member cap.

**Six states:** a failed first load renders the shared `ErrorState` with **Tekrar dene**; a load
in flight says "Stok yükleniyor…"; a refresh that fails after the grid already has data (a pref
save, an import, a bundle save all trigger the same reload) leaves the existing rows on screen
behind a "may be stale" banner rather than going silent; the empty state names why nothing is
showing (no stock at all vs. no filter match) and, for the filtered case, offers **Filtreleri
Temizle**; each Çarpan/Oto BB edit disables itself and says "Kaydediliyor…" for its own round trip
and reports inline on failure — the Oto BB switch specifically reverts to its prior value on a
rejected save rather than showing a state the server never accepted.

---

## 4. Listings (`/listings`)

The main working surface. One grid, filtered by marketplace, virtualised and server-paged —
the legacy app loaded the whole catalogue into memory.

### 4.1 Columns

| Group       | Columns                                                               |
| ----------- | --------------------------------------------------------------------- |
| Identity    | Pazaryeri · Marketplace SKU · Stok Kodu · Ürün Adı                    |
| Cost        | Orj. Birim Fiyat · Birim Fiyat · **Dip Fiyat** · Komisyon             |
| Price       | Satış Fiyatı · Müşteri Fiyatı · PSF · Marj %                          |
| Stock       | Satış Stok · Fiziksel Stok                                            |
| Competition | Sıra · Buybox Fiyatı · **Buybox Mağaza** · 2. Fiyat · 3. Fiyat · Fark |
| Engine      | **Faz** · Optimum Fiyat · Son Karar · Son Gönderim Durumu             |
| Controls    | Oto BB · Fiyat Artır · Fiyat Düşür · Min Fiyat · Max Fiyat            |
| Status      | Satılabilir · Kilitli · Askıda · Kampanyalı                           |

**Competitor price, rating, name and dispatch time are separate typed columns.** The legacy
system packed them into strings like `"9.2 / SellerName"` and `"149.90 / 129.90"` and then
parsed them back to make decisions (doc 09 §12). This must not recur.

**Buybox Mağaza** (customer feedback 2026-08-25) is the store name of whoever currently holds
the buybox. It is sourced from `competitor_observations` — the scrape-sourced, reporting-only
archive (doc 05 §5) — never from `buybox_observations`, the API-sourced table the pricing path
reads. The two can disagree in staleness (a scrape can lag the last API poll) and the column is
allowed to show `—` when nothing has been scraped yet; it never blocks or delays a pricing
decision.

### 4.2 Row highlighting

| Condition            | Effect                                                       |
| -------------------- | ------------------------------------------------------------ |
| `price < floorPrice` | red — selling at a loss                                      |
| Locked / suspended   | grey, struck through                                         |
| `phase == BLOCKED`   | amber — cannot compete profitably                            |
| `canWinBuybox`       | green — floor is below the buybox price and we are not in it |
| `rank == 1`          | rank cell green                                              |
| `phase == OPTIMUM`   | subtle, no emphasis — this is the healthy state              |
| Cost unknown         | red outline, automation disabled                             |

### 4.3 Editable cells

| Column                             | Effect                                                                                                                  |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Satış Fiyatı                       | **Confirmation dialog**, then a manual submission through the normal outbox — pending / confirmed / failed shown inline |
| Satış Stok                         | Same                                                                                                                    |
| PSF                                | Same. Decimals preserved (the legacy truncated to integer, doc 09 §15)                                                  |
| Min Fiyat / Max Fiyat              | Local; enforced by the engine on the next decision                                                                      |
| Oto BB / Fiyat Artır / Fiyat Düşür | Local switches                                                                                                          |

A manual price edit **pauses automation for that listing** for a configurable period so the bot
does not immediately overwrite the operator, and says so in the UI.

### 4.4 Filters

Built structurally, never by string concatenation (doc 09 §20). Server-side.

- Text: marketplace SKU, stock code, product name, brand, category. Brand is filterable today via
  `brandId` (cross-navigation from `/brands`, §12.1) — a free-text brand/category search box on
  this screen itself is not yet built.
- Numeric with operator: commission, offered stock, physical stock, margin %
- Multi-select: marketplace, phase, last decision reason
- Tri-state booleans (true / false / any): in buybox · can win buybox · selling at a loss ·
  locked · blacklisted · at list price · campaign active · automation enabled · observation
  enabled (independent of automation — doc 07 §2.2)
- Saved filter presets

### 4.5 Cross-navigation

Selecting a stock item filters the listing grid to that base stock code — the legacy
double-click/Enter behaviour, preserved.

### 4.6 Bulk actions

Applied to the current filtered selection, with a confirmation showing the affected count:
enable/disable automation · enable/disable observation (independent of automation — doc 07
§2.2) · set min/max price · set price multiplier · force re-optimisation (reset phase to
`SEEKING`) · exclude from automation.

---

## 5. Listing detail (`/listings/[id]`)

Reworked 2026-09-06 (doc 15 §6, Phase 3.4) around R-UI-8 — **the current price must be
explainable without reading logs.** The panel layout stays the four sections below; what changed
is that loading/error now use the shared `LoadingState`/`ErrorState` kit (retry included), status
flags are `Chip`s instead of ad-hoc spans, elapsed time uses `Ago` everywhere the exact instant is
not itself the point, and the automation toggle follows the confirmation asymmetry (doc 15 §3.6):
turning it back **on** confirms, turning it **off** is one click — force re-optimisation always
confirms, since it is a one-off action with a real consequence, not a toggle direction.

Four panels.

**Now** — identity, cost breakdown (unit cost → cargo → commission → floor — no VAT step, doc 02 §0 — shown as a
waterfall so the operator can see exactly where the floor comes from), current price, a stated
margin over the floor (selling price − floor price, spelled out as a sentence rather than left for
the operator to subtract), stock, status flags as `Chip`s (a clean listing shows an explicit "Sorun
yok" chip rather than a bare dash), manual price override.

**Competition** — current ranked offers with name, price, customer price, rating, dispatch
time, stock where available, an "Excel'e Aktar" export; plus a price chart over time drawn from
`competitor_observations` (§6).

The chart is **readable point by point**: hovering it (or arrowing along it from the keyboard)
snaps to the nearest observation and shows, on that breakpoint, the buybox price, the runner-up
price, our own price, our rank and **who held the buybox at that moment** (customer feedback
2026-09-03). The seller comes from the rank-1 `competitor_observations` row at or before the
point — `buybox_observations` carries the winning price but no seller identity, and the two
tables are written by different jobs, so a point older than the first scrape is left
unattributed rather than borrowing the nearest name. A look with no observation breaks the line
instead of being bridged: a failed scrape must not read as a straight line through the missing
hours.

**Engine** — current phase, `lastGoodPrice`, `lastBadPrice`, `optimumPrice`, the invalidation
context snapshot, and **why the last decision was what it was**, in words. Buttons: force
re-optimisation (confirms), pause/resume automation (only resuming confirms — doc 15 §3.6), set
bounds (states "Kaydediliyor…" while the request is in flight).

**History** — every `price_submission` for this listing: decided at, old → new price, reason,
explanation, state, failure code and message if any, and the decision-time snapshot (cost,
floor, buybox price, rank, commission, VAT), an "Excel'e Aktar" export. This is what makes a
price explainable months later — `decidedAt` is the one absolute (not relative) timestamp on this
screen, deliberately: it is an audit record, where the exact instant is the point (doc 15 §3.3).

---

## 6. Competitor history (`/competitors`)

The reporting surface over the indefinitely-retained scrape data — the reason for storing it.

- **Price timeline** per listing: our price, buybox price, and each competitor's price over
  time, with our price-change events marked.
- **Seller presence**: which sellers appeared on a product and when; entries and exits.
- **Buybox share**: percentage of observed time each seller held the buybox, over a period.
- **Seller profile**: a given competitor across all our products — how often they appear, how
  aggressively they price, when they are active.
- **Observation coverage**: `scrape_runs` density, so the operator can see where data is thin.

Filters: date range, listing, stock code, marketplace, seller. Export to CSV/Excel.

**Buybox share is time-weighted when a single listing is selected**: each observation counts for
the interval until the next one, and stretches of no observation are excluded from the
denominator rather than attributed to the last-seen winner. Counting occurrences instead
over-weights busy periods — a product rescanned five times in an hour because prices were moving
would outweigh a quiet day that represents the same hour. Across many listings the figure stays
an occurrence count and says so on screen.

Every figure carries a **coverage badge**: attempts, successes, failure rate, average interval
and the last _successful_ scrape. This is not decoration. The live archive ran at a 52% scrape
failure rate before Playwright landed, with one hour at 128 failures and zero successes; the
seller counts from that window are not wrong so much as describing far less than they appear to.
Freshness is measured from successful looks only — a job failing every hour is not fresh data —
and a window with no successful scrape at all says so loudly rather than rendering an empty
table that reads as "no competitors".

First/last-seen are **observation** dates, shown with `≥`. "Seen from 12 August" means "absent at
the 11 August 21:00 scrape, present at the 12 August 09:14 one", not "started selling then".

Language throughout is **"listed at"**, never "sold at". We observe offers, not sales.

### 6.1 Sellers (`/competitors/sellers`)

The same archive along its other axis. §6 above answers "who is on this product"; this answers
"which of our products is this seller on, since when, and how do they price against us".

- **Seller list**: overlap (how many of our listings), offers recorded, buybox count and rate,
  average rank, price range, first/last seen. Ordered by overlap descending — "who do we compete
  with most" is not a separate report, it is this list's default order.
- **Seller detail** (`/competitors/sellers/[marketplace]/[ref]`): every product of ours that
  seller competed on, our price beside their range, plus the identity controls below.
- **Cross-marketplace overlap**: products of ours listed on more than one marketplace with the
  same competitor on more than one of them. CSV export.

Two identities have to line up for that last report, and **only one is automatic**: the product
across marketplaces is our own `base_stock_code`, but the seller across marketplaces is an
operator-defined group (doc 05 §5). An ungrouped seller therefore never appears in it, however
many marketplaces it trades on. Sellers whose _names_ coincide across marketplaces are offered
as suggestions to review and are never counted as matches.

Offers the marketplace did not attach a merchant id to belong to no seller here. They are
reported as a count beside the list rather than omitted, so the list is not read as exhaustive.

**Our own store is not a competitor.** We are one of the offers on our own listings, and the
archive records that on purpose — a rank means nothing without the offers it is a rank among.
But every seller-_centric_ report has to take us back out again, or we top it on 100% of our own
listings by construction, which is arithmetic rather than information. Our own figures are shown
as a separate line beside the list ("on N products, held the buybox M times"), because removing
us from "who are we up against" is right and losing "how are we doing" is not.

Identity comes from `marketplaces.merchant_ref` — the same field the repricer's own-offer filter
uses (doc 03 §6.5) — and never from the store's display name. That makes a wrong or missing
merchant ref invisible: the exclusion silently removes nothing and the screen looks merely
wrong. So the screen checks its own premise. We necessarily appear on our own listings, so if
the configured ref never appears in that marketplace's offers, the value is not the id the
marketplace publishes, and the screen says so and links to the setting instead of quietly
presenting us as our own biggest rival. A marketplace with no successful scrapes in the window
is reported as unobserved, not misconfigured.

The listing-centric **Buybox Payı** report (§6) still includes us, and should: on a single
listing "who holds the buybox, and for how long" is a question our own share is part of the
answer to.

Every figure on these screens is aggregated in SQL rather than fetched and totalled in the API
route. A seller-centric question spans every listing the seller appears on and has no natural
bound: at the 2,000-listing target one seller's 30-day profile is ~29,000 offer rows against a
20,000-row fetch cap, so counting in the route would answer confidently from part of the window.

### 6.2 Alerts (`/alerts`)

Competitor alerts are **reporting**. A rule never triggers a price change, and a failure in the
alert path never reaches a pricing decision (doc 07 §1.1's isolation, unchanged).

**Redesign pass, 2026-09-06 (doc 15 §6, Phase 2.3).** The information architecture below was
already right — staleness first, open conditions second, rules last — so this pass did not
re-rank sections. It replaced hand-rolled primitives with the shared kit (`PageHeader`, `Section`,
`EmptyState`, `ErrorState`, `LoadingState`, `Chip`, `ConfirmButton`) and closed three gaps the
baseline recorded: the initial load could show "Yükleniyor…" and a fetch failure on the same
line with no retry; five of the screen's timestamps (the two staleness banners, an alert's
first/last-seen, a seller's join time) were absolute instead of the relative "X önce" form doc 15
§3.3 requires elsewhere; and rule deletion used a raw `window.confirm` instead of the shared
`ConfirmButton`. The alert-rule label vocabulary (scope/subject/predicate/threshold) already lived
in `apps/web/src/lib/labels.ts` before this pass (moved there in Phase 1b). The CSV export still
prints absolute timestamps deliberately — a saved file is read later, when a relative time would
already be wrong.

An alert is a **state**, not a log line. "Seller X appeared" is an event; "seller X is still
below your floor" is a condition with a beginning, a duration and an end, and the second is what
an operator acts on. So the screen shows open conditions, each with when it started, when it was
last confirmed, and the offers that prove it.

**Rule shape** — one sentence with four blanks, so a new alert kind is an enum value rather than
a migration:

| Blank     | Values                                                      |
| --------- | ----------------------------------------------------------- |
| Scope     | one listing / one stock code / one marketplace / everything |
| Subject   | one seller / a seller group / anyone                        |
| Condition | is present / is priced below                                |
| Threshold | a fixed amount / our price / our floor / a % below ours     |

Thresholds are `bigint` kuruş; a fixed threshold is money like any other. Fixed thresholds are
supported because some products have a floor the market itself enforces and someone breaking it
is the signal — but they go stale and nobody revisits them, so a fixed rule is displayed with a
standing reminder that the market may have moved away from it.

**The rule editor refuses rules that cannot fire.** An alert rule does not fail loudly; it fails
_silently_. A rule naming a mistyped stock code, an archived listing or a seller never seen
saves cleanly, lists cleanly and simply never matches, and the operator then reads an empty
alerts screen as "nothing is wrong". Every reference is therefore resolved against the database
before the rule is stored, and one that does not resolve is rejected with the reason. For the
same reason the rules list names the _target_ — the product, the marketplace, the seller — and
shows `(bulunamadı)` where a reference has since gone away.

Targets are picked, not typed: listings by product search, sellers and groups from what the
scrapes have actually recorded. The one free-text target is the stock code, which is checked
against `stock_items` on save.

A **seller** subject is matched by marketplace seller ref alone, and the same digits can be two
unrelated companies on two marketplaces. Where a ref is recorded on more than one marketplace
the editor requires the scope to bound it to one (or to a single listing, which is on one).
Asserting that two refs _are_ one company is what a seller group is for, and that stays a
deliberate operator act (§6.1).

**Money is typed in lira and echoed back before saving.** The input takes Turkish notation with
a comma for kuruş; a dot is only accepted as a thousands group, so `400.50` is rejected rather
than read as ₺400.500. The parsed amount is shown under the field as the operator types, because
a threshold wrong by 1000× saves without complaint and then never fires.

**One breach, one row.** A rule about _anyone_ keys per listing and carries its offenders as
children, each with its own joined/left timestamps. A market-wide collapse is one dashboard row
that opens to show six sellers, not six rows to reassemble. A seller joining an already-open
breach updates that alert rather than opening another — but the join is timestamped, so it can
drive a notification later without becoming a separate row.

**Quiet period.** After an alert resolves, the same target stays silent for a rule-configured
interval. Without it a competitor oscillating around the threshold reopens an alert every cycle
until the operator stops reading the screen.

**Evidence.** Each alert stores the offers, prices, ranks and threshold as they stood when it
fired, including _which price field_ the comparison used (`finalPrice` where published, `price`
otherwise). It is held on the alert rather than looked up later because
`competitor_observations` is pruned at 90 days and the offers behind an old alert would
otherwise simply vanish.

**Staleness is the loudest thing on the page.** Zero open alerts beside a scraper that has not
succeeded in a day is not "all clear", it is "we have not looked", and the two are
indistinguishable unless the screen says so. The per-marketplace freshness banner is measured
from successful scrapes only, and the dashboard tile never shows the open count without it.

An alert is never opened or resolved by a failed scrape: a page we could not read tells us
nothing about the condition, and resolving there would report "all clear" on the strength of a
network error.

---

## 7. Jobs (`/jobs`)

Run history with state, duration, item counts and errors. Per job: schedule (operator-editable,
§7.3), status, last run, next run, enable/disable, run-now. Queue depth and currently-claimed
jobs. Circuit-breaker state per marketplace with a manual reset.

### 7.1 Live run state

The worker and the web app are separate processes (doc 10 §2), so **a run is only observable
through the rows the worker writes.** The screen polls: fast (~1.5s) while anything is queued,
running or expanded, slow (~15s) otherwise, and not at all while the tab is hidden.

- **Run-now acknowledges immediately.** Pressing _Çalıştır_ enqueues a `job_queue` row; the
  worker's scheduler needs up to one tick (doc 07 §8) to claim it. The button reports
  _Kuyruğa alındı_ for that gap rather than snapping back, and gives up after ~20s — a click
  the worker never acknowledges means the worker is down, and the screen must say so.
- **Run-now is disabled while the job is queued or running**, derived from `job_queue` and
  `job_runs`, not from local UI state. So it survives a page reload and covers a run this
  browser did not start. A second concurrent `ScrapeCompetitors` in particular is exactly the
  aggressive pattern api-references §1.6 warns about.
- **Durum** column: _Çalışıyor_ (with `items_done`/`items_total`), _Kuyrukta_, or _Boşta_.

### 7.2 Run detail (_Detaylar_)

Expands in place under the job's row, showing that run's progress and the events it logged.
Shows the live run when there is one, otherwise the last finished one — "what did the last run
actually do?" is the same question.

- Progress bar from `job_runs.items_done`/`items_total`; indeterminate until the handler
  reports a total, because a job that has not yet decided how much work it has is not at 0%.
- The item in flight, from `job_runs.current_item` — for `ScrapeCompetitors`, the stock code
  and product name of the page being fetched, reported **before** the fetch, since the wait is
  what the operator is watching.
- `items_ok`/`items_failed` only once the run has settled: `finish` writes them at the end, so
  showing them mid-run would read as "everything failed".
- A stall warning when a `running` row's `progress_at` has gone quiet for ~45s. A
  rate-limited scrape is _meant_ to be slow; a silent one usually means the worker died.
- The run's `app_events`, at `debug` and above, newest last. doc 07 §7's "per-failure silence"
  governs _alerting_, not the diagnosis this panel exists for.

Progress is **reporting only**: a handler that never reports one is fully supported (its panel
shows counters without a bar), a failed progress write never fails the run, and no decision
anywhere may branch on it.

**Tarama Hızı** (doc 08 §12): per-marketplace requests/minute and burst for the reporting-only
competitor scrapers, editable and audited like every other setting. Shows the effective value
(a stored override, or the compiled default when none is set) and whether it is currently
overridden. Takes effect on the worker's next restart — the UI says so, rather than implying an
immediate effect it cannot deliver.

### 7.3 Cadence editing (doc 07 §8.1, R-JOB-2)

The catalogue table's _Sıklık_ column is a numeric field (seconds), one per cadence-driven job
(every job in doc 07 §1 except `ImportBundles`, which has no cadence at all and shows "Yalnızca
manuel" instead). Next to it: the currently effective value in human units (`formatCadence`,
e.g. "30 dakikada bir"), a _Kaydet_ button, and a _Varsayılana dön_ button that only appears once
an override is stored — clearing it is a distinct action from typing the default value back in,
since only the former lets the operator later tell "no override" from "override that happens to
match default". A note above the table repeats the same restart-to-apply honesty §7.2 already
gives the scrape rate limit: a saved cadence takes effect on the worker's next restart, not live.

_Sonraki Çalışma_ is computed from the cadence the **running worker** booted with, never from the
stored setting. Saving an override used to move that column immediately while the worker kept
firing on its old interval — the screen predicting runs at times nothing would run at, one column
away from the note saying the change needed a restart.

Where the two disagree the row carries a persistent warning — _"Kaydedildi, henüz geçerli değil —
worker <x> çalışıyor. Yeniden başlatın."_ Persistent is the point: the transient "Kaydedildi"
confirmation vanishes on the next reload, so an operator who saved yesterday had nothing left
telling them the value was not in effect. The state is derived server-side (`pendingRestart` on
`GET /api/jobs`) from the same comparison, so it cannot drift from the badge.

**Worker'ı Yeniden Başlat** sits above the table, next to that note, and carries a count of the
pending changes when there are any (`3 bekleyen`). It restarts the worker in place — not the
`BuyBoxApp` service — so this page keeps its connection and shows the outcome; see doc 07 §8.1
for why that distinction is what makes the button possible at all. It exists because the
documented way to apply a cadence was `Restart-Service BuyBoxApp` from an elevated PowerShell
prompt, which is not an action an operator will take to change how often a job runs. When jobs
are running the button says so — they are drained, not killed, so the click takes as long as the
longest in-flight handler. Where no worker runs in this process (a standalone `apps/worker`
deployment) the route answers 409 saying which, rather than reporting a restart of nothing.

### 7.4 Section order and the six states (doc 15 §6, Phase 2.1)

Reworked 2026-09-06 around the screen's stated task — "is a job stuck, and why?" — rather than
the order its endpoints happen to answer in:

1. **İş Kataloğu** first — it is where triage starts.
2. **Devre Kesici** ranks above **Kuyruk Derinliği ve Alınan İşler**: a tripped circuit breaker is
   a direct answer to "why is this stuck", the queue counters are supporting detail.
3. **Tarama Hızı** sits collapsed behind a closed `<details>`, labelled "gelişmiş ayar" — a
   reporting-only rate limit tuned when 403s show up, not information an operator scans on a
   normal pass, and it no longer competes with the sections above for attention.
4. **Çalışma Geçmişi** stays last — history, not triage.

The primary load (`GET /api/jobs`) now follows doc 15 §3.2 in full: a failed first load renders
the shared `ErrorState` with **Tekrar dene**, and a poll that fails _after_ the screen already has
data leaves that data on screen behind a "may be stale" banner rather than going silent. Before
this fix the loading check ran ahead of the error render, so a failed first load left the operator
on a permanent "Yükleniyor…" with no error visible and no way to retry short of reloading the
page.

---

## 8. Events (`/events`)

Persisted, filterable replacement for the legacy transient text box. Filter by level,
marketplace, listing, job run, date range, code. Each row links to its listing or job run.

---

## 9. Settings (`/settings/*`)

| Page            | Contents                                                                                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Marketplaces    | Enable/disable, merchant ref, credentials (write-only, with a Test button), capabilities                                                                                 |
| Fees            | Per marketplace, effective-dated. Default commission rate, cargo bands, expenditure bands — no VAT fields (doc 02 §0). **Live floor-price preview** for a sample cost |
| Policy          | Per marketplace: steps, tolerance, seek strategy, sole-seller margin, stock mode, low-stock guard, settle duration, poll interval, concurrency, daily budget and reserve |
| Product sources | Choose and configure; column mapping for Excel; Test; ERP options shown disabled as "yakında"                                                                            |
| Retention       | Per-table windows (doc 05 §10)                                                                                                                                           |
| Database        | Engine, connection, schema version, migration status                                                                                                                     |
| Users           | Users, roles, sign-in log — `users.manage` only (§10.4, doc 18). Added 2026-09-27                                                                                        |

Every change is audited and shows who changed it, when, and from what.

**Policy screen grouping (doc 15 §6, Phase 4.5, 2026-09-07).** The 18-field policy form is grouped
into four sections rather than laid out as one flat list — **Strateji** (coarse step mode/percent,
refine tolerance, seek strategy, undercut-by, seek-step, sole-seller margin), **Kâr Koruma**
(low-stock guard enabled/threshold/margin), **Stok** (stock mode, minimum physical stock), and
**Hız ve Bütçe** (settle duration, competitor price delta, poll interval, concurrency, budget
reserve). The per-marketplace `enabled` automation switch is shown separately, above the groups: it
is the one control on this screen that submits live prices, so turning it **on** is confirmed
(§3.6) while turning it **off** is one click. This closes a prior gap where nine of the eighteen
fields (`coarseStepMode`, `seekStrategy`, `undercutBy`, `seekStep`, `lowStockThreshold`,
`lowStockMarginPct`, `stockMode`, `minPhysicalStock`, `competitorPriceDelta`) had no input control
at all and were silently re-saved with whatever value the setup wizard had last written.

**Coarse step amount (2026-11-18).** The coarse step field follows the mode: **Kaba Adım (%)** in
`percent` mode, **Kaba Adım (₺)** in `absolute` mode (doc 03 §3). The amount is parsed exactly to
kuruş (`bigint`; dot or comma decimal), and a zero, empty or negative step is refused on the
screen and by every route that stores or previews a policy — until this date the `absolute` mode
had no amount field and the routes stored a hard-coded 0, so a price never climbed.

**Write-only credential fields mean one thing everywhere on these pages: a blank field keeps its
stored value.** Saving has always worked that way; so must the Test button. Added 2026-09-02,
after a live install where it did not — the test route built its adapter from the posted form
alone, so pressing "Bağlantıyı Test Et" without retyping anything tested empty strings and
reported `Trendyol API 404 on /product/sellers//products/approved?page=0&size=1`. An empty
`sellerId` collapsing into a double slash, shown to the operator as though Trendyol had rejected
credentials that were in fact stored and working.

Two rules follow, and `lib/credential-merge.ts` is where both live:

- **A test with nothing typed tests what the jobs use.** That is the question the button is being
  asked. Typed fields win over stored ones; blank fields are dropped rather than merged, so a
  half-filled form can never blank a stored credential.
- **A missing credential is named, not sent.** Hepsiburada got this free from its schema;
  Trendyol had none, so an incomplete set reached the API and came back as a bare HTTP status
  naming nothing anyone could act on.

Fee and policy edits offer **"preview impact"**: run the engine in shadow over the current
catalogue and report how many listings would change price and by how much, before saving.

**Tier D consistency pass (doc 15 §6, Phase 5, 2026-09-07).** Marketplaces, Product sources,
Retention, Database, `/license` and `/brands` were brought onto the shared kit and the six-state
contract (§3.2 of doc 15) without changing what any of them ask for or return — every primary
load that used to fail silently (a bare `.catch(() => undefined)`, or on `/license`, no error
handling at all) now shows a message and a "Tekrar dene" button, and every screen states what it
is doing while loading rather than jumping straight to an empty-looking form. Marketplaces'
per-marketplace **Etkin** switch gained the same confirm-on-enable/one-click-disable asymmetry
already used on `/settings/policy` (§3.6): turning a marketplace on lets the background jobs
start submitting real prices to it, so that direction is confirmed; turning it off is not.
`/brands` now renders its marketplace column through the shared `MARKETPLACE_LABELS` map instead
of the raw `trendyol`/`hepsiburada` code (R-UI-11). `/settings/database` carries no destructive
action, so §3.6 does not apply there — checked deliberately, not an oversight.

| ID      | Requirement                                                                                                                                                              |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R-UI-1  | Money is `bigint` kuruş internally; formatted in Turkish locale only at display                                                                                          |
| R-UI-2  | Competitor attributes are separate typed fields, never composite strings                                                                                                 |
| R-UI-3  | Marketplace-pushing edits confirm, show pending/succeeded/failed, and never truncate decimals                                                                            |
| R-UI-4  | Filters are built structurally and executed server-side                                                                                                                  |
| R-UI-5  | Grids are server-paged and virtualised                                                                                                                                   |
| R-UI-6  | The operation log is persisted and filterable                                                                                                                            |
| R-UI-7  | Long operations report coherent progress and are cancellable                                                                                                             |
| R-UI-8  | Every listing's current price is explainable from the UI without reading logs                                                                                            |
| R-UI-9  | Kill switches are reachable within one click from any screen                                                                                                             |
| R-UI-10 | The UI works against all three database engines with no behavioural difference                                                                                           |
| R-UI-11 | Interface language Turkish; number and date formatting Turkish locale                                                                                                    |
| R-UI-12 | Every table screen's columns can be shown/hidden, reordered and resized, remembered per browser via `localStorage`; server-sortable columns are sortable from the header |
| R-UI-13 | Every table screen offers a CSV ("Excel'e Aktar") export of what the grid currently shows, honouring the active filters                                                  |
| R-UI-14 | A product is named `Marka - Ürün Adı` wherever it is shown, on screen and in exports                                                                                     |

Column customisation (R-UI-12) lives in `useColumnPrefs`/`ColumnMenu`/`ResizableTh`
(`components/table.tsx`) and is wired up on `/listings` as the reference implementation
(customer feedback 2026-08-25), and also on `/stock`, `/tracked-products`, `/competitors/sellers`
and its seller-detail sub-page (`/competitors/sellers/[marketplace]/[ref]`), `/watched-brands`,
`/watched-brands/sellers`, `/events`, and `/jobs`'s run-history table (added 2026-09-07; the same
screen's job catalogue and circuit-breaker tables are deliberately exempt — see the doc comment
above `RUN_HISTORY_COLUMNS` in `jobs-client.tsx` for why). Deliberately **not** wired up
elsewhere, each for a stated reason recorded in that screen's own file rather than left silent:
`/brands` (three columns, each the reason the row exists), `/competitors` (six small
listing/seller-scoped analytics tables, not an operator grid), `/watched-brands/comparison` (one
row per brand the operator picked to compare — never a browsable catalogue) and
`/watched-brands/policy` (its last column is the verdict action itself, and "Satıcı" already
carries the row's identity). List current as of the Phase 7 sweep (`docs/15-ui-redesign-sweep-
report.md` §2.4) — re-check with `grep -rn "useColumnPrefs[<(]" apps/web/src/app` before trusting
this paragraph on a much later date.

CSV export (R-UI-13) is `lib/csv.ts`'s `downloadCsv`, wired up **client-side** (from data already
loaded in the browser) on `/stock`, `/alerts`, `/competitors`, `/competitors/sellers` and its
seller-detail sub-page, `/events`, `/watched-brands`, `/watched-brands/comparison`,
`/watched-brands/cross-marketplace`, `/watched-brands/policy`, `/watched-brands/sellers`,
`/watched-brands/findings`, `/brands`, and `/jobs`'s run-history table (the currently filtered
page, not the unbounded log — see that export's own comment), and **server-side** on `/listings`,
`/listings/[id]`, `/tracked-products` and `/tracked-products/[id]` (the two list screens capped at
5,000 rows — see the comment on `CSV_EXPORT_LIMIT` in either route for why the per-row enrichment
is skipped in the export). Re-check with `grep -rln "downloadCsv" apps/web/src/app` before
trusting this list on a much later date — it drifted stale once already (Phase 7 sweep, above).

The distinction matters: a client-side export can only offer what is on screen, so it is right
only for a screen whose endpoint already returns the whole bounded result. `/listings` and
`/tracked-products` are server-paged, so their exports run the **same filters** against the
database and return the whole filtered set — the grid's 50 rows and the export's 5,000 come
from one `filterParams()` in the client, precisely so the two cannot disagree.

**Saved filter presets** (§4.4) are `useFilterPresets` in the same module, added 2026-08-28 and
first used on `/tracked-products`. Same storage contract as column preferences and for the same
reason: a filter set is a working habit, not shared configuration — two operators on one install
want different shortlists and neither wants the other's. Should presets ever need to be shared
between people, that is a different feature with a different home (a settings table), not a
widening of this one.

Product naming (R-UI-14) is `lib/product-name.ts`'s `withBrand`, applied **server-side in the API
routes**, not per screen: the brand lives on `listings.brand_id` (§12.1) while the title lives on
`listings.product_name`, and composing once at the route means the grids, the detail screens and
the CSV exports cannot drift apart. See §12.3.

---

## 10. Sign-in, account and users (doc 18, specified 2026-09-27)

Not built; Phase 12. The rules behind every screen here are in doc 18. This section covers only
what the screens show and ask.

### 10.1 Sign-in (`/login`, `/login/mfa`)

- **Sign-in:**
  - Fields: _Kullanıcı adı_, _Parola_, button _Giriş yap_. Nothing else: no "forgot password"
    link, because resetting a password is an administrator's job (doc 18 §1).
  - A failure always shows _Kullanıcı adı veya parola hatalı._, including when the account is
    locked (doc 18 §3.3).
- **Second factor:**
  - The user chooses among the methods they have enrolled: _Doğrulama uygulaması_ or
    _SMS ile kod_. SMS is shown only when a provider is configured and the user's number is
    verified. There is also _Kurtarma kodu kullan_.
  - A 6-digit code field with `autocomplete="one-time-code"` and `inputmode="numeric"`.
  - The SMS option shows the last two digits of the number (`+90 5•• ••• •• 47`) and a resend
    button with a countdown.
  - _Bu cihazı 30 gün hatırla_ is a checkbox, unticked by default.
- **Mandatory enrolment:** a user who must have a second factor and has none (doc 18 §5.1) goes
  straight from the password to enrolment. There is no way past it except _Çıkış yap_.
- **Standalone layout.** These screens do not use the app shell: no navigation, no kill-switch
  bar. Nothing on them is useful before sign-in.

### 10.2 First administrator (`/bootstrap`)

- **The explanation**, in Turkish: this install has no administrator yet. The setup token is in
  `<data dir>/bootstrap-token.txt`; the page names the actual path on this platform.
- **The form:** _Kurulum anahtarı_, _Kullanıcı adı_, _Ad Soyad_, _Parola_, _Parola (tekrar)_.
- **After success:** sign in, then go to second-factor enrolment on a network install, or to
  `/license` or `/setup` on a local one.

### 10.3 Own account (`/account`)

Reached from the user's name in the header. Four sections:

- **Parola:** current password, new password, and the new one again. Saving signs the user out
  of every other session, and says so first.
- **İki adımlı doğrulama:**
  - _Doğrulama uygulaması_: enrol with a QR code, the key as text and a confirmation code. Or
    remove it.
  - _SMS_: number entry, a verification code, then enabled. Or remove it. Hidden when no provider
    is configured.
  - _Kurtarma kodları_: how many remain, and _Yeniden oluştur_, which shows the new codes
    **once**, with _Kopyala_ and _İndir (.txt)_.
  - Removing the last method on a network install is refused, and the screen says why.
- **Oturumlar ve cihazlar:** the user's sessions (shortened user agent, address, last seen) and
  their trusted devices. Each can be ended, and _Tüm cihazlardan çıkış yap_ ends all of them.
- **Summary:** role and last sign-in, read-only.

### 10.4 Users (`/settings/users`, `users.manage`)

- **The grid:** _Kullanıcı adı_, _Ad Soyad_, _Rol_, _Durum_, _2 adımlı_ (which methods), _Son
  giriş_, _Kilitli_. Shared kit, R-UI-12 and R-UI-13, like every table screen.
- **Actions per row:**
  - _Rolü değiştir_.
  - _Devre dışı bırak_ / _Etkinleştir_.
  - _Parolayı sıfırla_: the administrator types a temporary password; the user must change it
    at their next sign-in.
  - _2 adımlı doğrulamayı sıfırla_.
  - _Kilidi kaldır_.
  - Each is confirmed (doc 15 §3.6), because each can lock someone out.
  - The last-administrator rule (doc 18 §6.3) disables the controls that would break it, with
    the reason in a tooltip. It does not hide them.
- **_Yeni kullanıcı_:** username, display name, role and a temporary password. The phone number
  is optional; the user verifies it themselves from `/account`.
- **The roles, explained on the screen.** A short read-only table of the three roles and what
  each can do (doc 18 §6.2), so that choosing a role does not require this document.
- **_Giriş kayıtları_ (`/settings/users/activity`):** the `auth_events` log. It can be filtered
  by user, event and date, and exported.

### 10.5 Everywhere else

- **The header** shows the user's display name and role, and _Çıkış yap_.
- **Controls the user lacks permission for are not rendered**: a viewer sees no editable price
  cell and no bulk actions. Where hiding would confuse, the control is disabled with
  _Yetkiniz yok_. Either way this is a courtesy; the handler refuses regardless (doc 18 §7.2).
- **The kill switch stays one click away** (R-UI-9) for the roles that hold `automation.stop`:
  Yönetici and Fiyat Yöneticisi.
  - A viewer sees the switch's state but cannot change it. The control is disabled, not
    missing, so the viewer can see whether the bot is running.
  - The product owner decided on 2026-09-27 that İzleyici cannot stop the bot.
- **"Who changed this"** (§9, the settings audit, the listing's price history) shows display
  names. Rows from before sign-in show _Operatör (eski kayıt)_.

---

## 11. Theme — Lacivert (light and dark)

On 2026-11-03 the product owner chose a visual redesign of the whole app (spec
`docs/superpowers/specs/2026-11-03-ui-redesign-design.md`) in the **Lacivert** palette, with a
matching dark theme. The Lacivert dark theme **replaces** the neon dark direction ("Option 2 —
Yüksek Kontrastlı Veri Paneli", chosen 2026-08-18), which is retired. Lacivert was chosen because
a blue accent separates most clearly from the red / amber / green status colours that carry
meaning in this app.

The tokens live in `globals.css` and nowhere else. The full value tables are spec §3.2 (changed
values) and §3.3 (new tokens); the headline values are:

| Token | Light | Dark |
|---|---|---|
| `--color-bg` | `#F4F6F9` | `#0B1220` |
| `--color-surface` | `#FFFFFF` | `#111A2E` |
| `--color-text` | `#111B2E` | `#E6ECF5` |
| `--color-muted` | `#56627A` | `#93A0B8` |
| `--color-accent` | `#2B59C3` | `#3366D6` |
| `--color-link` | `#2B59C3` | `#8FB0F5` |
| `--color-danger` | `#B42318` | `#F97066` |
| `--color-warning` | `#9A5B00` | `#F5B544` |
| `--color-success` | `#1E7A46` | `#47CD89` |
| `--color-sidebar` | `#14213D` | `#070D1A` |

The sidebar is dark navy in both themes, so it has its own `--color-sidebar*` tokens. Tables sit
inside surface cards with a `--color-thead` header row — the _surface-2_ that the neon direction
listed and never implemented is this token.

The toggle mechanism is unchanged: a `data-theme` attribute plus a stored preference, stamped on
`<html>` before first paint by the inline script in `theme-init-script.ts`, with the
`prefers-color-scheme` media query covering "Sistem". The dark palette is applied twice, once per
mechanism; `theme-tokens.test.ts` fails if the two blocks drift apart.

**Contrast is enforced by a test, not by an audit.** `apps/web/src/app/theme-tokens.test.ts`
reads `globals.css` and fails the build unless, in both themes: every status hue clears 4.5:1 on
`--color-bg`, on `--color-surface` and on its own `-bg` tint; every `-ink` clears 4.5:1 on its
solid fill; `--color-muted` and `--color-link` clear 4.5:1 on both grounds; and the sidebar text
clears 4.5:1 on the sidebar.

### 11.1 Colour sweep and contrast audit (2026-08-26, history)

This audit was done against the retired neon palette and the old slate light palette. Its sweep
result still holds — no screen names a colour except through a token — and the contrast rule it
established is now the test above.

Every `.tsx` under `apps/web/src` was swept for colour that does not come from a token — Tailwind
palette utilities (`bg-white`, `text-gray-500`, …), hex and `rgb()`/`hsl()` literals, and inline
`style` colour props. **There are none**: the only colour any screen names is a
`…-(--color-…)` token, and the shared price chart passes tokens through `stroke` and through the
inline `background` of its markers and legend swatches. Nothing needed changing for the sweep
itself.

The token pairs were then measured for WCAG AA contrast (4.5:1 for body text) in both themes —
each status hue on `--color-bg`, on `--color-surface`, on its own `-bg` tint and on `--color-hover`,
each `-ink` on its solid fill, and `--color-muted` on every surface it lands on:

- **The dark palette passes**, mostly comfortably (status hues 5.5–11:1).
- **The light palette's warning and success failed outright** — `#d97706` and `#16a34a` measured
  3.0–3.3:1 everywhere, including white `-ink` on the solid fill, because both are read as text
  far more often than they are used as a fill. Both moved one step darker, to the 700 weight
  (`#b45309`, `#15803d`), and `--color-danger` went with them (`#dc2626` → `#b91c1c`, which was
  the one that dipped to 4.41:1 on its own tint) so the three behave as one family. Every light
  pair now clears 4.5:1.
- **Left alone, deliberately:** `--color-muted` reaches 4.34:1 in its worst composite (light
  mode, on a hover row or a danger tint) and 4.44:1 in dark (on the success tint). Darkening it
  would touch the ~230 places muted text is used and flatten the hierarchy against
  `--color-text`, to close a gap of under 0.2. Revisit only as part of a deliberate pass on
  secondary text.

When adding a status colour or changing one of these, hold the rule the light palette's comment
in `globals.css` states: at or above 4.5:1 on `--color-bg`, on `--color-surface` and on the hue's
own `-bg` tint, with `-ink` clearing 4.5:1 on the solid fill.

**Native form controls (customer feedback 2026-08-25):** `<select>`'s closed box picked up the
token colours because we style it directly, but its open dropdown list is rendered by the
browser/OS and was still following the light UA default even under the dark palette — the
missing piece was the `color-scheme` CSS property, which nothing in `:root` declared. Fixed by
setting `color-scheme: light` on the default `:root` and `color-scheme: dark` in both places the
dark palette is applied (the `prefers-color-scheme` media query and `[data-theme='dark']`), so
native chrome (`<select>` popups, scrollbars, default control borders) tracks the same theme as
everything else on the page. Any other native, browser-rendered control found off-palette later
belongs to this same gap, not a new one.

**Follow-up (customer feedback 2026-08-26):** `color-scheme` was necessary and not sufficient.
The dropdown list came back a second time — dark box, but options in dim, near-illegible text —
because Tailwind's preflight resets `select` to `background-color: transparent`, and the popup
takes its colours from the `<select>`'s own computed background and colour. A control with no
background of its own leaves the browser to pick, and it picked the platform default. Fixed in
`globals.css` by painting `select`, `option` and `optgroup` with `--color-surface`/`--color-text`
directly — once, globally, since every filter on every screen is a bare `<select>` carrying only
border and spacing classes, and repeated on `option`/`optgroup` because Windows needs the rows
painted explicitly rather than inheriting from the control. The lesson generalises: for a
browser-rendered control, `color-scheme` sets the _theme_ but only an explicit
background/colour on the element sets the _palette_.

---

## 12. Customer feedback backlog (2026-08-25)

Both items below were proposals as of the first pass through this backlog; the product owner
picked a direction for each (2026-08-25, recorded via the options below) and both are now
**built**. Kept here as the design record — read this before touching either area again.

### 12.1 Brand/category browsing — built

_"Pazaryerlerindeki marka ve kategori bilgileri gelmeli. Marka/kategori üzerine basınca o
markaya ait ürünler görünmeli."_

Decided: **normalised `brands`/`categories` reference tables** (doc 05 §4), not a denormalised
column on `listings`, and **a dedicated `/brands` screen** (§1 above) rather than a filter-only
approach — both picked as the recommended option when reviewed.

Sourced from Trendyol's product filter response (api-references.md §1.4 — `brand{id,name}`,
`category{id,name}`), the same call `ImportListings` already makes; no new marketplace call.
Hepsiburada's Listing service has neither field (api-references.md §2.4), so `brandId`/
`categoryId` stay `null` there — not faked, not backfilled from anywhere else.

`/brands` lists every brand with its (non-archived) listing count, descending; clicking one
navigates to `/listings?brandId=…`, which the Listings screen seeds into its own **brand
dropdown** in the filter bar rather than leaving as hidden query-string state. (The first cut
showed it as a dismissible chip instead; that was replaced on 2026-08-26 because an operator
already on the Listings screen had no way to narrow by brand without leaving it and coming back.
Link and dropdown share one piece of state, which is what stops the visible control and the
filtered grid from disagreeing.) `/categories` was not built as a separate screen
in this pass — `categoryId` is captured and filterable via `listingsRepo.queryListings`, but has
no browse UI yet. Copy the `/brands` pattern if that screen is wanted later.

### 12.2 Competitor tracking for products we don't sell — built (v1: add-by-link)

_"Satılmayan / ürün kartına girilmemiş ürünlerde de rakip takibi yapılabilmeli... sadece ürün
linki ile ekleme yapılabilmeli."_

Decided: **a new `tracked_products` table** (recommended option), refined during implementation
into **its own parallel `tracked_product_observations` table** rather than the originally
sketched "nullable `listings.competitor_observations.listing_id` + parallel
`tracked_product_id`" — see doc 05 §5's `tracked_products` entry for why: it keeps
`competitor_observations` and every query built against it (`observationsAsOf`, the §6/§6.1
reports) completely untouched, and makes the pricing-path isolation _structural_ rather than a
guard someone has to remember to write — `Reprice`/`ObserveBuybox` (doc 07 §2.1/§2.2) query
`listings` alone, and a tracked product has no row there at all, in any shape.

Also decided: **v1 ships add-by-link only** — no brand-wide search UI. `parseProductLink`
(`packages/adapters/src/parse-product-link.ts`) turns a pasted Trendyol or Hepsiburada product
URL into a `ProductPageRef` offline (no request); `/tracked-products` is the list + add form.
Scraping runs as the last step of each per-marketplace `ScrapeCompetitors` run
(`pipeline/scrape-tracked-products.ts`), isolated by its own `try`/`catch`, and is subject to
the same "disabled by default" switch as the rest of that job (doc 07 §7) — there is no separate
toggle for tracked products.

**Deferred, not decided against:** brand-wide search (picking a product from a marketplace
brand's full catalogue rather than pasting a link) needs the public brand-page source
(trendyol-merchants-scraping-guide.md), not the authenticated Product Integration API — that API
only sees our own catalogue. Revisit as a follow-up if link-only proves too manual in practice.

**Detail screen `/tracked-products/[id]`** (customer feedback 2026-08-25, follow-up: _"onların da
aynı şekilde `/listings/[id]` tarzı bir ekranı olsun ve bütün satıcılarının fiyatlarını ve
stoklarını görmek istiyorum"_). Every seller was already being recorded — `scrapeTrackedProducts`
writes one `tracked_product_observations` row per offer per look — and the list screen was showing
only the rank-1 row, so this screen surfaces what was already there rather than collecting
anything new.

Four things the listing detail (§5) has that this one deliberately does **not**: the cost
waterfall, the engine panel, the manual-price form and the min/max bounds. We do not sell this
product, so there is no cost, no engine state and nothing to submit — the screen is
reporting-only, in the same sense as §6.

What it shows: a _Şu An_ summary (buybox seller and price, cheapest offer, seller count, total
visible stock, last look and its status), a **sellers table** — rank, seller, price, price move
since the previous look, customer price, stock, last seen — and a buybox price history drawn
with the same dependency-free chart component §5 uses, hover readout included: buybox and
runner-up price, buybox seller, seller count and the look's status. Here the seller is joined on
`observedAt` exactly rather than approximately — both series are built from the same look rows —
and a failed look shows as a gap carrying its status, never as a zero. A seller row expands to
that seller's own series across the window.

Two decisions inside it:

- **A seller that leaves the page keeps its row**, greyed and marked _teklifte değil_, ordered
  after the current offers. A competitor withdrawing is information; dropping the row would
  render it as an absence the operator cannot see.
- **Seller identity is `seller_ref`**, with a fallback to the folded display name **only** when
  the payload carried no id — and the expanded row says so. That fallback groups rows within one
  product's own history for display; it is never an identity claim, which is the distinction
  `competitor_seller_groups` (doc 05 §5) exists to protect across marketplaces.

Fed by `trackedProductsRepo.trackedProductObservationsSince`, which reads the whole 30-day window
in one query: a seller that vanishes has no row in the newer looks, so there is no way to notice
its absence except to hold the older ones.

_(Closed:_ `tracked_product_observations` had no retention window and no change detection when
this screen was built. It got a 90-day window on 2026-08-26 and the change-detection hash in
Faz 4 on 2026-08-28 — see doc 05 §5. One consequence reaches this screen: the newest observation
is now the last look that _changed_, not the last look, so anything reporting freshness reads
`tracked_products.last_scraped_at` instead.)

**Manual re-scan (2026-08-29)** — _"seçilen ürünleri tekli/çoklu tekrar tarama ekleyelim.
ürünlerden gözüne takılanları tekrar güncel veri gelmesini isteyebilir."_

The grid has a leading tick column, a per-row **Tara** and a **Seçilenleri Tekrar Tara** button.
Both post to `/api/tracked-products/rescan`, which enqueues `RescanTrackedProducts` (doc 07 §7.1)
— one job per marketplace in the selection, because a competitor source is registered per
marketplace and a run has exactly one.

Four decisions worth keeping:

- **It is the same read, not a second one.** The job calls `scrapeTrackedProducts` with an
  explicit id list, so change detection, seller registration, the failure rows and
  `last_scraped_at` behave identically. A rescan must be indistinguishable from a cadence look in
  the archive; an operator's curiosity must not put a differently-shaped row in the history.
- **Capped at 50 products per press**, and a larger selection is **refused rather than
  truncated** — silently reading part of a selection and reporting success is how an operator
  comes to believe a figure was refreshed when it was not. A whole brand is the sweep's job, not
  this button's.
- **A paused product is read when it was explicitly ticked.** `is_active` means "the cadence
  should skip this"; someone who selected that exact row has said something more specific.
- **The grid is not reloaded on success.** The job has been queued, not run — redrawing the same
  figures would read as "nothing happened". The operator is told where the progress is instead.

Why it exists at all: the sweep walks the catalogue in passes measured in hours (doc 07 §7.4).
That is the right cost for a report nobody is watching, and the wrong answer to someone who has
just noticed one row and wants to know whether the number in front of them is still true.

**Tur kartı.** Above the grid, one line says where the sweep has got to: `Tarama turu #12 —
1.240 / 4.679 ürün (%26)`, when the lap started, an estimated finish, and how long the previous
lap took. It is fed by `GET /api/tracked-products/sweep-pass` and polled once a minute.

- **The denominator is the catalogue, not a run.** Until 2026-09-12 the sweep read a fixed 300
  products an hour and the Jobs screen reported *that* as the total, so an operator looking at
  4,679 rows had no way to tell whether the figures in front of them were refreshed this morning
  or yesterday. This card exists to answer exactly that.
- **The estimate comes from the pass's own measured rate**, never from the configured
  requests-per-minute: the two differ by about a factor of four on the operator's machine, and a
  prediction built from the limit would promise a finishing time the machine cannot reach.

**Same card, twice, on `/jobs`** (doc 17 §4.2, built 2026-09-20). The Jobs screen's "Tarama
Turları" section shows one of these cards per configured marketplace for each of the two lanes —
`scope=all` (`SweepTrackedProducts`, this same card) and `scope=listed` (`SweepListedProducts`,
labelled "İlanlar turu"), reading `GET /api/tracked-products/sweep-pass?marketplaceCode=…&scope=…`.
The two lanes number their passes independently and can both be mid-lap at once — running both
does not raise the request rate, since they share one source instance and its one rate limiter.
A lane with no pass yet (never enabled) shows nothing rather than a bar stuck at zero.
- **Absent, not empty, when no pass exists.** A zeroed progress bar on an install that never
  enabled the sweep reads as a stalled job rather than as a job nobody switched on.

**Arriving pre-filtered.** `/tracked-products` seeds its filter bar from `?watchedBrandId=`,
`?categoryRef=`, `?text=`, `?unratedOnly=` and `?searchTermOnly=`, which is what the brand links
on `/watched-brands` navigate to (§12.4). Seeded **once, as the initial value** — the filter bar
owns the state from then on. Syncing both directions would fight the operator every time they
cleared a filter, and is the same call §12.1's `/listings?brandId=` link made. Since 2026-11-08
also `?sellerMarketplace=`+`?sellerRef=` (both or neither), `?minSellerCount=` and
`?includeNoSeller=`.

**Priority order, seller filters, compact header (2026-11-08,** spec
`docs/superpowers/specs/2026-11-08-tracked-products-filters-design.md`**).** A brand sweep puts
thousands of cards here; the operator opens the screen for the few that sell and are contested.

- **Default order: review count, most first** (`sort=ratingCount&sortDir=desc`), unreadable
  counts last. Ties fall back to the label. A numeric column (Değerlendirme, Satıcı, Son Tarama,
  Eklenme) opens descending on its first click; text columns open A→Z.
- **Cards nobody sells are hidden by default** — `has_sellers = false`, the last *successful*
  look found nobody. Not-yet-looked cards (`null`) stay visible: right after a sweep most cards
  are in that state. _Satıcısızları göster_ (in _Diğer_) has three states: _Hayır_ (default),
  _Dahil_ — every card (`includeNoSeller=true`) — and _Sadece_ — the hidden ones alone
  (`noSellerOnly=true`). İzlenen Markalar' product-count and _değerlendirmesiz_ links arrive with
  `includeNoSeller=true`, because their numbers include those cards; a link that hid them would
  open on fewer rows than the number clicked.
- **Satıcı filter** — a type-to-filter dropdown of every seller seen on a tracked card in the last
  30 days (`GET /api/tracked-products/sellers`, scoped to the chosen brand), named from
  `competitor_sellers`, most products first. It shows the cards that seller sold **at any moment
  in the last 30 days**. Seller refs are unique only within a marketplace, so the filter carries
  both and matches only that marketplace's cards; the marketplace is shown beside the name when
  the list spans more than one.
- **Satıcı ≥ N** — distinct sellers seen in the last 30 days. The **Satıcı column shows the same
  number** (it no longer counts the latest look), sorts by it and exports it. The hidden _Dönem
  Satıcı_ column is removed: it repeated this figure and, being computed over the change-only
  observation archive, missed a seller whose offers had not moved for 30 days. All three read
  `tracked_product_sellers` (doc 05), written on every successful look for exactly that reason.
- **Layout A ("tek şerit").** Header: title, a one-line description, and _+ Link ile ekle_ (a
  popover holding the link form), _Sütunlar_, _Excel'e Aktar_. A summary line replaces the three
  stat cards and the separate sweep card: `N ürün · N marka · N kategori · [Tarama turu #n ▬ %p]`
  — the sweep chip carries the card's details in its tooltip (`SweepPassCard variant="chip"`;
  `/jobs` keeps the full card). One filter strip: `Ara · Marka · Kategori · Satıcı · Değ. ≥ ·
  Satıcı ≥ · Diğer (n) · Kayıtlı · Temizle`. _Diğer_ holds Durum, _Sadece aramada çıkanlar_,
  _Değerlendirmesi olmayanlar_ and _Satıcısızları göster_; `(n)` counts the active ones so a
  tucked-away filter is never invisible. _Kayıtlı_ holds the saved presets (apply, delete,
  _Mevcut filtreyi kaydet…_). The selection bar appears only when a row is ticked.
- **Presets store filters, not the sort**, and _Temizle_ resets filters without touching the
  sort. A preset saved before 2026-11-08 applies with the new keys at their defaults.
- **One query for the page's latest looks** instead of two per row; the 200-row page took
  716 ms before (PostgreSQL, rehearsal install); the after-figure is in the plan's results table.

### 12.4 Brand-owner audit — built (Faz 1–8, 2026-08-28; extended 2026-09-03)

The product is also used by **brand owners**, not only by sellers: the person responsible for
Whiskas in Turkey wants every Whiskas listing on the marketplace, whoever sells it. That is a
different question from "what do my competitors charge for the things I sell", and it drives
three screens.

**`/watched-brands`** — the registry. A _group_ is the organisation (Mars); a _brand_ is one
brand on one marketplace (Whiskas on Trendyol, Royal Canin on Trendyol). Adding a brand needs
only a search term; the marketplace's brand id is optional, and after the first sweep the screen
_offers_ the id most of that brand's products carry (≥60% share) rather than making the operator
look it up.

**"Şimdi tara" is two jobs (2026-09-08).** It enqueues `SweepBrandCatalogue` with
`scrapeSellersAfter`, which chains a `ScrapeBrandSellers` run (doc 07 §7.3) per brand it swept:
first the catalogue — *which products exist under this brand?* — then **every one of those
products read for its sellers and buybox**, with no rotation ceiling. The two halves are asked
for together because separately they misled: a sweep alone leaves a brand looking complete on
every brand screen while all of its products still read "hiç bakılmadı" until
`ScrapeCompetitors`' 300-a-cycle rotation reaches them, which on the live install is most of a
day for a brand added at noon.

The second half costs a page per product — 305 for Acana, 5,204 for Royal Canin — so it is hours
of fetching at the configured rate, and it is confirmed (§3.6) with the brand's current product
count named in the dialog: the risk is not that it cannot be undone but that it is thousands of
requests to a marketplace. **"Sadece katalog"** beside it is the cheap half on its own, one
click and no confirmation, for the operator who only wants to know what is listed. Both run in
the background and both report progress on `/jobs`.

The brand name, its product count and its unrated count are **links** into
`/tracked-products?watchedBrandId=…` (the last adding `&unratedOnly=true`), so the counts this
screen reports can be clicked through to the rows behind them. This screen counts a brand's
products but cannot show them, and the count is exactly the number an operator wants to open —
before this they had to leave for `/tracked-products` and re-pick the brand from a dropdown.

**IA rework (Faz 2.7, 2026-09-06).** The primary task here is registry/triage — "hangi markaları
izliyorum, taramalar sağlıklı mı?" — not adding brands, so the add-group/add-brand forms sit
behind a collapsed "Marka veya grup ekle" toggle rather than above the fold; the toggle opens
itself automatically only on a first visit with zero groups. The grid gained column preferences
(`useColumnPrefs`, R-UI-12) and the shared `Ago` component in place of an absolute "Son Tarama"
timestamp — absolute time stays only in the CSV export, which is a record rather than a live
view. The primary load (`/api/watched-brands`) now has an explicit loading state and a
"Tekrar dene" error state; before this pass a rejected fetch silently rendered as "no groups yet"
(§3.2's loading/error conflation) because neither `fetch` chain in `load()` carried a `.catch`.
Turning a brand from "bizim" to "rakip" now asks for confirmation (§3.6) because it silently
stops that brand's audit findings; the reverse direction, and pausing/resuming a brand, stay a
single click because neither creates risk.

**`/tracked-products`** — now serves both hand-added products and swept ones, server-paged,
filtered and sorted. Filters: text, brand, category, status, minimum rating count, and two
switches that exist for the audit specifically — _sadece aramada çıkanlar_ and _değerlendirmesi
olmayanlar_.

The first is the brand-misuse shortlist. A brand is swept by its marketplace brand id _and_ by
its search term; a product the search finds while the marketplace attributes it elsewhere is
carrying the brand's name without the brand behind it. Eight of Whiskas' 887 products were
exactly that, in categories including _Halı_ and _Ahşap Boya & Vernik_. Such rows also carry a
badge in the Ürün column, so the signal is visible without applying the filter.

The shortlist is only meaningful when both passes are **complete**, and until 2026-08-29 they
were not: Trendyol re-ranked its result pages per request, so a deep sweep lost 18% of a large
brand and a product the brand-id pass happened to miss was written as search-only. Every one of
the 208 rows Royal Canin flagged that way was a paging artefact — the products carried the
brand's own storefront brand id (api-references §1.7). The sweep now pins the ordering, and a
pass ending short of the marketplace's own count records a `BrandSweepIncomplete` event on
`/events` instead of leaving the flags to be read as findings. **A brand swept before that fix
must be re-swept before its shortlist is trusted.**

**Dead-product suggestion** — on `/watched-brands`, per brand, with the scan time it would
actually save: _"887 üründen 574'ünün (%65) hiç değerlendirmesi yok · derin tarama 30 dk → 11
dk"_. The saving is computed, never assumed, because it is wildly brand-specific — 65% for
Whiskas against 5% for Royal Canin. Applying it **deactivates**, never deletes: "the marketplace
has never recorded a rating" is a proxy for "nobody buys this", not proof of it, so the decision
has to be reversible, and the grid's _Sürdür_ button reverses it.

Throughout, `rating_count = 0` (genuinely unrated) and `rating_count = null` (we could not read
it) are kept apart. Only the first is ever offered for removal; offering the second would ask
the operator to act on our own parse failure.

#### Seller analysis and price ranges (Faz 4)

A sweep answers _which products exist_. It cannot answer _who sells them at what price_ — a
catalogue card names only the buybox holder, and treating that as the competition would
understate every product to one seller. That comes from the per-product deep scrape
(`ScrapeTrackedProducts`), and Faz 4 is what reads it.

**On `/tracked-products`, two families of price column**, which answer different questions and
are labelled so:

| Family                     | Columns                                                | Source                                                         |
| -------------------------- | ------------------------------------------------------ | -------------------------------------------------------------- |
| The market right now       | Medyan, **Makas**, Buybox Fiyat, Buybox Satıcı         | the latest look, reduced in `lib/market-stats.ts`              |
| The market over the window | Satıcı, Dönem En Düşük, Dönem En Yüksek                | Satıcı: distinct sellers in 30 days, `tracked_product_sellers` (2026-11-08, §12.2); the band: one `GROUP BY` in `brandReportsRepo.trackedProductPeriodStats` |

Makas (max ÷ min − 1 on the latest look) is the visible one of the current family: it is the
figure worth scanning a page for, and ≥30% is highlighted. It is `—`, never `0`, for a
single-seller product — a market of one has no spread, and a zero would file it beside genuinely
tight markets when someone sorts by the column.

The **median** is computed in JS rather than SQL. It has no exact form portable across SQLite,
PostgreSQL and MySQL, and three dialect-specific window-function queries for one number is a
worse risk than computing it where the data already is — which is safe here because one look is
a few dozen offers and the grid asks for one page at a time. The period band genuinely cannot be
computed that way and is aggregated in the database.

Only the **period** family (Satıcı included) survives an Excel export. _Dönem Satıcı_ was removed
on 2026-11-08: Satıcı now carries the window figure, computed so that a seller whose offers never
moved still counts (§12.2). The line is cost, not importance: a column
is exportable when it comes from the row itself or from one aggregate query over the whole set,
and not exportable when it needs the latest look _per row_ — that is one query per row, fine for
a 50-row page and unbounded across a 5,000-row export.

**`/watched-brands/sellers` — markalarımı kimler satıyor.** The brand-side counterpart of
`/competitors/sellers`, scoped by group (Mars — tümü) or by one brand, over 7/30/90 days. Per
seller: kaç üründe, kaç teklif, kaç buybox, kaç kez en ucuz, piyasa sapması, fiyat aralığı, ilk
ve son görülme.

Three decisions in it:

- **Buybox and cheapest are separate counters.** Rank 1 is who wins the buybox, which is not who
  is cheapest — the marketplace weighs delivery and seller score too. A seller cheapest far more
  often than they hold the buybox is being beaten on something other than price; one holding it
  without being cheapest is winning on something other than price. Collapsing the two into one
  "performance" figure would hide both findings. Ties count for everyone who matched the
  minimum.
- **Piyasa sapması is measured against the seller's own look, including sellers the report
  excludes.** The question is how a seller sits against the market, not against the report's
  subset; a market average computed without the biggest seller in it would rate everyone against
  a market that does not exist. It is a **mean**, not a median, and that is a deliberate
  narrowing of what Faz 4 promised — the reasoning is recorded on `BrandSellerAggregateRow` in
  `brand-reports.ts`. Below −15% on average is highlighted, with the screen saying in as many
  words that this is not a violation, only somewhere to look. Whether a seller is _entitled_ to
  be there is Faz 5.
- **Seller identity is shared with the competitor screens.** `ScrapeTrackedProducts` registers
  every identified seller in `competitor_sellers`, so one company is one record whether we met
  them competing on a listing we sell or selling a brand we own — and the seller name links to
  the same `/competitors/sellers/[marketplace]/[ref]` page. That is what will let one seller
  policy apply to both in Faz 5. An offer the marketplace did not identify is counted and
  reported beside the list, never matched by display name.

##### The seller page carries both reports (2026-08-29)

Sharing the identity was right; sharing only _half_ the report was not. Until this date
`/competitors/sellers/[marketplace]/[ref]` read one archive — `competitor_observations` ⋈
`listings`, "what does this seller do on the products **we sell**". A brand-audit finding
("Periko Petshop 5 üründe hep buybox") linked a seller there, and on a brand-owner install that
seller very often sells none of our items, so the page came up empty and read as lost data.

It was not lost. The five products were in the other archive the whole time —
`tracked_product_observations` ⋈ `tracked_products`. The page now shows **both halves, each
labelled with what it covers**:

| Half                      | Reads                                                                                                  | Answers                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| Sattığımız ürünlerde      | `competitor_observations` ⋈ `listings`                                                                 | ürün, bizim fiyatımız, onun aralığı, teklif, buybox, ort. sıra  |
| İzlenen marka ürünlerinde | `tracked_product_observations` ⋈ `tracked_products` (`brandReportsRepo.sellerTrackedProductBreakdown`) | ürün, onun aralığı, **piyasa sapması**, teklif, buybox, en ucuz |

Decisions:

- **No "bizim fiyatımız" column on the brand half, and there never will be.** We may not sell
  the product at all. What takes its place is _piyasa sapması_ — measured exactly as
  `/watched-brands/sellers` measures it, against the mean of the seller's own look including
  sellers a report excludes, and highlighted below −15% on the same threshold. One figure, one
  meaning, on every screen that shows it.
- **Both halves expand the seller group**, across marketplaces. Applying the operator's grouping
  to one table and not the other would show the same company as whole in one and split in the
  other.
- **Each empty state says what its own emptiness means**, rather than leaving a bare table. "Bu
  dönemde bu satıcıyla çakıştığımız bir ürün yok" plus, when the other half has rows, the
  sentence that turns a suspected bug into an answer: this firm was seen on watched-brand
  products, just not on ours.
- **The brand half defaults to every watched brand**, with a dropdown to narrow. "What is this
  firm doing across everything we watch" is the question the audit is for; narrowing is the
  operator's to ask for. A **finding link narrows it on arrival** — it carries `?sinceMs=` and
  `?watchedBrandId=`, so the operator lands on the rows the alert named instead of rebuilding
  the filter that produced it. `/watched-brands/sellers` passes its own scope the same way.
- **Capped at 500 rows**, newest-seen first, and the response says when the cut fell so the
  screen can admit it. A seller on the brand side can appear on a whole swept catalogue (4,863
  products for Royal Canin) and this table renders in one go.

#### Seller policy: authorised, blocked, undefined (Faz 5)

**`/watched-brands/policy`.** Faz 4 says who sells the brand; this says who is _supposed_ to.

**Three states, and the third is real.** `Yetkili`, `Yasaklı` and **`Tanımsız`** — the last is
the state almost every seller is in, and it means "nobody has looked at this seller yet", not
"unauthorised". It is styled neutral rather than as a warning for exactly that reason: colouring
the common state as a problem trains the operator to ignore the colour that matters. Clearing a
verdict back to _Tanımsız_ deletes the rule, because the third state is the absence of a rule.

**Identity is account-level, policy is brand-level.** A rule is about one seller _and one brand_.
The same firm is routinely Whiskas' authorised distributor and unknown for Royal Canin — 21% of
Royal Canin's sellers also sell Whiskas — so a group-wide report cannot show a single verdict
chip, and the column on `/watched-brands/sellers` reads _marka seçin_ until the scope narrows to
one brand rather than averaging two different answers into one.

A rule written against the whole **group** is the default for every brand that does not override
it: _"Mars authorises this distributor for everything, except Royal Canin"_ is two rows, not one
per brand. When a verdict comes from the group default the row says so, and a brand rule that
overrode one says that too — "why did this come out this way" is the first question an operator
asks when a verdict surprises them.

**Matching is by marketplace seller code or tax number. Never by name.** This is the rule the
whole feature rests on (doc 05 §5). A spreadsheet with only a company-name column is rejected
outright, by name, with the reason; a row missing both identities is rejected with its line
number and the company's name so the operator can find it. The name column _is_ read, but only
as a label to show back.

**Excel import**, because that is how a distributor list exists in the world; the alternative is
retyping forty rows into a form, which is how the feature goes unused. Turkish Excel's
semicolon-separated CSV is read as well as comma-separated, and the status words are the ones an
operator types (`yetkili`, `yasaklı`) rather than the enum they map to. A file with no status
column at all is the common case — an export of "our distributors" is a list of sellers — so the
operator picks what the whole file means before importing.

⚠️ **All or nothing.** A parse error writes no rows at all, and every bad line is reported at
once. A half-applied policy list is worse than none: the operator believes the list is in force,
and the rows that failed are exactly the ones nobody looks at again.

A rule can be stored and be affecting nobody — a tax number not yet linked to any storefront, or
a seller who has not appeared in the window. Those are counted as _etkisiz_ beside the totals
rather than left to look like they are in force.

Faz 5 also puts the firm behind a storefront on the seller record (`competitor_sellers.tax_number`,
operator-owned, edited from the same endpoint as the group and the note), and pairs the two
findings on `/watched-brands/sellers`: **blocked _and_ below the market** gets its own line,
because both halves were already on the row and asking an auditor to cross-reference two columns
by eye across eighty rows is how the pairing gets missed.

**IA rework (Faz 3.2, 2026-09-06).** This is a progressive-disclosure problem, not a hierarchy
one — the information was already right, so the ordering (scope switch → manual entry / Excel
import → verdict grid) is unchanged. The primary load (`/api/seller-policies`) now has an
explicit loading state and a "Tekrar dene" error state, matching the six-state contract (doc 15
§3.2); before this pass a rejected fetch left the operator on a permanently empty screen with no
way back. An install with no watched brand yet now says so and links to `/watched-brands`, rather
than showing disabled forms with no explanation. The verdict chip moved to the shared `Chip`
component (`components/ui.tsx`) and its labels moved to `lib/labels.ts`
(`POLICY_VERDICT_LABELS`) — both were previously local to this screen, against doc 15 §2 rule 10.
The import's all-or-nothing error reporting (every bad line, no partial write) is unchanged; only
its container now draws from the shared `Tone` palette instead of a hand-rolled class string.

#### Audit findings (Faz 6)

**`/watched-brands/findings`.** Faz 4 says who sells the brand, Faz 5 says who is supposed to;
this says **what is worth a person's attention**. Eight signals, ranked.

**A finding is not a violation.** Every row says "here is a thing, here are the numbers behind
it, go look" — never that anyone has done anything wrong. The auditor sends the notice; the
software does not, and the wording never implies otherwise.

**Two bases, and the ranking follows from the difference rather than from a table of importance:**

- **Kesin bilgi (`stated`)** — derived from an operator's own recorded statement. "This seller is
  blocked for this brand and is selling it" is certain: someone wrote the rule, and the seller is
  on the page.
- **Yorum (`measured`)** — derived from observed prices. "22% below the market" is an
  interpretation of a sample: it moves with the window, with who happened to be on the page, and
  with a threshold someone chose.

A stated finding therefore outranks every measured one, however dramatic the measured one's
number — the plan's _"kara liste eşleşmesi fiyat sapmasından önce gelir, çünkü kesin bilgidir,
istatistik değil"_. That ordering is a property of the two bases, not a weight anyone tunes.
Within the measured tier the order is by how much a person can conclude from the finding alone,
which is why _yeni görülen satıcı_ sits last: a new seller is usually just a new seller.
**And "new" needs a baseline (2026-09-25):** a seller is new only if first seen at least
`newSellerDays` after the brand's own first look in the window (`watchStartedAt`). Before that,
every seller of a freshly added brand was "new" — thirty findings and thirty notification lines
for Orijen within minutes of adding it.

**Every finding opens to its raw observation** — and to the whole **look**, not the subject's own
row. "Below the market" is a statement about the other rows; a lone price with nothing beside it
neither confirms the finding nor refutes it. What the panel shows is the observation rows
themselves, in the marketplace's own rank order, with the marketplace's own product link beside
them. Unidentified offers stay in that view even though they are in nobody's aggregate: they were
on the page, and evidence that quietly dropped a competitor would misstate the market the finding
was measured against.

**No threshold is buried.** All nine live in `app_settings` under `brandAudit.thresholds` (doc 08
§12), are edited from a panel on this screen rather than a settings page three clicks away, and
are written through `setAppSetting` so the audit row naming who changed them is part of the same
call. Changing one re-answers the whole archive, not only what has been observed since.

⚠️ **The "not on the list" signal is not produced until a whitelist exists** for that brand — the
case Faz 6's definition of done names. An install that has entered no list has not said everyone
else is unauthorised; it has said nothing, and a screen opening with hundreds of "unauthorised"
sellers on day one would be wrong about every one of them and would teach the operator to ignore
the list. The screen says so in place of the absent signal, so "everyone is authorised" and "no
list has been entered" cannot be confused.

**One brand at a time.** Two of the eight signals are policy signals and a verdict is only
meaningful per brand (§12.4 above), so this screen asks for a brand rather than averaging two
different answers — except where there is nothing to ask, an install watching exactly one brand.

`Tanımsız` is styled neutral here as on the policy screen, and the measured findings all share
one quiet chip: colouring one estimate more alarming than another of the same kind would imply a
certainty neither has.

**IA pass (doc 15 §6, Phase 2.4, 2026-09-06).** The stated/measured split above was already the
sort key the server returned (`packages/core` `KIND_ORDER`), but the screen carried it only as a
small badge on an otherwise flat list — an auditor had to read every row's badge to tell which
tier they were in. The list is now two headed groups, **Kesin Bilgi** then **Yorum**, each with a
one-line reminder of what the tier means; the server's order inside each group is unchanged. The
four context/caveat notices (notification wiring, missing authorised list, reference-price
coverage, truncated lists) moved from four stacked boxes above the list into one
`<details open>` "Kapsam ve bildirim notları" — they still say the same things and are still open
by default, but no longer push the findings themselves below the fold. The screen now also has the
retry affordance, relative timestamps (`Ago`) and `aria-labelledby` sections common to the other
Phase 2 screens; the evidence panel's own loading line was renamed "Kanıt yükleniyor…" so it no
longer collides with the page-level loading message of the same wording.

#### Pazaryeri Eşleşmesi — the same product on two marketplaces (Faz 8)

`/watched-brands/cross-marketplace`. Each row is one product carried on both marketplaces, joined
on its **barcode** — and on nothing else. No fuzzy title comparison, no brand-plus-size
heuristic. The screen says so in its own header, because a reader who assumes otherwise would
read a gap as an absence.

Half the screen is coverage, deliberately. 40 matches over a 564-product brand is a different
fact from 40 matches over 40 products, and a screen that could show the first without the second
would mislead by omission. Each marketplace gets a card: how many of its tracked products have a
known barcode, how many were asked and the page stated none, how many were asked repeatedly and
never answered, and how many have not been asked yet — with a line pointing at the **Barkod
Tamamlama** job for the last group. The "asked and never answered" figure is its own row rather
than part of "not asked yet": a product nobody will ask about again is not one whose turn has not
come.

⚠️ **Hepsiburada's catalogue side has a narrower reach than Trendyol's, and the screen does not
pretend otherwise.** A Hepsiburada search auto-applies a category facet, so the "brand name used
in an unrelated category" signal (§12.4's `unrelatedCategory`) has no equivalent there, and part
of a large brand's catalogue sits past a page ceiling that returns 403 (api-references §2.13).

#### Seller identity (Faz 7)

**A `Kimlik` button on each row of `/watched-brands/sellers`**, opening a panel with the firm
behind that storefront: registered title (`unvan`), tax number, tax office, KEP address, address,
and the barcodes and stock of the listing it was read through. These are the fields a compliance
officer needs to write a notice, and the reason the module has them at all.

**A ticked selection, at the single button's rate — never "all"** (changed by the product owner
on 2026-11-25; until then one seller at a time, by a button only). Each resolution is a real page
request to the marketplace, made as that merchant, at six per minute with concurrency of one. The
six per minute was a design choice, not a measured threshold, and it is kept: a compliance officer
preparing notices for a list of storefronts was left pressing the button dozens of times, so the
screen now has a checkbox per row (the header box ticks the current page) and **Seçilenlerin
kimliğini çöz**, which queues one `ResolveSellerIdentities` run per marketplace naming the ticked
sellers. The run walks them one after another through `resolveOneSeller`, the code the single
button runs, against the same source and so the same limiter — a hundred sellers cost a hundred
presses' worth of pages, no more per minute. Sellers already resolved and unregistered refs are
left out and counted back; a selection above `IDENTITY_BULK_MAX_SELLERS` (200) is refused whole;
a second selection while one is queued or running is a 409. There is still no "resolve all": the
sellers resolved are the ones a person ticked.

**Kimlikleri Excel'e aktar** downloads every stored identity — storefront, registered title, tax
number, tax office, KEP address, address, city, country, the date read and the page it was read
from — through the same `downloadCsv` as every table export. It reads only what is stored and
sends nothing to a marketplace.

**The request is the opposite of the scraper's, and that is the point.** `ScrapeCompetitors`
strips `merchantId` from every URL because a merchant-scoped page reports that merchant as the
winner on every row regardless of the real order. This adds it, because that is what makes the
page carry the merchant's registration (api-references §1.6a). The same finding, used twice: such
a response is authoritative about _who_ and worthless about _where they rank_. Nothing on this
path can leak an ordering — the port has no rank, price or winner field, so the phase's
definition of done is a property of the types rather than a rule to remember.

**A page about a different firm is discarded, never stored.** A seller can leave a product
between the last look and the resolution; the page then comes back describing whoever holds the
buybox instead, parsing perfectly and being about the wrong company. The resolver compares the
merchant id it got against the one it asked for, and the job walks up to four of the seller's
most recent products until one answers about the right firm — storing nothing if none does. A tax
number on the wrong storefront is a record an operator may act on legally.

**A resolved tax number fills an empty field and never corrects a person.** That column is what
Faz 5's authorised-seller list matches on, and an operator may have typed it from a contract. If
the resolution disagrees with what is stored, the panel shows both and says so; nothing
reconciles them automatically, because the software is not in a position to know which is right.

**`Kimliği unut`** deletes the identity row and nothing else — the seller, its group, its note
and its observation history all survive. Guide §29 asks that business and contact metadata be
kept only while it is needed; this is the operator saying it no longer is.

⚠️ Everything here is **reporting**. `Reprice` and `ObserveBuybox` read `listings`; none of these
screens writes there, and turning the sweep off changes nothing about repricing. A blocked seller
is a place for a person to look, never an input to a price.

#### Marka sorumlusu genişletmesi (2026-09-03)

Bir marka sorumlusunun sorduğu sorular gözden geçirildi ve modülün cevaplayamadıkları
uygulandı. Faz 1–8 "markayı kim satıyor, kim satmalı, ne bulunmalı" sorularını çözmüştü;
buradaki altı ekleme **fiyat politikası**, **bulunabilirlik**, **pay**, **tazelik** ve
**iletim** tarafındaki boşlukları kapatır.

##### Tavsiye edilen satış fiyatı ve `belowReferencePrice` bulgusu

> **2026-09-19:** PSF artık `brand_products.reference_price`'ta, birim başına duruyor; bulgu
> kartın bağlı olduğu ürünün PSF'si × adet çarpanı ile karşılaştırır (doc 17 §2.5). Aşağıdaki
> Excel içe aktarma **kaldırıldı** (11.2) ve doc 17 §3'teki Stok ekranı importuyla değiştirilir;
> Takip Edilen Ürünler'deki _Tavsiye Fiyat_ sütunu artık bağlı ürünün PSF × çarpanını gösterir.

Bu ekranlardaki her fiyat rakamı bugüne kadar **ölçülmüştü**: piyasa sapması, makas ve dönem
bandı, o an sayfada kim varsa ona göre hesaplanır. Hepsi bir örneklemin yorumudur, ki
`audit-findings.ts` bu yüzden onları `measured` sayar. Marka sahibinin elindeki **yayımlanmış
fiyat** eksik olan `stated` yarısıydı: markanın yazdığı bir rakamın altında satan bir satıcı,
o rakam hakkında bir olgudur — bir örneklem yorumu değil.

- `tracked_products.reference_price` (+ `reference_price_source`, `reference_price_updated_at`),
  **operatör sahipli**: hiçbir tarama yazmaz, çünkü pazaryerinin bizim liste fiyatımızdan haberi
  yoktur ve gece işinin üzerine yazabildiği bir değere kimse ihtar yazacak kadar güvenmez.
- Excel/CSV içe aktarma (`lib/reference-price-import.ts`), satıcı politikası listesiyle aynı
  desende: **barkod ya da (pazaryeri + ürün kodu)** ile eşleşir, **asla isimle**. Türkçe ondalık
  (`1.249,90`) ve İngilizce ondalık (`1249.90`) birlikte okunur; ayıraçtan sonra tam üç hane bir
  **binlik grubudur**, ondalık değil — `1.249`'u 1,25 ₺ okumak bir kataloğu üç basamak yanlış
  fiyatlandırır ve piyasadaki herkesi ihlalci gösterirdi.
- **Ayrıştırmada hep-ya-hiç, eşleşmede kısmi** — ve ikisi farklı şeyler. Bozuk bir dosya hiçbir
  satır yazmaz; düzgün bir dosyanın bu kurulumda takip edilmeyen ürünleri adlandıran satırları
  ise normaldir ve **sayısı söylenir**. "300 satır yüklendi" demek, 258'i hiçbir şeye eşleşmişken
  operatöre dokunulmamış ürünler üzerinde fiyat yürürlükte sanısı verirdi.
- Bulgu `stated`'dır ve sıralamada `blockedSellerPresent` ile `notOnAuthorisedList` arasına
  girer. Gerekçe iddianın _belirginliğidir_, ciddiyeti değil: kara liste eşleşmesi operatörün
  şahsen karar verdiği tek satıcıyı adlandırır; tavsiye fiyat ihlali bir satıcı, bir ürün ve iki
  fiyat adlandırır — kontrol edilebilirliğin sınırı; "listede yok" ise sayfadaki satıcıların
  çoğunu birden kapsayabilir ve spesifik bulguyu altına gömerdi.
- Eşik `referenceBelowPct`, varsayılan **%5** ve sıfır değil: liste fiyatı liraya yuvarlıdır,
  pazaryeri fiyatı kuruşla oynar, kampanya rozeti kimse bir şeye karar vermeden yüzde birini
  alır. Sıfır tolerans bunların hepsini gerçek bir %30 indirimin yanına dizerdi.
- **Kapsam her yerde raporlanır.** "Tavsiye fiyatın altında kimse yok" cümlesi, 887 üründen
  yalnızca 12'sinin liste fiyatı varsa hiçbir şey söylemez — Pazaryeri Eşleşmesi ekranının
  alanının yarısını kapsama ayırmasıyla aynı gerekçe.

##### Bulunabilirlik — kaybedilen raf

Boş bir sayfa hiç satır yazmıyordu, dolayısıyla en yeni gözlem hâlâ satıcısı **olan** son
bakıştı: üç haftadır kimsenin satmadığı bir ürün, son satıcı listesini sonsuza kadar bildirmeye
devam ediyordu. Arşivin ifade edemediği tek şey buydu.

- `tracked_product_observations.status` yeni bir değer alır: **`noOffers`** — okunan ve üzerinde
  kimse bulunmayan sayfa. Bir başarısızlık **değildir**; `brand-reports.ts`'teki her toplama
  `status = 'ok'` filtreler, dolayısıyla hiçbir fiyat rakamına yapısal olarak giremez.
- `tracked_products.has_sellers` ve `last_seller_seen_at`, her **başarılı** bakışta yazılır
  (değişsin ya da değişmesin) ve **başarısız bakışta hiç dokunulmaz**: okunamayan sayfa,
  kimsenin satmadığının kanıtı değildir. `null` üçüncü bir durumdur — "henüz başarılı bakış yok"
  — ve `false` ile aynı şey değildir.
- `/watched-brands`'te _Satıcısız_ sütunu (yanında "+N bakılmadı"), `/tracked-products`'ta
  _satıcısı olmayanlar_ filtresi ve panoda toplam.

##### Buybox payı ve teklif satırının tamamı

- `brandBuyboxShare`: markanın **bütün** buybox anları içinde her satıcının payı. Yanındaki
  `buyboxRate`'ten farklı bir soruya cevap verir — o "bu satıcı çıktığı sayfaların kaçını
  kazandı", bu "markanın buybox'ının ne kadarı onda". Kimliksiz buybox sahibi **paydada kalır**
  ve kendi satırı olarak raporlanır; dışarıda bırakmak payını adlandırılmış satıcılara dağıtırdı.
  Pay **kayıtlı bakışlar** üzerindendir, süre değil, ve ekran bunu bu kelimelerle söyler.
- `tracked_product_observations` artık teklifin geri kalanını da saklar: `seller_rating`,
  `dispatch_time`, `has_promotion`, `promotion_text`, `listing_ref`. Beşi de `CompetitorOffer`
  üzerinde zaten geliyordu ve yere düşürülüyordu, `competitor_observations` yanı başında aynı
  veriyi saklarken. `has_promotion` **nullable**, komşusundan farklı olarak: başarısız bakışın
  tek satırında `false`, okunmamış bir sayfa hakkında "kampanya yoktu" demek olurdu.

##### Rotasyon önceliği

Derin tarama saatte 300 ürün okur; 4.863 ürünlük bir markada bu ~16 saatte bir tam turdur.
Rotasyon düzdü: kimsenin satmadığı ve hiç değerlendirilmemiş bir ürün, markanın en çekişmeli
satırıyla aynı bütçeyi harcıyordu. `tracked-rotation.ts` her ürünün **aralığını** satırın zaten
taşıdığı alanlarla ölçekler (satıcısız ×6, hiç değerlendirilmemiş ×3, tavsiye fiyatı olan ×0,5)
ve gecikmişlik **ürünün kendi aralığının katı** olarak ölçülür — bu, önceliği düşürülmüş bir
ürünün açlıktan ölmesini engelleyen özelliktir, ve hiç bakılmamış ürün her koşulda en başta
kalır.

##### İtme: `EvaluateBrandFindings` ve bildirim

Modül tamamen **çekmeydi**: ürettiği her sinyal doğruydu ve ekrana bakmayan kimseye ulaşmıyordu.
Bir marka sorumlusu panoyu saat başı açan biri değildir, ve gecikmenin en pahalı olduğu bulgular
— yasaklı satıcının dönmesi, yayımlanmış fiyatın altına inen satıcı — tam da okunmadan
duranlardı.

- `brand_findings` tablosu, `alerts`'in deseninde bir **durumdur**, kayıt değil: anahtar başına
  aynı anda tek açık satır, dönen bir bulgu ikinci bir aralık, ve bulgunun sayıları satırda
  saklanır çünkü altındaki gözlemler 90 günde budanır.
- `collectBrandFindings` web route'undan `packages/jobs`'a taşındı ve **ikisi de onu çağırır**.
  Bu orkestrasyonun iki kopyası olsaydı, ilk belirti ekranda yeniden üretilemeyen bir alarm olurdu.
- **Çözülme hiç bildirilmez.** Bir bulgu, koşul bittiği için de kaybolur, biri eşiği oynattığı
  için de; ikisi ayırt edilemez, ve "kapandı" mesajı her eşik düzenlemesinde ateşlenip kanalı
  görmezden gelinir hale getirirdi.
- **Bildirim hatası çalıştırma hatası değildir.** Bulgu her hâlükârda saklanır; yalnızca
  `notified_at` boş kalır ve bir sonraki tur yeniden dener. Webhook adresi `FINDINGS_WEBHOOK_URL`
  ortam değişkeninden okunur — adres taşıyıcı bir anahtardır, veritabanı sütununda duramaz
  (CLAUDE.md). Yapılandırılmamış olmak normaldir: bildirim kaybedilir, bulgu asla.
- İş **varsayılan olarak açıktır** ve tek raporlama işi öyle: pazaryerine hiçbir istek atmaz,
  yalnızca diğer işlerin zaten yazdığı arşivi okur.

##### Panel ve gezinme

- Panoda **Marka Denetimi** bölümü: açık bulgular (kesin bilgi / yorum ayrı), satıcısız ürün,
  tavsiye fiyat kapsamı, marka başına satır ve 30 günlük seyir (ortalama piyasa fiyatı, satıcı
  sayısı, satıcısı olan/olmayan ürün). İzlenen marka yoksa bölüm hiç çizilmez.
- Seyirde **boş gün doldurulmaz**: hiçbir şeyin saklanmadığı gün, Faz 4'ten beri hiçbir şeyin
  _değişmediği_ gündür — satıcı olmayan gün değil. Boşluktan çizgi geçirmek, yazma tasarrufu
  için var olan değişiklik tespitinden bir trend uydururdu.
- _(2026-09-19: gruplar artık modüle göre gizlenir — doc 17 §1.3.)_ Kenar çubuğu üç gruba ayrıldı — **Satış**, **Marka Denetimi**, **Sistem**. On altı düz link,
  sekizde sorun değildi; marka modülü altı tane daha ekleyince _Marka Satıcıları_ ile _Rakip
  Satıcılar_ iki satır arayla, farklı kişilere farklı soruları cevaplar hâlde duruyordu.

##### Ürün puanı derin taramadan da beslenir

`tracked_product_metrics` — bir marka sahibinin görebileceği satış hızına en yakın kamuya açık
sinyal — yalnızca günde bir çalışan katalog süpürmesinden besleniyordu. Derin tarama aynı sayfayı
zaten okuyor ve `product.ratingScore`'u yere düşürüyordu (guide §25, api-references §1.6).
Artık okunuyor: `CompetitorPageSnapshot.product` üzerinden gelir, `recordTrackedProductMetrics`
değişiklik tespitiyle yazar ve `tracked_products.rating_count/average` tazelenir.

- Puan sütunları için **iki yazıcı** vardır ve bu bilinçlidir: ikisi de _pazaryerinin ürün
  hakkındaki kendi ifadesini_ yazar, aynı kaynaktan. `label`, `is_active` ve tavsiye fiyat
  operatörün malıdır ve hiçbir tarama onlara dokunmaz — ayrım bu.
- `null` asla yazılmaz: okunamayan puan bizim başarısızlığımızdır, ürünün hayatında bir olay
  değil, ve bilinen bir sayının üzerine bilinmeyen yazmak seriyi bozardı.
- Kaynak hiç ürün bloğu bildirmiyorsa (yalnızca teklif dönen bir uç nokta) hiçbir şey yazılmaz.
  "Bu kaynak söylemiyor" ile "değerlendirilmemiş" aynı şey değildir.

⚠️ **Varyant bazlı bulunabilirlik ve içerik denetimi uygulanmadı.** Kayıtlı payload'da
`product.variants[]` bir `itemNumber` ve bir `attributeName` taşıyor — **stok ve fiyat yok** —
ve `images` boş. Birimini ya da anlamını payload'ın belirtmediği bir alanı eşlemek CLAUDE.md'nin
yasakladığı şeydir; canlı sayfadan yeni bir kayıt alınmadan bu özellik dürüstçe yazılamaz.
Alınırsa yeri hazır: `CompetitorProductFacts`.

##### Marka Karşılaştırması ve `is_own_brand`

`/watched-brands/comparison`. Modül, izlenen markanın operatörün sorumlu olduğu marka olduğu
varsayımı üzerine kuruluydu. Aynı süpürme ve aynı derin tarama bir **rakip** markaya
çevrildiğinde hiç sorulmamış bir soruyu cevaplar: o marka ne fiyata satılıyor, bizimki ona göre
nerede duruyor. Eksik olan tek şey niyetti.

- `watched_brands.is_own_brand` (varsayılan `true`) iki iş yapar ve ikisi de önemlidir: denetimi
  **kapatır** (rakip marka bulgu üretmez — ilk gün yüzlerce anlamsız bulgu yerine hiç) ve markayı
  karşılaştırma tabanı olarak işaretler.
- `EvaluateBrandFindings` ve `/watched-brands/findings` yalnızca bizim markalarımızı görür.
  Rakip markayı denetlemek, derece olarak değil **tür olarak** yanlış bulgular üretirdi:
  "yetkili satıcı listesinde yok" bizim dağıtım anlaşmalarımız hakkında bir ifadedir.
- Endeks, bizim markamızın dönem ortalamasının rakip markanınkine oranıdır. **Birebir fiyat
  karşılaştırması değildir ve ekran bunu söyler**: gramaj ve ürün kırılımı farklıdır, üst segment
  hattı ağır basan bir marka karşılaştırılabilir her üründe daha ucuzken endekste yüksek çıkar.
  Dürüstçe izlediği şey seviyenin kendisi değil, zaman içindeki **hareketidir**.
- Dönem ortalaması, her teklifin değil **günlük ortalamaların ortalamasıdır**: bir gün kırk kez
  taranan oynak bir ürün yoksa bütün ayı domine ederdi, ve grafikle rakamın uyuşmasını sağlayan
  şey her günün bir kez sayılmasıdır.
- Markalar tek bir zaman eksenine `alignBrandSeries` ile hizalanır. Ayrı ayrı toplandıkları için
  her marka yalnızca kendi verisi olan günlerle döner; eşit uzunlukta iki dizi kusursuz bir
  grafik çizip **farklı günleri** karşılaştırırdı, ve bunu ekranda söyleyen hiçbir şey olmazdı.

⚠️ **Raf payı / arama görünürlüğü uygulanmadı, ve gerekçesi ölçümdedir.** Katalog süpürmesi
`sst=MOST_RECENT` ile sayfalar (api-references §1.7) — bu **listelenme tarihi** sıralamasıdır,
alaka değil. Sayfadaki sırayı "görünürlük" diye saklamak, kendinden emin biçimde yanlış bir
metrik üretirdi. Gerçek arama görünürlüğü varsayılan (alaka) sıralamasını ister; o sıralamanın
derin sayfalamada bir markanın %18'ini kaybettiği ölçülmüştür, dolayısıyla sayım için
kullanılamaz — ilk bir iki sayfa için ayrı bir istek deseni ve ayrı bir ölçüm gerekir. Ölçüm
yapılmadan yazılacak şey tahmin olurdu.

---

### 12.3 Brand first in every product name — built (R-UI-14)

_"Bütün ürün gösterimlerinde Marka başta olsun."_ — `Sığır Etli Kısırlaştırılmış Kedi Maması
1,4 Kg` should read `Whiskas - Sığır Etli Kısırlaştırılmış Kedi Maması 1,4 Kg`.

Composed at display time by `lib/product-name.ts`'s `withBrand`, from `brands.name` joined
through `listings.brand_id` (§12.1). **Nothing is written back to `listings.product_name`** —
that column stays exactly what the marketplace returned, so an import never has to reconcile our
label with theirs and a brand rename shows up everywhere at once.

Composed **server-side in each API route** rather than in each screen: ten screens name a
product and only one shape of name is wanted. Routes covered: `/api/listings` (grid _and_ its
CSV export), `/api/listings/[id]`, `/api/alerts` (alert rows and listing-scoped rule labels),
`/api/dashboard`, `/api/competitors`, `/api/competitors/listings`,
`/api/competitors/sellers/[marketplace]/[ref]`, `/api/competitors/overlap` and
`/api/settings/preview-impact`.

The brand lookup is `catalogRepo.brandNamesByListingIds` — keyed by listing id so a route only
needs ids it already has, instead of a brand join being threaded through a dozen
dialect-triplicated report queries. `/api/competitors/overlap` is the one exception and joins
`brands` in SQL, because that report is keyed by stock code and never names a listing.

Two behaviours worth keeping: a title that already opens with its own brand is **normalised**,
not prefixed twice (`Whiskas Sığır Etli Mama` → `Whiskas - Sığır Etli Mama`), and a listing with
no brand — every Hepsiburada row today (§12.1) — shows the bare product name, unchanged. Brand
matching folds case both Turkish-locale _and_ invariant: Turkish folding maps `I`→`ı`, so on its
own it fails to recognise the very common all-caps title `WHISKAS …` as already carrying the
brand `Whiskas`. `withBrand`'s doc comment and its table-driven test carry the detail.

**Out of scope:** `/stock` names stock items by the operator's own `stock_items.name`, which has
no brand relationship at all — it is master data we key on, not a marketplace title.
