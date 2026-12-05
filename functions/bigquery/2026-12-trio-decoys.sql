-- Decoys at three players, a 50/50 test on three-player games (functions/src/controllers/trio.ts).
-- Run the ALTER statement once in bullshit-wtf-prod BEFORE the merge that releases the functions.
-- Additive only: one NULLABLE column, old rows NULL. Until it runs, inserts still succeed
-- (ignoreUnknownValues) and the field is dropped silently, so the test would be invisible.
--
-- What the column holds (no answer anybody typed is ever written here):
--   question_results.trio
--     TRUE   a three-player game in the decoy half: each player picks a decoy, house lies only top up
--     FALSE  a three-player game in the other half: plays as before
--     NULL   not in the test (not three players at START, a taste, or before the release)
--   question_results.decoy_picks (from 2026-11-pick-a-decoy.sql) counts trio decoy picks too: picks of
--   a decoy another player chose. lies, friend_fooled and unpicked_lies count written lies only;
--   house_picks counts neutral house lies only.

ALTER TABLE `bullshit-wtf-prod.analytics.question_results`
  ADD COLUMN IF NOT EXISTS trio BOOL OPTIONS (description = 'Decoys at three players test: TRUE decoys, FALSE the other half, NULL not in the test');

-- ---------------------------------------------------------------------------
-- Read-only queries. Replace <release time> with the time the functions of this change went live.
-- The half is drawn by game: a game's half follows from its PIN alone, Replays included:
--   MOD(TO_CODE_POINTS(SHA256(CONCAT('trio:', UPPER(id))))[OFFSET(0)], 2) = 1
-- Read the column all the same. Test games (?via=test) are left out by their mark (2026-11-test-mark.sql).
-- About questions (about IS NOT NULL, see 2026-11-about-us.sql) play as today in both halves, with no
-- decoys, so the read counts bank questions only.

-- Win: rounds that fool someone, by half and language (rows with 2+ picks); 15 points or more higher in
-- the decoy half. Guards: truth share of picks at most 65% in the decoy half; lies per player down no
-- more than 5 points against the other half.
-- SELECT q.trio, q.locale, COUNT(*) AS rounds, COUNT(DISTINCT q.id) AS games,
--   SAFE_DIVIDE(COUNTIF(q.friend_fooled + IFNULL(q.decoy_picks, 0) > 0), COUNT(*)) AS fooled_share,
--   SAFE_DIVIDE(SUM(q.truth_picks), SUM(q.picks)) AS truth_share,
--   SAFE_DIVIDE(SUM(q.lies), SUM(q.players)) AS lies_per_player
-- FROM `bullshit-wtf-prod.analytics.question_results` q
-- JOIN `bullshit-wtf-prod.analytics.opened_games` o ON o.id = q.id
-- WHERE q.trio IS NOT NULL AND q.about IS NULL AND q.picks >= 2 AND q.time >= TIMESTAMP('<release time>')
--   AND NOT REGEXP_CONTAINS(IFNULL(o.campaign, ''), r'^test(-|$)')
-- GROUP BY q.trio, q.locale ORDER BY q.locale, q.trio;
