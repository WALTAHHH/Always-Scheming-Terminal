-- 043: company facts, and a date for market values
--
-- Adds entities.market_cap_as_of and corrects facts checked on 2026-12-24:
--   * tickers: NCSoft, Krafton, Netmarble and Shift Up trade on KOSPI (.KS), not
--     KOSDAQ (.KQ); Embracer, Team17 (now Everplay) and Warner Bros Games (now
--     part of Skydance) had symbols with no live quote
--   * Keywords Studios and Devolver Digital are no longer listed
--   * "NC" is NCSoft: its name since March 2026. Stories tagged NC are linked
--   * Zynga and 2K Games are Take-Two, like Rockstar Games. Matt runs this part
--     separately, after the rest. Both were applied on 2026-12-25 UTC
--   * Tencent's stakes, with a source each; Coffee Stain left Embracer
--   * market values: every hand-typed figure is cleared, and listed companies get
--     that day's value in USD (Yahoo price data, converted at the day's rate)
-- See docs/decisions/047-company-facts-and-dated-market-values.md.
--
-- Safe to run twice, but a second run puts back the values of 2026-12-24 until
-- the next daily refresh. Matt runs this in the Supabase SQL Editor.
-- Check: supabase/ops/043_check.sql. Rollback: supabase/ops/043_rollback.sql.

begin;

alter table public.entities add column if not exists market_cap_as_of timestamptz;

update public.entities e
set ticker = v.ticker, exchange = v.exchange, is_public = v.ticker is not null, description = coalesce(v.description, e.description)
from (values
  ('NCSoft', '036570.KS', 'KRX', 'Lineage, Throne and Liberty; renamed NC in March 2026'),
  ('Krafton', '259960.KS', 'KRX', null),
  ('Netmarble', '251270.KS', 'KRX', null),
  ('Shift Up', '462870.KS', 'KRX', null),
  ('Embracer Group', 'EMBRAC-B.ST', 'Nasdaq Stockholm', null),
  ('Team17', 'EVPL.L', 'LSE', 'Worms, Overcooked, indie publishing; the listed group is named Everplay since 2025'),
  ('Warner Bros Games', 'SKYD', 'NYSE', 'Hogwarts Legacy, Mortal Kombat, MultiVersus; part of Skydance since October 2026'),
  ('Keywords Studios', null, null, 'Outsourced game dev services, largest in sector; private since October 2024, bought by EQT, CPP Investments and Temasek'),
  ('Devolver Digital', null, null, 'Indie publisher, cult following; left the London market in September 2026'),
  ('Tencent', '0700.HK', 'HKEX', 'World''s largest gaming company by revenue. Owns Riot Games, controls Supercell and Miniclip; minority stakes in Epic Games, Ubisoft, Krafton, Shift Up and others')
) as v(name, ticker, exchange, description)
where e.canonical_name = v.name and e.entity_type = 'company';

update public.entity_aliases a
set alias = v.new
from (values
  ('036570.KQ', '036570.KS'),
  ('259960.KQ', '259960.KS'),
  ('251270.KQ', '251270.KS'),
  ('462870.KQ', '462870.KS'),
  ('EMBRACB.ST', 'EMBRAC-B.ST')
) as v(old, new)
where a.alias = v.old;

insert into public.entity_aliases (entity_id, alias, alias_type)
select e.id, v.alias, v.alias_type
from (values
  ('NCSoft', 'NC', 'abbreviation'),
  ('Team17', 'Everplay', 'common'),
  ('Team17', 'EVPL.L', 'ticker'),
  ('Warner Bros Games', 'SKYD', 'ticker')
) as v(name, alias, alias_type)
join public.entities e on e.canonical_name = v.name and e.entity_type = 'company'
on conflict (alias) do nothing;

insert into public.content_tags (content_id, dimension, value, entity_id, manual)
select distinct t.content_id, 'company', 'NCSoft', e.id, false
from public.content_tags t
join public.entities e on e.canonical_name = 'NCSoft' and e.entity_type = 'company'
where t.dimension = 'company' and t.value = 'NC' and t.entity_id is null
on conflict (content_id, dimension, value) do nothing;

update public.content c
set tags = jsonb_set(coalesce(c.tags, '{}'::jsonb), '{company}', coalesce(c.tags -> 'company', '[]'::jsonb) || '["NCSoft"]'::jsonb)
where exists (select 1 from public.content_tags t where t.content_id = c.id and t.dimension = 'company' and t.value = 'NC')
  and not coalesce(c.tags -> 'company', '[]'::jsonb) ? 'NCSoft';

update public.content_tags t
set entity_id = e.id
from public.entities e
where e.canonical_name = 'NCSoft' and e.entity_type = 'company'
  and t.dimension = 'company' and t.value = 'NC' and t.entity_id is null;

insert into public.entity_aliases (entity_id, alias, alias_type)
select e.id, v.alias, 'common'
from (values ('Zynga'), ('2K Games')) as v(alias)
join public.entities e on e.canonical_name = 'Take-Two Interactive' and e.entity_type = 'company'
on conflict (alias) do nothing;

insert into public.content_tags (content_id, dimension, value, entity_id, manual)
select distinct t.content_id, 'company', e.canonical_name, e.id, false
from public.content_tags t
join public.entities e on e.canonical_name = 'Take-Two Interactive' and e.entity_type = 'company'
where t.dimension = 'company' and t.value in ('Zynga', '2K Games') and t.entity_id is null
on conflict (content_id, dimension, value) do nothing;

update public.content c
set tags = jsonb_set(coalesce(c.tags, '{}'::jsonb), '{company}', coalesce(c.tags -> 'company', '[]'::jsonb) || '["Take-Two Interactive"]'::jsonb)
where exists (select 1 from public.content_tags t where t.content_id = c.id and t.dimension = 'company' and t.value in ('Zynga', '2K Games'))
  and not coalesce(c.tags -> 'company', '[]'::jsonb) ? 'Take-Two Interactive';

update public.content_tags t
set entity_id = e.id
from public.entities e
where e.canonical_name = 'Take-Two Interactive' and e.entity_type = 'company'
  and t.dimension = 'company' and t.value in ('Zynga', '2K Games') and t.entity_id is null;

update public.entity_ownership o
set until = '2025-12-11', source_url = 'https://coffeestain.com/?p=3328'
from public.entities owner, public.entities owned
where o.owner_id = owner.id and o.owned_id = owned.id and o.until is null
  and owner.canonical_name = 'Embracer Group' and owned.canonical_name = 'Coffee Stain';

insert into public.entity_ownership (owner_id, owned_id, role, stake_pct, since, source_url)
select a.id, b.id, v.role, v.stake_pct::numeric, v.since::date, v.source_url
from (values
  ('Tencent', 'Riot Games', 'controlling', 100, null, 'https://technode.com/2026/03/04/trump-administration-reportedly-reviews-whether-tencent-can-retain-stakes-in-us-gaming-companies/'),
  ('Tencent', 'Supercell', 'controlling', null, null, 'https://www.gamedeveloper.com/mobile/tencent-now-owns-51-2-of-supercell-controlling-consortium'),
  ('Tencent', 'Miniclip', 'controlling', null, '2015-02-19', 'https://www.pocketgamer.biz/tencent-majority-investment-miniclip/'),
  ('Tencent', 'Epic Games', 'minority', 28, null, 'https://www.bgr.com/2210439/who-owns-epic-games/'),
  ('Tencent', 'Ubisoft', 'minority', 9.67, null, 'https://www.finanzwire.com/article/ubisoft-entertainment-epa-ubi-crossing-a-threshold-at-ubisoft-entertainment-ULA4iEIwL29'),
  ('Tencent', 'Krafton', 'minority', 14.4, null, 'https://www.thestar.com.my/business/business-news/2026/07/16/china-plays-for-control-in-south-korean-gaming-industry'),
  ('Tencent', 'Shift Up', 'minority', 34.6, null, 'https://www.insightkorea.co.kr/news/articleView.html?idxno=258392'),
  ('Tencent', 'Sea Limited', 'minority', 17, null, 'https://companiesmarketcap.com/sea/sec-reports-20f/0001140361-26-015366/'),
  ('Tencent', 'Larian Studios', 'minority', 30, null, 'https://www.pcgamer.com/every-game-company-that-tencent-has-invested-in/'),
  ('Tencent', 'Paradox Interactive', 'minority', 10.1, null, 'https://www.paradoxinteractive.com/investors/ownership-structure'),
  ('Tencent', 'FromSoftware', 'minority', 16.25, null, 'https://gematsu.com/2022/08/tencent-and-sony-interactive-entertainment-collectively-acquire-30-34-percent-of-fromsoftware'),
  ('Tencent', 'Kadokawa', 'minority', 7.97, null, 'https://www.pocketgamer.biz/tencent-increases-stake-in-from-software-parent-company-kadokawa'),
  ('Sony Interactive Entertainment', 'FromSoftware', 'minority', 14.09, null, 'https://gematsu.com/2022/08/tencent-and-sony-interactive-entertainment-collectively-acquire-30-34-percent-of-fromsoftware'),
  ('Kadokawa', 'FromSoftware', 'controlling', 69.66, null, 'https://gematsu.com/2022/08/tencent-and-sony-interactive-entertainment-collectively-acquire-30-34-percent-of-fromsoftware')
) as v(owner, owned, role, stake_pct, since, source_url)
join public.entities a on a.canonical_name = v.owner and a.entity_type = 'company'
join public.entities b on b.canonical_name = v.owned and b.entity_type = 'company'
on conflict (owner_id, owned_id) where until is null
do update set role = excluded.role,
  stake_pct = coalesce(excluded.stake_pct, entity_ownership.stake_pct),
  since = coalesce(excluded.since, entity_ownership.since),
  source_url = excluded.source_url;

update public.entities set market_cap_b = null, market_cap_as_of = null;

update public.entities e
set market_cap_b = v.cap, market_cap_as_of = '2026-12-24T05:30:00Z'
from (values
  ('11 bit studios', 0.06442),
  ('Amazon', 2955.0),
  ('AppLovin', 164.5),
  ('Apple', 4976.0),
  ('Atari', 0.05196),
  ('Bandai Namco', 28.48),
  ('CD Projekt', 7.45),
  ('CVC Capital Partners', 16.94),
  ('Capcom', 11.92),
  ('Coffee Stain', 0.4459),
  ('Coinbase', 26.01),
  ('Com2uS', 0.2405),
  ('DeNA', 1.488),
  ('Disney', 230.5),
  ('Embracer Group', 2.247),
  ('Frontier Developments', 0.2123),
  ('GDEV', 0.111),
  ('Google', 3558.0),
  ('Huuuge', 0.1611),
  ('Kadokawa', 3.35),
  ('Kakao Games', 0.9548),
  ('Konami', 26.69),
  ('Krafton', 6.502),
  ('Meta', 1867.0),
  ('Microsoft Gaming', 3418.0),
  ('Modern Times Group', 1.201),
  ('NCSoft', 2.699),
  ('NetEase', 70.87),
  ('Netmarble', 1.915),
  ('Nexon', 16.41),
  ('Nintendo', 66.36),
  ('Nvidia', 3379.0),
  ('Paradox Interactive', 1.33),
  ('Pearl Abyss', 1.272),
  ('Playtika', 0.7386),
  ('Roblox', 54.93),
  ('Sea Limited', 46.68),
  ('Sega', 3.977),
  ('Shift Up', 1.234),
  ('Snap', 10.05),
  ('Sony Interactive Entertainment', 153.5),
  ('Square Enix', 8.081),
  ('Stillfront Group', 0.3277),
  ('Take-Two Interactive', 39.56),
  ('Team17', 0.5906),
  ('Tencent', 412.5),
  ('Ubisoft', 0.6494),
  ('Unity Technologies', 22.8),
  ('Warner Bros Games', 42.78)
) as v(name, cap)
where e.canonical_name = v.name and e.entity_type = 'company';

commit;

