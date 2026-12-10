-- Yesterday's closing price as the broker reports it, so "today's change" is exact rather than guessed from our own earlier syncs.
ALTER TABLE security_prices ADD COLUMN IF NOT EXISTS previous_close NUMERIC(18, 4);
