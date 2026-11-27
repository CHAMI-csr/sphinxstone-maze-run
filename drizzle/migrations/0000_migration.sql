CREATE TABLE public.leaderboard (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  player_name text NOT NULL CHECK (char_length(player_name) BETWEEN 1 AND 24),
  chamber int NOT NULL CHECK (chamber BETWEEN 1 AND 99),
  seconds int NOT NULL CHECK (seconds BETWEEN 1 AND 36000),
  steps int NOT NULL CHECK (steps BETWEEN 1 AND 100000),
  mode text NOT NULL DEFAULT 'top' CHECK (mode IN ('top','tp','fp')),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON public.leaderboard TO anon, authenticated;
GRANT ALL ON public.leaderboard TO service_role;
ALTER TABLE public.leaderboard ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can view scores" ON public.leaderboard FOR SELECT USING (true);
CREATE POLICY "Anyone can submit a score" ON public.leaderboard FOR INSERT WITH CHECK (true);
CREATE INDEX leaderboard_rank_idx ON public.leaderboard (chamber, seconds, steps);