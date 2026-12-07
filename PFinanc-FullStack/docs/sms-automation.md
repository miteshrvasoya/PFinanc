# SMS transaction detection

The Android app reads bank, card, UPI, wallet and broker alerts and turns them into **drafts** you approve. Nothing is
added to your records without your approval unless you switch on auto-approve (see "Safety rules").

## What happens to a message

1. **On the phone** (`PFinanc-Mobile-App/src/api/smsService.ts`, `smsFilter.ts`): the inbox is read page by page. OTPs, chats
   with no bank context and anything without both an amount and a money word stay on the phone. The first scan reads 90
   days (or 6 months via "Scan older messages"); later scans read only what is new since the last successful scan, with a
   2-day overlap. Messages that look like transactions are sent, including their text, to **your own PFinanc server**.
2. **On the server** (`modules/automation`): `parser/smsParser.ts` reads amount, direction, account or card suffix,
   reference, merchant and date. Messages that are not a real, completed money movement are ignored with a reason.
3. **Duplicate check**, then a draft is created for review.

## What is ignored (and why it is logged)

OTPs, offers and cashback promises, loan offers, statements and "payment due" reminders, balance alerts, failed or declined
payments, "will be debited" notices, collect requests, order or delivery notices, texts from a personal number with no
account or card in them, and a broker's own ledger messages (fund added to a trading account, trade confirmations).
The reason is stored in `sms_ingestion_events.error_reason`.

## Duplicates: what counts as the same payment

* The same bank **reference number** and amount.
* Two alerts from **different senders within 5 minutes** for the same amount, date and account (the bank's SMS and the UPI
  app's SMS).
* A transaction you **entered by hand or imported**, matched one to one: one manual ₹45 entry absorbs one ₹45 SMS, not two.

Two separate alerts from the same sender (for example two ₹100 chai payments, or two ₹60 parking swipes) are kept as
separate drafts. Showing one extra card is better than silently losing a real transaction.

## Special handling

* **Investments** (broker, SIP, mutual fund): flagged with a note to record them under Investments; never auto-approved.
* **Credit card bill payments and own-account transfers**: shown as Transfer. They cannot be approved from here (record
  them under Transfers) so they are not counted as spending.
* **Foreign currency** (USD, EUR...): shown in that currency and cannot be approved as rupees.
* **Dividend, interest, refund and reversal credits** are recognised.
* Dates come from the SMS text when present, otherwise the **India-time** date it arrived, so a 1 AM message is not dated
  the previous day.

## Safety rules for auto-approve

Only with `AUTO_APPROVE_HIGH_CONFIDENCE`, a confidence at or above your threshold, a matched account, a plain
expense/income/fee/refund/withdrawal, and none of the flags above (investment, card bill, foreign currency, ambiguous direction).

## Limits

* The parser is rule-based. Banks change wording; the test corpus (`tests/fixtures/smsCorpus*.ts`) is synthetic and modelled
  on common formats, not real customer messages. Add a new case there when a real message is misread.
* Regional-language messages are not parsed.
* The optional AI fallback (`OPENROUTER_API_KEY` and "AI enabled") only fills fields the rules were unsure about, and its
  output is validated field by field.
* Reading the inbox works on Android only (iOS does not allow it).

## API

`POST /api/automation/candidates/sync` (header `x-device-id`, body `{ candidates: [{ messageHash, sender, body, receivedAt }] }`,
at most 200 per request; each message is validated separately). `GET /api/automation/candidates`,
`POST /api/automation/candidates/:id/approve`, `POST /api/automation/candidates/:id/reject`.

## Last sync and background scanning

- The app remembers the last scan time and only reads messages received after it (with a small overlap; already-sent messages are skipped by hash). The time is also saved on the server (`/api/automation/scan-complete`).
- **Automatic scan** (SMS Review → alarm icon): off, every N hours, or nightly. Runs through Android WorkManager (minimum 15 min), so Android decides the exact moment. Between 22:00 and 07:00 notifications wait until 08:00.
- A notification lists the pending drafts to approve; tapping opens the review screen. Weekly/monthly report notifications come from the same background run.
- **Not supported:** scanning the instant a message arrives. That needs a native SMS receiver, which Expo does not provide.
- Run `npm run migrate` (migration 024) before using these endpoints.
