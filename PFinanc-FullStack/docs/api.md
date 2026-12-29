# REST API Reference — PFinanc

All API endpoints return standard JSON responses with HTTP status codes and unified error bodies:

```json
{
  "success": true,
  "data": { ... }
}
```

---

## 1. Authentication & Users
* `POST /api/auth/register` — Register a new user and create default household
* `POST /api/auth/login` — Sign in and receive JWT token
* `GET /api/auth/me` — Get current user profile and active households
* `POST /api/auth/refresh` — Swap the `Authorization: Bearer` token for a fresh one. An expired token is still accepted for `JWT_REFRESH_GRACE_DAYS` (default 90) after it expired, so an app opened after a long absence renews itself instead of failing. Later, or for a forged token or a deactivated user, it returns `401` (`TOKEN_EXPIRED`, `INVALID_TOKEN` or `USER_NOT_FOUND`). Any protected route answers an expired token with `401 TOKEN_EXPIRED` and the plain message "Your session has expired. Please sign in again."

## 2. Households & Access Control
* `GET /api/households/:householdId` — Get household details and members list
* `POST /api/households/:householdId/members` — Add family member
* `PATCH /api/households/:householdId/members/:memberId` — Change member role

## 3. Financial Accounts & Cash Ledger
* `GET /api/accounts` — List accounts with deterministic cash balances
* `POST /api/accounts` — Create financial account (Bank, Cash, Brokerage, etc.)
* `GET /api/transactions` — Query cash transactions with filters
* `POST /api/transactions` — Record new transaction
* `POST /api/transfers` — Execute atomic transfer between two cash accounts

## 4. Investments & Portfolio (Phase 2)
* `GET /api/investments/portfolio` — Get comprehensive portfolio summary (Invested, Market Value, Realized P&L, Unrealized P&L, Asset Allocation, XIRR)
* `GET /api/investments/portfolio/holdings` — List calculated holdings with FIFO average costs, current prices, and tax lot breakdown. Each row also has `previous_close`, `day_change`, `day_change_percent` (null when there is no fresh price or previous close) and `weight_percent`. Add `?group=security` for one row per stock across all accounts (`accounts[]`, `account_count`).
* `GET /api/investments/data-check` — Finds duplicate securities (fixable), the same stock in several accounts and identical trades (reported only)
* `POST /api/investments/data-check/fix` — Owner/admin only. Merges duplicate securities (same cleaned symbol, never two different ISINs) and returns `{ merged, groups, failed }`. Also runs after every Angel One holdings sync
* `GET /api/investments/portfolio/snapshots?range=6M` — Get historical portfolio trend snapshots
* `GET /api/investments/securities/search?q=RELIANCE` — Search stocks, mutual funds, and ETFs by symbol, ISIN, or name
* `GET /api/investments/securities/:id` — Get security details with price history
* `POST /api/investments/securities` — Create custom security instrument
* `GET /api/investments/transactions` — Query investment transactions (Buy, Sell, SIP, Dividend, Split, etc.)
* `POST /api/investments/transactions` — Record investment trade (with optional cash funding linkage)
* `POST /api/investments/transactions/:id/void` — Atomically void an investment transaction and its linked cash debit
* `POST /api/investments/prices/refresh` — Batch refresh market prices for active portfolio holdings
* `POST /api/investments/prices/set` — Manually set closing price for a security

## 5. Fixed Income & Retirement Assets
* `GET /api/investments/fixed-deposits` — List active, matured, and closed Fixed Deposits with current accrued interest valuation
* `POST /api/investments/fixed-deposits` — Create term deposit
* `PATCH /api/investments/fixed-deposits/:id` — Update Fixed Deposit
* `GET /api/investments/retirement` — List EPF, PPF, and NPS corpus accounts
* `POST /api/investments/retirement` — Create retirement account
* `GET /api/investments/retirement/:id/contributions` — Get monthly contribution logs
* `POST /api/investments/retirement/contributions` — Log monthly contribution (Employee + Employer share + Interest)

## 6. Broker Statement Ingestion
* `POST /api/investments/imports/preview` — Upload broker tradebook CSV, match securities, detect duplicates, and preview trades
* `POST /api/investments/imports/:id/commit` — Commit validated investment trades to the ledger atomically


## AI advisor chat

All under `/api/ai-advisor`, authenticated like the rest of the API.

| Method and path | Purpose |
| --- | --- |
| `GET /chat/sessions` | List your chats |
| `POST /chat/message` | `{ content, sessionId?, focus? }`. Without `sessionId` a new chat is started. `focus` is `general`, `investments` or `spending` |
| `GET /chat/sessions/:id` | A chat with its messages |
| `PATCH /chat/sessions/:id` | Rename `{ title }` |
| `POST /chat/sessions/:id/regenerate` | Replace the last answer |
| `DELETE /chat/sessions/:id` | Delete a chat |

## MCP

See [mcp.md](mcp.md) for the MCP endpoint (`POST /mcp`) and the connection management API (`/api/mcp/*`).

## Angel One

See [angelone.md](angelone.md) for the `/api/integrations/angelone/*` endpoints.

## Stock Signals (advisory only)

Every response includes `disclaimer`: "Educational/technical signals only. Not investment advice. Do your own research."
See [stock-signals.md](stock-signals.md) for the rules.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/signals/top-buys?limit=10` | Ranked buy candidates with levels and reasons |
| GET | `/api/signals/holdings` | Signals, trailing stop, P&L for held stocks |
| GET | `/api/signals/status` | Last run, whether a run is in progress |
| GET | `/api/signals/settings` | Effective config and defaults |
| PUT | `/api/signals/settings` | Owner/admin. `{ enabled?, config? }`, validated |
| POST | `/api/signals/run` | Owner/admin. Starts a background update |
| POST | `/api/signals/backtest` | Owner/admin. `{ symbols?, from?, to?, config? }` |
| GET | `/api/signals/backtest/latest` | Most recent saved backtest |
| GET | `/api/signals/all?label=` | Every signal from the latest run, with label counts |
| GET | `/api/signals/runs` | History of daily runs and the issues recorded |
| GET | `/api/signals/backtest/history` | All saved backtests (headline metrics) |
| GET | `/api/signals/backtest/:id` | One saved backtest with every trade, equity curve, costs, skipped symbols |
| GET | `/api/signals/:symbol/history` | Stored daily score/label/levels for one symbol |
| GET | `/api/signals/:symbol` | Detail with chart series |
| GET / POST | `/api/watchlist` | List / add `{ symbol }` |
| DELETE | `/api/watchlist/:symbolOrId` | Remove |

## Reports (weekly / monthly AI spending report)

All routes need `Authorization` and `x-household-id`. Reports are per user (private accounts stay private).

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/reports/:kind?offset=0` | `kind` is `weekly` or `monthly`; `offset` 0 = current (live, not stored), 1 = last completed, … Add `regenerate=true` to rewrite the text. |
| GET | `/api/reports/list/:kind` | Stored past reports. |
| POST | `/api/reports/ensure` | Creates any finished weekly/monthly report that is missing (used by the app, so no server cron is required). |
| GET | `/api/reports/status` | Latest stored report per kind, for notifications. |

Numbers come from the ledger; the AI provider only writes the wording (rule-based text is used when no provider is configured or it fails).

## SMS scan state

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/automation/scan-complete` | The app reports a finished scan (`scanStartedAt`, counts, `trigger`). Stores the last scan time per device. |
| GET | `/api/automation/sync-state` | `lastScanAt`, `latestMessageAt`, `pendingDrafts`, `oldestPendingDate`, … |

## Angel One

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/integrations/angelone/portfolio/refresh` | Pulls holdings and prices from Angel One and stores them. Concurrent calls share one run. Returns `{syncedAt, holdings, prices, pricesError}`. |

## Subscriptions and autopays

Per user; needs `Authorization` and `x-household-id`. Run `npm run migrate` first (migration 025).

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/subscriptions` | Saved subscriptions, detected suggestions, leak warnings, renewals due in 30 days and monthly/yearly totals. Reading it also files steady, repeated charges (3 or more on a regular schedule) automatically. |
| POST | `/api/subscriptions` | Add by hand (`name`, `amount`, `cycle`, optional `paymentMethod`, `nextDue`, `accountId`, `notes`). To confirm a suggestion, also send its `key` and `source: "DETECTED"`. |
| PATCH | `/api/subscriptions/:id` | Edit, or set `status` to `ACTIVE`, `PAUSED` or `CANCELLED`. |
| DELETE | `/api/subscriptions/:id` | Deletes a manual entry; a detected one is dismissed so it is not suggested again. |
| POST | `/api/subscriptions/dismiss` | "Not a subscription" for a suggestion (`key`, `name`, `amount`, `cycle`). |

Detection reads confirmed expenses from accounts the person can see (last ~15 months) and looks for steady schedules (weekly to yearly) at a steady price. Leaks: price rises, overlapping streaming/music/cloud services, no recent charge, yearly renewals within 14 days.

## Family asset map ("If something happens to me")

Owner routes need `Authorization` and `x-household-id` and are private to the signed-in user. Run `npm run migrate` first (migration 026).

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/legacy/map` | Entries (each with nominee gaps), trusted people, safety switch, summary and recent access tries. |
| POST / PATCH / DELETE | `/api/legacy/assets[/:id]` | Add, edit or remove an entry (`kind`, `institution`, `title`, `refLast4`, `approxValue`, `nomineeStatus`, `nomineeName`, `nomineeRelation`, `nomineeUpdatedOn`, `documentsLocation`, `notes`). Only the last 4 characters of `refLast4` are stored. |
| GET | `/api/legacy/suggestions` | PFinanc accounts and bank loans not yet on the map. |
| POST | `/api/legacy/suggestions/import` | Adds the given `accountIds` and `loanIds`. |
| POST | `/api/legacy/contacts` | Adds a trusted person (max 6). Returns their `accessCode` once. |
| POST | `/api/legacy/contacts/:id/reset-code` | New code; the old one stops working. |
| DELETE | `/api/legacy/contacts/:id` | Removes a person. With nobody left, the switch turns off. |
| GET / PUT | `/api/legacy/switch` | `enabled`, `checkInDays` (30/60/90/180/365), `graceDays` (7/14/30), `message`. State is `OFF`, `ACTIVE`, `WARNING` or `RELEASED`, worked out from the last check-in. Enabling needs at least one person. |
| POST | `/api/legacy/switch/check-in` | "I am fine". Cancels a pending or past release. The app also calls it when it opens. |
| GET | `/api/legacy/preview` | Exactly what the family will see. |

Public (no login):

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/legacy/open` | A self-contained page for family: type the code, see the map. |
| POST | `/api/legacy/access` | `{ code }`. Returns the map only while the switch is `RELEASED`. Wrong, unknown and malformed codes get the same answer; 5 wrong tries lock that code for 15 minutes. |
| GET | `/api/legacy/guide` | The free "find forgotten money" guide and the claim steps for each kind of asset. |

Nothing is sent to the family automatically (the backend has no email or SMS service): the owner hands over the code, and the family opens the page.

## Family management

| Method | Path | Who | What it does |
| --- | --- | --- | --- |
| GET | `/api/households/:id` | any member | Household with `members[]` (`role`, `status`, `permissions`, `effective_permissions`) plus `my_role` and `my_permissions`. |
| POST | `/api/invitations` | owner, admin | `{ email, name?, role?, permissions? }`. Returns the invitation with `invite_code` and, when `WEB_APP_URL` is set, `invite_url`. A new invitation replaces any earlier pending one for the same email. |
| GET | `/api/invitations` | owner, admin | Invitations (they carry the join codes, so members cannot read them). Past-date pending ones show as `EXPIRED`. |
| POST | `/api/invitations/:id/revoke` | owner, admin | Cancels a pending invitation. |
| GET / POST | `/api/invitations/public/:token`, `/accept` | public | Look up and accept an invitation (`{ name?, password }`). Used by the web `/invite` page and the mobile "Have an invite code?" sheet. |
| PATCH | `/api/households/:id/members/:memberId` | owner (role), owner/admin (rest) | `{ role?, permissions?, status? }` where `status` is `ACTIVE` or `SUSPENDED`. Admins can only manage members and viewers. Nobody changes the owner or themselves. |
| DELETE | `/api/households/:id/members/:memberId` | owner, admin | Removes a member. Their accounts and history stay; they can be invited again. |
| POST | `/api/households/:id/leave` | any non-owner | The caller leaves. |
| POST | `/api/households/:id/transfer-ownership` | owner | `{ member_id }`. The new owner takes over; the old owner becomes an admin. |

**Switches** (`permissions`, all default on): `add_transactions`, `view_investments`, `use_ai`. Owners and admins always have all of them; a viewer can never add transactions. A switch that is off returns `403` with `error.code = PERMISSION_OFF`. Enforced on `/api/transactions` (writes), `/api/investments/*`, `/api/ai-advisor/*` and `/api/voice/*`.

## Subscriptions and renewal reminders

`GET /api/subscriptions` lists the subscriptions and autopays (found automatically from transactions, or added by hand) with `nextDue`, `daysUntil`, `lastCharged`, `remindDays`, price-change and leak warnings, and `remindChoices`. `POST /api/subscriptions` adds one, `PATCH /api/subscriptions/:id` edits, pauses or cancels it, `DELETE` removes it, `POST /api/subscriptions/dismiss` rejects a suggestion.

**Reminders.** Each subscription has `remindDays` (0 to 14, default 3; 0 turns it off). When the next charge is within that many days, one in-app notification (`SUBSCRIPTION_RENEWAL`, linking to `subscriptions`) is filed per charge date. It is filed when the list is read and by a daily 09:00 IST job (`SUBSCRIPTIONS_SCHEDULER=false` turns the job off). The mobile app also schedules a local notification at 9 AM, `remindDays` before each charge, so it fires even if the server is not reachable that day.

## Planning: insurance, goals, cards, calendar, health score

All routes need a signed-in household member. Viewers can read but not write (`403`).

| Method | Path | Notes |
|---|---|---|
| GET | `/api/insurance` | `{ policies[], totals{activeCount, yearlyPremium, lifeCover, healthCover} }`. Each policy has `daysUntilPremium` and `yearlyPremium`. Policy numbers are stored masked (last 4). |
| POST | `/api/insurance` | `{ policyType (TERM/LIFE/HEALTH/MOTOR/HOME/TRAVEL/OTHER), insurer, premiumAmount, premiumCycle (MONTHLY/QUARTERLY/HALF_YEARLY/YEARLY/SINGLE), sumAssured?, nextPremiumDate?, endDate?, nominee?, policyName?, policyNumber?, remindDays? (0–30, default 7), notes? }` |
| PATCH / DELETE | `/api/insurance/:id` | Edit (also `status`: ACTIVE/LAPSED/MATURED/CLOSED) or remove. |
| POST | `/api/insurance/:id/paid` | Moves `nextPremiumDate` forward one cycle (a one-time policy clears it). |
| GET / POST | `/api/goals` | `{ goals[], totals }`. Goal: `{ name, targetAmount, targetDate?, startingAmount? }`. Each goal returns `saved`, `remaining`, `percent`, `neededPerMonth`, `projectedDate` and `pace` (ACHIEVED/ON_TRACK/BEHIND/NOT_STARTED/NO_DEADLINE), where pace uses the last 90 days of contributions. |
| PATCH / DELETE | `/api/goals/:id` | Edit (also `status`: ACTIVE/PAUSED/CANCELLED) or remove. |
| GET / POST | `/api/goals/:id/contributions` | `{ amount, note?, contributedOn? }`. A negative amount is a withdrawal and cannot exceed what is saved. |
| DELETE | `/api/goals/:id/contributions/:cid` | Undo a contribution. |
| GET | `/api/cards` | Credit-card accounts with `outstanding` (from the ledger), `creditLimit`, `utilization`, `utilizationLevel` (GOOD ≤30%, WATCH ≤60%, HIGH), `nextStatement`, `nextDue`, `daysUntilDue`. |
| PUT | `/api/cards/:accountId` | `{ creditLimit?, statementDay?, dueDay?, remindDays? (0–14) }`. |
| GET | `/api/calendar?days=45` | Everything due or expected (max 365 days; unpaid items up to 30 days overdue stay on top): subscriptions, loan EMIs (lent loans count as incoming), rent paid/received, insurance premiums, card bills, FD maturities. `{ items[{kind, title, amount, direction OUT/IN, date, daysUntil, overdue, remindDays}], totals{out, in, overdue} }`. Reading it files due reminders. |
| GET | `/api/health-score` | `{ overall (0–100 or null), grade, parts[{key, label, weight, score, value, tip}] }` from savings rate, emergency fund months, loan burden and insurance cover over the last 90 days. Parts that cannot be measured are left out of the average. |

**Reminders.** One `DUE_REMINDER` notification (links to `calendar`) is filed per person per item per due date, once the date is within the item's `remindDays` (insurance and cards: their own setting; loans and rent: 3 days; FD maturity: 7 days; subscriptions keep their own reminders). It is filed when the calendar is read and by a daily 09:10 IST job (`PLANNING_SCHEDULER=false` turns the job off). The mobile app also schedules local notifications at 9 AM for the same items.

## Tax planner and capital gains

Financial years are addressed by the year they start in: `?fy=2025` is FY 2025-26 (default: the current one). `capital-gains` and `harvest` need the `view_investments` switch. `planner` works without it but then leaves capital gains out. Members only see gains on accounts they can see.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/tax/capital-gains?fy=` | Realised gains for the year. `{ rows[], summary, warnings[], assumptions[] }`. Each row is one sale matched to one purchase lot (first in, first out, per demat account): `buyDate, sellDate, quantity, buyValue, sellValue, gain, holdingDays, term (SHORT/LONG), slab`. Bonus and split units count at zero cost. A sale with no purchase behind it is left out and listed in `warnings`. Add `&format=csv` to download the rows. |
| GET | `/api/tax/harvest?fy=` | Unrealised gains per holding (using the latest stored price), the equity exemption used and left, and plain-language `ideas`. |
| GET | `/api/tax/planner?fy=` | Old and new regime side by side (`regimes.NEW`, `regimes.OLD`, `better`, `savings`), deduction room per section (`opportunities`), advance-tax dates, what was detected (EPF/PPF contributions, life and health premiums, recorded income) and the saved profile. |
| PUT | `/api/tax/profile?fy=` | Owner, admin, member. `{ grossIncome, ded80cManual, ded80dManual, d80Limit, npsSelf, npsEmployer, homeLoanInterest, hraExemption, otherDeductions, useDetected }`; only the fields sent change. |

**Rules used** (FY 2025-26, individual under 60): listed equity and equity funds: short-term (12 months or less) 20%, long-term 12.5% above ₹1.25 lakh a year (15% and 10% above ₹1 lakh for sales before 23 July 2024); short-term losses set off against any gain, long-term losses against long-term gains only. Gold ETFs: short-term at slab, long-term (over 12 months) 12.5%. Debt and international funds bought from 1 April 2023: slab rate. Gains taxed at slab rate are added to income in the planner. Old regime: ₹50,000 standard deduction, 80C (₹1.5 lakh), 80CCD(1B) (₹50,000), 80D (limit set in the profile), home loan interest (₹2 lakh), HRA and others. New regime: ₹75,000 standard deduction and tax-free up to ₹12 lakh of taxable income, with relief just above. Plus 4% cess. The fund tax class is guessed from its name; a security can override it with `metadata.taxClass` (`EQUITY`, `NON_EQUITY` or `GOLD_LISTED`).

**Not covered:** indexation, grandfathering of equity bought before 1 Feb 2018, losses brought forward from earlier years, surcharge on capital gains, F&O and intraday trades, physical gold and real estate. The numbers are an estimate to plan with, not a filed return.

## Budgets, receipts and activity log
* `GET /api/budgets/status` — every budget with what was spent against it in its current week, month or year: `{ amount, spent, remaining, percent, window_start, window_end }`. A category budget also counts its sub-categories; a budget with no category counts all spending. Members only count accounts they can see. Create, edit and delete use `POST /api/budgets`, `PATCH /api/budgets/:id` and `DELETE /api/budgets/:id`.
* `POST /api/receipts/parse` — `{ image_base64, mime }` (JPEG, PNG or WebP, up to about 6 MB) returns a draft expense (`amount`, `merchant_name`, `transaction_date`, `category_id`, `account_id`, `confidence`). Nothing is saved; the app saves through `POST /api/transactions` after the person checks it. Needs `OPENROUTER_API_KEY`; the model is `RECEIPT_MODEL` (defaults to `VOICE_MODEL`). Gated by the `use_ai` switch. Without a key it returns `503 RECEIPT_NOT_CONFIGURED`.
* `GET /api/audit?limit=&offset=&action=&entity=` — who added, changed or removed what. Owners and admins see the whole household; members and viewers see only their own changes. Returns `{ items: [{ id, entity, action, by, at, summary }], hasMore, scope }`.


## Broker import (stocks and mutual funds, brokers without an API)
For brokers with no live connection (Groww, Zerodha, Upstox, Kuvera ...). Upload the holdings or order file the broker lets you download. Gated by `view_investments`; commit also needs `add_transactions`. Angel One accounts are refused (`ACCOUNT_SYNCED`): they are kept up to date by the Angel One connection.

* `POST /api/investments/broker-import/preview` and `POST /api/investments/broker-import/commit` take the same body: `{ investment_account_id | broker, content | file_base64 (+ filename), asset_type?, as_of?, close_missing?, skip?, symbols? }`.
  * `investment_account_id` picks an existing account; otherwise `broker` ("Groww") finds or creates the person's own account for that broker (type BROKERAGE, or MUTUAL_FUND for fund files).
  * `content` is CSV text; `file_base64` is a CSV or `.xlsx` file (a data-URL prefix is accepted). Columns are recognised by name, so no mapping is needed; title lines above the headings and a totals row are ignored. `asset_type` (`STOCK` | `MUTUAL_FUND`) overrides the guess from the columns.
  * `skip` lists row keys to leave out; `close_missing: true` also counts holdings absent from a holdings file as sold; `symbols` maps a row key to an NSE symbol typed by the person.
* Preview returns `{ account, kind (HOLDINGS | ORDERS), assetType, rows, skipped, summary, warnings }` and writes nothing. Each row has an `action`:
  * Holdings file: `NEW` (not held yet → opening buy), `ADD` (file has more units → buy of the difference), `REDUCE` (fewer → sell of the difference, at the latest price in the file), `UNCHANGED`, and `CLOSE` (held in the app, not in the file; only applied with `close_missing`).
  * Order file: `TRADE` (an executed buy or sell not recorded yet) and `DUPLICATE` (already recorded, skipped). Rejected, cancelled and pending orders, dividends and charges are left out.
* Commit applies the plan in one transaction and returns `{ account, created: { account, securities }, buys, sells, unchanged, duplicates }`. Changes are ordinary `investment_transactions` (source `CSV_IMPORT`), so they show up in holdings, XIRR, tax and capital gains. Importing the same file again changes nothing.
* Stocks and funds are matched by ISIN, then symbol, then name. New ones are created with their name; a stock with no symbol in the file gets one looked up online, and rows where that fails are flagged (`symbolGuessed`) so the person can type it.
