-- LinkedIn feed-level daily figures (5 Dec 2026, analytics job A2).
--
-- One row per account, day and metric, written by the daily figures job
-- (src/lib/linkedin/figures.ts, runFeedFigures). Two feeds only: the member's
-- profile (Michael) and the AGENCY page. The company's other page, Rebus
-- MedicoLegal, is excluded in code and never read.
--
-- feed: member | page.
-- metric (member): impressions, reactions, comments, reshares (daily totals
--   across all the member's posts), followers_total (a snapshot on the day read).
-- metric (page): followers_total (snapshot), follower_gain_organic,
--   follower_gain_paid, page_views (daily).
-- metric_date is the UTC day the figure describes; a snapshot carries the day
--   it was read.
-- api_call names the LinkedIn call that produced the row, so every figure on a
--   dashboard can say where it came from. read_at is when it was read.
-- A day LinkedIn does not return has no row. It is never stored as zero.
--
-- Re-reads upsert on (company_id, account_urn, metric_date, metric), because
-- LinkedIn revises recent days.
--
-- Written by the service role. Members of the company may read their own rows.
CREATE TABLE IF NOT EXISTS public.linkedin_feed_daily (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  social_account_id uuid REFERENCES public.company_social_accounts(id) ON DELETE SET NULL,
  feed text NOT NULL CHECK (feed IN ('member', 'page')),
  account_urn text NOT NULL,
  metric_date date NOT NULL,
  metric text NOT NULL CHECK (metric IN (
    'impressions', 'reactions', 'comments', 'reshares',
    'followers_total', 'follower_gain_organic', 'follower_gain_paid', 'page_views'
  )),
  value bigint NOT NULL CHECK (value >= 0),
  api_call text NOT NULL CHECK (length(btrim(api_call)) > 0),
  api_version text NOT NULL,
  read_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, account_urn, metric_date, metric)
);

CREATE INDEX IF NOT EXISTS idx_linkedin_feed_daily_company_date
  ON public.linkedin_feed_daily (company_id, feed, metric_date DESC);

ALTER TABLE public.linkedin_feed_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.linkedin_feed_daily FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.linkedin_feed_daily TO service_role;
GRANT SELECT ON public.linkedin_feed_daily TO authenticated;

DROP POLICY IF EXISTS "Company members read own feed figures" ON public.linkedin_feed_daily;
CREATE POLICY "Company members read own feed figures" ON public.linkedin_feed_daily
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT company_id FROM public.users WHERE id = auth.uid()));
