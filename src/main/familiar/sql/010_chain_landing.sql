-- Landing (WS31-45, spec-familiar-chains §4.6): the base merge, the PR body the
-- host built, the land runs and the PR (JSON ChainLanding), set once the chain lands.
ALTER TABLE chains ADD COLUMN landing TEXT;
