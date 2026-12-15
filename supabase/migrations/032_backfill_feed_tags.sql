-- 032: one-time feed tag backfill. Matt ran steps 0, 1 and 2 on the live database on 2026-12-15.
-- Undo for step 2: supabase/ops/032_rollback.sql. The list of added tags is kept in public.ops_032_tag_backfill.

-- 032 step 0: everyday names for companies that only had a ticker or a long
-- official name. Run this before 032_step1_preview.sql so the backfill (and
-- every new story) picks them up. Adds only; an alias that already exists is
-- skipped. The result lists every alias this added (expect 5 rows).
insert into entity_aliases (entity_id, alias, alias_type)
select e.id, v.alias, 'common'
from (values
  ('Unity Technologies', 'Unity'),
  ('Microsoft Gaming',   'Microsoft'),
  ('Warner Bros Games',  'Warner Bros'),
  ('Warner Bros Games',  'WB Games'),
  ('Sony Interactive Entertainment', 'Sony')
) as v(company, alias)
join entities e on e.canonical_name = v.company and e.entity_type = 'company'
on conflict (alias) do nothing
returning alias, (select canonical_name from entities where id = entity_id) as company;

-- Undo (only if needed):
-- delete from entity_aliases
-- where alias_type = 'common'
--   and alias in ('Unity', 'Microsoft', 'Warner Bros', 'WB Games', 'Sony');


-- 032: one-time backfill of feed filter tags on stories already stored.
--
-- Why: tags are worked out once, when a story is ingested. Stories ingested
-- before a rule or a company alias existed (or before the earnings fix of
-- 2026-12-15) never got the tags the feed filters look for: category, platform,
-- theme and company (the segment filter goes through company tags).
-- This applies today's rules to every stored story and ADDS any tag it is
-- missing. It never removes or changes an existing tag.
--   * category, platform, theme: the keyword rules in src/lib/tagger.ts,
--     copied here (earnings needs 2+ keywords and no opinion word in the title).
--   * company: company names and aliases from entity_aliases, matched as whole
--     words like ingest does. Tickers count only in capitals, 2+ letters.
--
-- Run in the Supabase SQL Editor, one file at a time:
--   1. 032_step1_preview.sql  read-only, shows what would be added
--   2. 032_step2_apply.sql    adds the tags, saves a list of what it added
--   3. 032_rollback.sql       only if needed: removes exactly that list
-- Supersedes the earnings-only backfill handed over earlier (never run).

-- ── Step 1: preview (read-only) ─────────────────────────────────────────
-- One row per tag: how many stories would gain it. The TOTAL row is first.
with rules(dimension, value, pattern, scope) as (values
  ('category','earnings','\yearnings\y','full'),
  ('category','earnings','\yrevenue report\y','full'),
  ('category','earnings','\yquarterly results\y','full'),
  ('category','earnings','\yquarterly report\y','full'),
  ('category','earnings','\yfiscal year\y','full'),
  ('category','earnings','\yfinancial results\y','full'),
  ('category','earnings','\yoperating profit\y','full'),
  ('category','earnings','\yoperating income\y','full'),
  ('category','earnings','\yoperating loss\y','full'),
  ('category','earnings','\ynet income\y','full'),
  ('category','earnings','\yyear-on-year\y','full'),
  ('category','earnings','\yyear-over-year\y','full'),
  ('category','earnings','\yyoy\y','full'),
  ('category','m-and-a','\yacquisition\y','full'),
  ('category','m-and-a','\yacquired\y','full'),
  ('category','m-and-a','\yacquires\y','full'),
  ('category','m-and-a','\ymerger\y','full'),
  ('category','m-and-a','\ybuyout\y','full'),
  ('category','m-and-a','\ytakeover\y','full'),
  ('category','m-and-a','\ypurchase agreement\y','full'),
  ('category','fundraising','\yfunding round\y','full'),
  ('category','fundraising','\yfundraising\y','full'),
  ('category','fundraising','\yseries a\y','full'),
  ('category','fundraising','\yseries b\y','full'),
  ('category','fundraising','\yseries c\y','full'),
  ('category','fundraising','\yseries d\y','full'),
  ('category','fundraising','\yseed round\y','full'),
  ('category','fundraising','\yseed funding\y','full'),
  ('category','fundraising','\yinvestment round\y','full'),
  ('category','fundraising','\yventure capital\y','full'),
  ('category','fundraising','\yraised \\\$\y','full'),
  ('category','fundraising','\yraises \\\$\y','full'),
  ('category','fundraising','\ysecures \\\$\y','full'),
  ('category','layoffs','\ylayoffs\y','full'),
  ('category','layoffs','\ylaid off\y','full'),
  ('category','layoffs','\ylaying off\y','full'),
  ('category','layoffs','\yjob cuts\y','full'),
  ('category','layoffs','\yjob losses\y','full'),
  ('category','layoffs','\yworkforce reduction\y','full'),
  ('category','layoffs','\ydownsizing\y','full'),
  ('category','layoffs','\yrestructuring\y','full'),
  ('category','layoffs','\ylets go\y','full'),
  ('category','layoffs','\ylet go of\y','full'),
  ('category','layoffs','\ycutting jobs\y','full'),
  ('category','layoffs','\ycutting staff\y','full'),
  ('category','layoffs','\ystudio closure\y','full'),
  ('category','layoffs','\ystudio closures\y','full'),
  ('category','layoffs','\yshutting down\y','full'),
  ('category','release','\ylaunches\y','full'),
  ('category','release','\ynow available\y','full'),
  ('category','release','\yout now\y','full'),
  ('category','release','\yrelease date\y','full'),
  ('category','release','\ycoming to\y','full'),
  ('category','release','\yarrives on\y','full'),
  ('category','release','\yreleasing\y','full'),
  ('category','release','\yannounced for\y','full'),
  ('category','release','\ylaunches on\y','full'),
  ('category','release','\yhits stores\y','full'),
  ('category','release','\yavailable now\y','full'),
  ('category','interview','\yinterview\y','full'),
  ('category','interview','\yspeaks to\y','full'),
  ('category','interview','\ytalks to\y','full'),
  ('category','interview','\ysits down with\y','full'),
  ('category','interview','\yin conversation\y','full'),
  ('category','interview','\yq&a\y','full'),
  ('category','interview','\ytalks about\y','full'),
  ('category','interview','\ydiscusses\y','full'),
  ('category','podcast','\ypodcast\y','title'),
  ('category','podcast','\yon the pod\y','title'),
  ('category','opinion','\yopinion\y','title'),
  ('category','opinion','\yeditorial\y','title'),
  ('category','opinion','\y\| opinion\y','title'),
  ('platform','mobile','\ymobile\y','full'),
  ('platform','mobile','\ymobile game\y','full'),
  ('platform','mobile','\ymobile gaming\y','full'),
  ('platform','mobile','\yios\y','full'),
  ('platform','mobile','\yandroid\y','full'),
  ('platform','mobile','\yiphone\y','full'),
  ('platform','mobile','\yipad\y','full'),
  ('platform','mobile','\yapp store\y','full'),
  ('platform','mobile','\ygoogle play\y','full'),
  ('platform','mobile','\ysmartphone\y','full'),
  ('platform','mobile','\ymobile-first\y','full'),
  ('platform','console','\yconsole\y','full'),
  ('platform','console','\yplaystation\y','full'),
  ('platform','console','\yps5\y','full'),
  ('platform','console','\yps4\y','full'),
  ('platform','console','\yps3\y','full'),
  ('platform','console','\yxbox\y','full'),
  ('platform','console','\yxbox series\y','full'),
  ('platform','console','\ynintendo\y','full'),
  ('platform','console','\yswitch\y','full'),
  ('platform','console','\yswitch 2\y','full'),
  ('platform','console','\ygame boy\y','full'),
  ('platform','console','\yhandheld\y','full'),
  ('platform','pc','\ypc gaming\y','full'),
  ('platform','pc','\ypc game\y','full'),
  ('platform','pc','\ysteam\y','full'),
  ('platform','pc','\yepic games store\y','full'),
  ('platform','pc','\ygog\y','full'),
  ('platform','pc','\ywindows gaming\y','full'),
  ('platform','pc','\ypc and console\y','full'),
  ('platform','pc','\ypc\y','full'),
  ('platform','vr','\yvirtual reality\y','full'),
  ('platform','vr','\ymeta quest\y','full'),
  ('platform','vr','\yquest 2\y','full'),
  ('platform','vr','\yquest 3\y','full'),
  ('platform','vr','\yquest pro\y','full'),
  ('platform','vr','\ypsvr\y','full'),
  ('platform','vr','\yvision pro\y','full'),
  ('platform','vr','\ymixed reality headset\y','full'),
  ('platform','vr','\yvr\y','full'),
  ('platform','web','\ybrowser game\y','full'),
  ('platform','web','\ybrowser-based\y','full'),
  ('platform','web','\yhtml5\y','full'),
  ('platform','web','\ywebgl\y','full'),
  ('platform','web','\yweb game\y','full'),
  ('platform','web','\yweb gaming\y','full'),
  ('theme','ai','\yartificial intelligence\y','full'),
  ('theme','ai','\ymachine learning\y','full'),
  ('theme','ai','\ygenerative ai\y','full'),
  ('theme','ai','\yllm\y','full'),
  ('theme','ai','\ychatgpt\y','full'),
  ('theme','ai','\ycopilot\y','full'),
  ('theme','ai','\yai-powered\y','full'),
  ('theme','ai','\yai-first\y','full'),
  ('theme','ai','\yai agent\y','full'),
  ('theme','ai','\yai tool\y','full'),
  ('theme','ai','\yai model\y','full'),
  ('theme','ai','\yai\y','full'),
  ('theme','ugc','\yugc\y','full'),
  ('theme','ugc','\yuser-generated content\y','full'),
  ('theme','ugc','\yuser generated content\y','full'),
  ('theme','ugc','\yroblox\y','full'),
  ('theme','ugc','\yfortnite creative\y','full'),
  ('theme','ugc','\ymodding community\y','full'),
  ('theme','ugc','\ymod support\y','full'),
  ('theme','ugc','\ycreator economy\y','full'),
  ('theme','ugc','\yuser-generated\y','full'),
  ('theme','live-services','\ylive service\y','full'),
  ('theme','live-services','\ylive-service\y','full'),
  ('theme','live-services','\ylive services\y','full'),
  ('theme','live-services','\ylive ops\y','full'),
  ('theme','live-services','\ygames as a service\y','full'),
  ('theme','live-services','\ygaas\y','full'),
  ('theme','live-services','\ybattle pass\y','full'),
  ('theme','live-services','\yseason pass\y','full'),
  ('theme','live-services','\ylive game\y','full'),
  ('theme','live-services','\yrecurring revenue\y','full'),
  ('theme','cloud-gaming','\ycloud gaming\y','full'),
  ('theme','cloud-gaming','\ygame streaming\y','full'),
  ('theme','cloud-gaming','\ygeforce now\y','full'),
  ('theme','cloud-gaming','\yxbox cloud gaming\y','full'),
  ('theme','cloud-gaming','\yluna\y','full'),
  ('theme','cloud-gaming','\ycloud-based gaming\y','full'),
  ('theme','vr-ar','\yvirtual reality\y','full'),
  ('theme','vr-ar','\yaugmented reality\y','full'),
  ('theme','vr-ar','\ymixed reality\y','full'),
  ('theme','vr-ar','\ymetaverse\y','full'),
  ('theme','vr-ar','\yspatial computing\y','full'),
  ('theme','vr-ar','\yxr\y','full'),
  ('theme','vr-ar','\yvr\y','full'),
  ('theme','vr-ar','\yar\y','full'),
  ('theme','blockchain','\yblockchain\y','full'),
  ('theme','blockchain','\ynft\y','full'),
  ('theme','blockchain','\yweb3\y','full'),
  ('theme','blockchain','\ycrypto gaming\y','full'),
  ('theme','blockchain','\yplay-to-earn\y','full'),
  ('theme','blockchain','\yplay to earn\y','full'),
  ('theme','blockchain','\yp2e\y','full'),
  ('theme','blockchain','\ytoken\y','full'),
  ('theme','blockchain','\yon-chain\y','full'),
  ('theme','esports','\yesports\y','full'),
  ('theme','esports','\ye-sports\y','full'),
  ('theme','esports','\yesport\y','full'),
  ('theme','esports','\ycompetitive gaming\y','full'),
  ('theme','esports','\ytournament\y','full'),
  ('theme','esports','\ypro league\y','full'),
  ('theme','esports','\ycompetitive scene\y','full'),
  ('theme','indie','\yindie game\y','full'),
  ('theme','indie','\yindie developer\y','full'),
  ('theme','indie','\yindie studio\y','full'),
  ('theme','indie','\yindependent developer\y','full'),
  ('theme','indie','\ysolo dev\y','full'),
  ('theme','indie','\ysmall studio\y','full'),
  ('theme','indie','\yindie hit\y','full'),
  ('theme','indie','\yindie dev\y','full')),
neg(pattern) as (values ('\yanalysis\y'),('\yopinion\y'),('\yeditorial\y'),('\ycommentary\y'),('\yperspective\y'),('\ywhat it means\y'),('\ywhat this means\y'),('\yimplications\y'),('\ymy take\y'),('\your take\y'),('\ydeep dive\y'),('\ybreakdown\y'),('\ywill dominate\y'),('\ycould dominate\y'),('\ymay dominate\y'),('\ypredictions\y'),('\yforecast\y'),('\youtlook\y'),('\ytrends to watch\y'),('\ystate of the industry\y'),('\yindustry trends\y'),('\ymarket overview\y')),
texts as materialized (
  select id, coalesce(title, '') as title,
         coalesce(title, '') || ' ' || coalesce(body, '') as full_text
  from content),

kw_hits as (
  -- Keyword rules from src/lib/tagger.ts (tagItem), same word-boundary matching.
  -- (one pattern at a time over all stories, so Postgres compiles each once)
  select m.id as content_id, r.dimension, r.value, count(*) as n
  from rules r
  cross join lateral (
    select c.id from texts c
    where (case r.scope when 'title' then c.title else c.full_text end) ~* r.pattern
    offset 0) m
  group by 1, 2, 3),
rule_tags as (
  select h.content_id, h.dimension, h.value, null::uuid as entity_id
  from kw_hits h
  join texts c on c.id = h.content_id
  where not (h.dimension = 'category' and h.value = 'earnings')
     or (h.n >= 2 and not exists (select 1 from neg where c.title ~* neg.pattern))),
aliases as (
  -- Company names and aliases, as ingest matches them. Tickers only count
  -- when written in capitals (or title case for 4+ letters, "Sony") and at
  -- least 2 letters long, so "EA" counts but "U" (in "U.S.") and "app" do not.
  select a.entity_id, e.canonical_name, v.alias, a.alias_type = 'ticker' as exact_case,
         '\y' || regexp_replace(v.alias, '([.*+?^${}()|\[\]\\])', '\\\1', 'g') || '\y' as pattern
  from entity_aliases a
  join entities e on e.id = a.entity_id
  cross join lateral (
    select a.alias
    union all
    select initcap(a.alias) where a.alias_type = 'ticker' and a.alias ~ '^[A-Z]{4,}$') v(alias)
  where e.entity_type = 'company' and length(trim(a.alias)) >= 2),
alias_hits as (
  select m.id as content_id, a.entity_id, a.canonical_name, a.alias
  from aliases a
  cross join lateral (
    select c.id from texts c
    where position(lower(a.alias) in lower(c.full_text)) > 0
      and case when a.exact_case then c.full_text ~ a.pattern
               else c.full_text ~* a.pattern end
    offset 0) m),
company_tags as (
  -- A shorter alias inside a longer matched alias of another company does not
  -- count ("Niantic" inside "Niantic Spatial"), as in ingest's longest-match rule.
  select distinct h.content_id, 'company'::text as dimension, h.canonical_name as value, h.entity_id
  from alias_hits h
  where not exists (
    select 1 from alias_hits o
    where o.content_id = h.content_id and o.entity_id <> h.entity_id
      and length(o.alias) > length(h.alias)
      and position(lower(h.alias) in lower(o.alias)) > 0)),
missing as (
  select t.content_id, t.dimension, t.value, max(t.entity_id::text)::uuid as entity_id
  from (select * from rule_tags union all select * from company_tags) t
  join content c on c.id = t.content_id
  where not (coalesce(c.tags -> t.dimension, '[]'::jsonb) ? t.value)
  group by 1, 2, 3)
select coalesce(dimension, 'TOTAL') as dimension, coalesce(value, '') as value,
       count(*) as tags_added, count(distinct content_id) as stories
from missing
group by grouping sets ((dimension, value), ())
order by (dimension is null) desc, 1, 3 desc;

-- 032: one-time backfill of feed filter tags on stories already stored.
--
-- Why: tags are worked out once, when a story is ingested. Stories ingested
-- before a rule or a company alias existed (or before the earnings fix of
-- 2026-12-15) never got the tags the feed filters look for: category, platform,
-- theme and company (the segment filter goes through company tags).
-- This applies today's rules to every stored story and ADDS any tag it is
-- missing. It never removes or changes an existing tag.
--   * category, platform, theme: the keyword rules in src/lib/tagger.ts,
--     copied here (earnings needs 2+ keywords and no opinion word in the title).
--   * company: company names and aliases from entity_aliases, matched as whole
--     words like ingest does. Tickers count only in capitals, 2+ letters.
--
-- Run in the Supabase SQL Editor, one file at a time:
--   1. 032_step1_preview.sql  read-only, shows what would be added
--   2. 032_step2_apply.sql    adds the tags, saves a list of what it added
--   3. 032_rollback.sql       only if needed: removes exactly that list
-- Supersedes the earnings-only backfill handed over earlier (never run).

-- ── Step 2: apply (run as one block) ────────────────────────────────────
begin;

create table if not exists public.ops_032_tag_backfill (
  content_id uuid not null,
  dimension text not null,
  value text not null,
  entity_id uuid,
  added_tag_row boolean not null default false,
  primary key (content_id, dimension, value));
alter table public.ops_032_tag_backfill enable row level security;

insert into public.ops_032_tag_backfill (content_id, dimension, value, entity_id)
with rules(dimension, value, pattern, scope) as (values
  ('category','earnings','\yearnings\y','full'),
  ('category','earnings','\yrevenue report\y','full'),
  ('category','earnings','\yquarterly results\y','full'),
  ('category','earnings','\yquarterly report\y','full'),
  ('category','earnings','\yfiscal year\y','full'),
  ('category','earnings','\yfinancial results\y','full'),
  ('category','earnings','\yoperating profit\y','full'),
  ('category','earnings','\yoperating income\y','full'),
  ('category','earnings','\yoperating loss\y','full'),
  ('category','earnings','\ynet income\y','full'),
  ('category','earnings','\yyear-on-year\y','full'),
  ('category','earnings','\yyear-over-year\y','full'),
  ('category','earnings','\yyoy\y','full'),
  ('category','m-and-a','\yacquisition\y','full'),
  ('category','m-and-a','\yacquired\y','full'),
  ('category','m-and-a','\yacquires\y','full'),
  ('category','m-and-a','\ymerger\y','full'),
  ('category','m-and-a','\ybuyout\y','full'),
  ('category','m-and-a','\ytakeover\y','full'),
  ('category','m-and-a','\ypurchase agreement\y','full'),
  ('category','fundraising','\yfunding round\y','full'),
  ('category','fundraising','\yfundraising\y','full'),
  ('category','fundraising','\yseries a\y','full'),
  ('category','fundraising','\yseries b\y','full'),
  ('category','fundraising','\yseries c\y','full'),
  ('category','fundraising','\yseries d\y','full'),
  ('category','fundraising','\yseed round\y','full'),
  ('category','fundraising','\yseed funding\y','full'),
  ('category','fundraising','\yinvestment round\y','full'),
  ('category','fundraising','\yventure capital\y','full'),
  ('category','fundraising','\yraised \\\$\y','full'),
  ('category','fundraising','\yraises \\\$\y','full'),
  ('category','fundraising','\ysecures \\\$\y','full'),
  ('category','layoffs','\ylayoffs\y','full'),
  ('category','layoffs','\ylaid off\y','full'),
  ('category','layoffs','\ylaying off\y','full'),
  ('category','layoffs','\yjob cuts\y','full'),
  ('category','layoffs','\yjob losses\y','full'),
  ('category','layoffs','\yworkforce reduction\y','full'),
  ('category','layoffs','\ydownsizing\y','full'),
  ('category','layoffs','\yrestructuring\y','full'),
  ('category','layoffs','\ylets go\y','full'),
  ('category','layoffs','\ylet go of\y','full'),
  ('category','layoffs','\ycutting jobs\y','full'),
  ('category','layoffs','\ycutting staff\y','full'),
  ('category','layoffs','\ystudio closure\y','full'),
  ('category','layoffs','\ystudio closures\y','full'),
  ('category','layoffs','\yshutting down\y','full'),
  ('category','release','\ylaunches\y','full'),
  ('category','release','\ynow available\y','full'),
  ('category','release','\yout now\y','full'),
  ('category','release','\yrelease date\y','full'),
  ('category','release','\ycoming to\y','full'),
  ('category','release','\yarrives on\y','full'),
  ('category','release','\yreleasing\y','full'),
  ('category','release','\yannounced for\y','full'),
  ('category','release','\ylaunches on\y','full'),
  ('category','release','\yhits stores\y','full'),
  ('category','release','\yavailable now\y','full'),
  ('category','interview','\yinterview\y','full'),
  ('category','interview','\yspeaks to\y','full'),
  ('category','interview','\ytalks to\y','full'),
  ('category','interview','\ysits down with\y','full'),
  ('category','interview','\yin conversation\y','full'),
  ('category','interview','\yq&a\y','full'),
  ('category','interview','\ytalks about\y','full'),
  ('category','interview','\ydiscusses\y','full'),
  ('category','podcast','\ypodcast\y','title'),
  ('category','podcast','\yon the pod\y','title'),
  ('category','opinion','\yopinion\y','title'),
  ('category','opinion','\yeditorial\y','title'),
  ('category','opinion','\y\| opinion\y','title'),
  ('platform','mobile','\ymobile\y','full'),
  ('platform','mobile','\ymobile game\y','full'),
  ('platform','mobile','\ymobile gaming\y','full'),
  ('platform','mobile','\yios\y','full'),
  ('platform','mobile','\yandroid\y','full'),
  ('platform','mobile','\yiphone\y','full'),
  ('platform','mobile','\yipad\y','full'),
  ('platform','mobile','\yapp store\y','full'),
  ('platform','mobile','\ygoogle play\y','full'),
  ('platform','mobile','\ysmartphone\y','full'),
  ('platform','mobile','\ymobile-first\y','full'),
  ('platform','console','\yconsole\y','full'),
  ('platform','console','\yplaystation\y','full'),
  ('platform','console','\yps5\y','full'),
  ('platform','console','\yps4\y','full'),
  ('platform','console','\yps3\y','full'),
  ('platform','console','\yxbox\y','full'),
  ('platform','console','\yxbox series\y','full'),
  ('platform','console','\ynintendo\y','full'),
  ('platform','console','\yswitch\y','full'),
  ('platform','console','\yswitch 2\y','full'),
  ('platform','console','\ygame boy\y','full'),
  ('platform','console','\yhandheld\y','full'),
  ('platform','pc','\ypc gaming\y','full'),
  ('platform','pc','\ypc game\y','full'),
  ('platform','pc','\ysteam\y','full'),
  ('platform','pc','\yepic games store\y','full'),
  ('platform','pc','\ygog\y','full'),
  ('platform','pc','\ywindows gaming\y','full'),
  ('platform','pc','\ypc and console\y','full'),
  ('platform','pc','\ypc\y','full'),
  ('platform','vr','\yvirtual reality\y','full'),
  ('platform','vr','\ymeta quest\y','full'),
  ('platform','vr','\yquest 2\y','full'),
  ('platform','vr','\yquest 3\y','full'),
  ('platform','vr','\yquest pro\y','full'),
  ('platform','vr','\ypsvr\y','full'),
  ('platform','vr','\yvision pro\y','full'),
  ('platform','vr','\ymixed reality headset\y','full'),
  ('platform','vr','\yvr\y','full'),
  ('platform','web','\ybrowser game\y','full'),
  ('platform','web','\ybrowser-based\y','full'),
  ('platform','web','\yhtml5\y','full'),
  ('platform','web','\ywebgl\y','full'),
  ('platform','web','\yweb game\y','full'),
  ('platform','web','\yweb gaming\y','full'),
  ('theme','ai','\yartificial intelligence\y','full'),
  ('theme','ai','\ymachine learning\y','full'),
  ('theme','ai','\ygenerative ai\y','full'),
  ('theme','ai','\yllm\y','full'),
  ('theme','ai','\ychatgpt\y','full'),
  ('theme','ai','\ycopilot\y','full'),
  ('theme','ai','\yai-powered\y','full'),
  ('theme','ai','\yai-first\y','full'),
  ('theme','ai','\yai agent\y','full'),
  ('theme','ai','\yai tool\y','full'),
  ('theme','ai','\yai model\y','full'),
  ('theme','ai','\yai\y','full'),
  ('theme','ugc','\yugc\y','full'),
  ('theme','ugc','\yuser-generated content\y','full'),
  ('theme','ugc','\yuser generated content\y','full'),
  ('theme','ugc','\yroblox\y','full'),
  ('theme','ugc','\yfortnite creative\y','full'),
  ('theme','ugc','\ymodding community\y','full'),
  ('theme','ugc','\ymod support\y','full'),
  ('theme','ugc','\ycreator economy\y','full'),
  ('theme','ugc','\yuser-generated\y','full'),
  ('theme','live-services','\ylive service\y','full'),
  ('theme','live-services','\ylive-service\y','full'),
  ('theme','live-services','\ylive services\y','full'),
  ('theme','live-services','\ylive ops\y','full'),
  ('theme','live-services','\ygames as a service\y','full'),
  ('theme','live-services','\ygaas\y','full'),
  ('theme','live-services','\ybattle pass\y','full'),
  ('theme','live-services','\yseason pass\y','full'),
  ('theme','live-services','\ylive game\y','full'),
  ('theme','live-services','\yrecurring revenue\y','full'),
  ('theme','cloud-gaming','\ycloud gaming\y','full'),
  ('theme','cloud-gaming','\ygame streaming\y','full'),
  ('theme','cloud-gaming','\ygeforce now\y','full'),
  ('theme','cloud-gaming','\yxbox cloud gaming\y','full'),
  ('theme','cloud-gaming','\yluna\y','full'),
  ('theme','cloud-gaming','\ycloud-based gaming\y','full'),
  ('theme','vr-ar','\yvirtual reality\y','full'),
  ('theme','vr-ar','\yaugmented reality\y','full'),
  ('theme','vr-ar','\ymixed reality\y','full'),
  ('theme','vr-ar','\ymetaverse\y','full'),
  ('theme','vr-ar','\yspatial computing\y','full'),
  ('theme','vr-ar','\yxr\y','full'),
  ('theme','vr-ar','\yvr\y','full'),
  ('theme','vr-ar','\yar\y','full'),
  ('theme','blockchain','\yblockchain\y','full'),
  ('theme','blockchain','\ynft\y','full'),
  ('theme','blockchain','\yweb3\y','full'),
  ('theme','blockchain','\ycrypto gaming\y','full'),
  ('theme','blockchain','\yplay-to-earn\y','full'),
  ('theme','blockchain','\yplay to earn\y','full'),
  ('theme','blockchain','\yp2e\y','full'),
  ('theme','blockchain','\ytoken\y','full'),
  ('theme','blockchain','\yon-chain\y','full'),
  ('theme','esports','\yesports\y','full'),
  ('theme','esports','\ye-sports\y','full'),
  ('theme','esports','\yesport\y','full'),
  ('theme','esports','\ycompetitive gaming\y','full'),
  ('theme','esports','\ytournament\y','full'),
  ('theme','esports','\ypro league\y','full'),
  ('theme','esports','\ycompetitive scene\y','full'),
  ('theme','indie','\yindie game\y','full'),
  ('theme','indie','\yindie developer\y','full'),
  ('theme','indie','\yindie studio\y','full'),
  ('theme','indie','\yindependent developer\y','full'),
  ('theme','indie','\ysolo dev\y','full'),
  ('theme','indie','\ysmall studio\y','full'),
  ('theme','indie','\yindie hit\y','full'),
  ('theme','indie','\yindie dev\y','full')),
neg(pattern) as (values ('\yanalysis\y'),('\yopinion\y'),('\yeditorial\y'),('\ycommentary\y'),('\yperspective\y'),('\ywhat it means\y'),('\ywhat this means\y'),('\yimplications\y'),('\ymy take\y'),('\your take\y'),('\ydeep dive\y'),('\ybreakdown\y'),('\ywill dominate\y'),('\ycould dominate\y'),('\ymay dominate\y'),('\ypredictions\y'),('\yforecast\y'),('\youtlook\y'),('\ytrends to watch\y'),('\ystate of the industry\y'),('\yindustry trends\y'),('\ymarket overview\y')),
texts as materialized (
  select id, coalesce(title, '') as title,
         coalesce(title, '') || ' ' || coalesce(body, '') as full_text
  from content),

kw_hits as (
  -- Keyword rules from src/lib/tagger.ts (tagItem), same word-boundary matching.
  -- (one pattern at a time over all stories, so Postgres compiles each once)
  select m.id as content_id, r.dimension, r.value, count(*) as n
  from rules r
  cross join lateral (
    select c.id from texts c
    where (case r.scope when 'title' then c.title else c.full_text end) ~* r.pattern
    offset 0) m
  group by 1, 2, 3),
rule_tags as (
  select h.content_id, h.dimension, h.value, null::uuid as entity_id
  from kw_hits h
  join texts c on c.id = h.content_id
  where not (h.dimension = 'category' and h.value = 'earnings')
     or (h.n >= 2 and not exists (select 1 from neg where c.title ~* neg.pattern))),
aliases as (
  -- Company names and aliases, as ingest matches them. Tickers only count
  -- when written in capitals (or title case for 4+ letters, "Sony") and at
  -- least 2 letters long, so "EA" counts but "U" (in "U.S.") and "app" do not.
  select a.entity_id, e.canonical_name, v.alias, a.alias_type = 'ticker' as exact_case,
         '\y' || regexp_replace(v.alias, '([.*+?^${}()|\[\]\\])', '\\\1', 'g') || '\y' as pattern
  from entity_aliases a
  join entities e on e.id = a.entity_id
  cross join lateral (
    select a.alias
    union all
    select initcap(a.alias) where a.alias_type = 'ticker' and a.alias ~ '^[A-Z]{4,}$') v(alias)
  where e.entity_type = 'company' and length(trim(a.alias)) >= 2),
alias_hits as (
  select m.id as content_id, a.entity_id, a.canonical_name, a.alias
  from aliases a
  cross join lateral (
    select c.id from texts c
    where position(lower(a.alias) in lower(c.full_text)) > 0
      and case when a.exact_case then c.full_text ~ a.pattern
               else c.full_text ~* a.pattern end
    offset 0) m),
company_tags as (
  -- A shorter alias inside a longer matched alias of another company does not
  -- count ("Niantic" inside "Niantic Spatial"), as in ingest's longest-match rule.
  select distinct h.content_id, 'company'::text as dimension, h.canonical_name as value, h.entity_id
  from alias_hits h
  where not exists (
    select 1 from alias_hits o
    where o.content_id = h.content_id and o.entity_id <> h.entity_id
      and length(o.alias) > length(h.alias)
      and position(lower(h.alias) in lower(o.alias)) > 0)),
missing as (
  select t.content_id, t.dimension, t.value, max(t.entity_id::text)::uuid as entity_id
  from (select * from rule_tags union all select * from company_tags) t
  join content c on c.id = t.content_id
  where not (coalesce(c.tags -> t.dimension, '[]'::jsonb) ? t.value)
  group by 1, 2, 3)
select content_id, dimension, value, entity_id from missing
on conflict do nothing;

-- Add the missing values to content.tags, which the feed filters read.
update content c
set tags = coalesce(c.tags, '{}'::jsonb) || x.added
from (
  select b.content_id,
         jsonb_object_agg(b.dimension, coalesce(c2.tags -> b.dimension, '[]'::jsonb) || b.vals) as added
  from (select content_id, dimension, jsonb_agg(value order by value) as vals
        from public.ops_032_tag_backfill group by 1, 2) b
  join content c2 on c2.id = b.content_id
  group by b.content_id) x
where c.id = x.content_id;

-- Mirror them in content_tags (used by tag counts and the API), and note which
-- rows this step created so the rollback removes only those.
with ins as (
  insert into content_tags (content_id, dimension, value, manual, entity_id)
  select content_id, dimension, value, false, entity_id from public.ops_032_tag_backfill
  on conflict (content_id, dimension, value) do nothing
  returning content_id, dimension, value)
update public.ops_032_tag_backfill b
set added_tag_row = true
from ins
where b.content_id = ins.content_id and b.dimension = ins.dimension and b.value = ins.value;

select dimension, count(*) as tags_added, count(distinct content_id) as stories
from public.ops_032_tag_backfill group by 1 order by 1;

commit;
