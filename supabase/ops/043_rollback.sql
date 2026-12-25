-- Undo 043_company_facts.sql: puts back the tickers, descriptions, aliases,
-- ownership and hand-typed market values from before 2026-12-24. Roll the app
-- back first: it reads market_cap_as_of. Tags linked to
-- NCSoft and Take-Two stay linked.
begin;
update public.entities e set ticker = v.ticker, exchange = v.exchange, is_public = true, description = v.description
from (values
  ('NCSoft', '036570.KQ', 'KRX', 'Lineage, Throne and Liberty, struggling transition'),
  ('Krafton', '259960.KQ', 'KRX', 'PUBG, India expansion, aggressive M&A'),
  ('Netmarble', '251270.KQ', 'KRX', 'Lineage, Marvel Future Fight, Korean mobile'),
  ('Shift Up', '462870.KQ', 'KRX', 'Stellar Blade, Nikke — recent IPO darling'),
  ('Embracer Group', 'EMBRACB.ST', 'Nasdaq Stockholm', 'THQ Nordic, Gearbox, Crystal Dynamics, massive M&A spree then restructuring'),
  ('Team17', 'TM17.L', 'LSE', 'Worms, Overcooked, indie publishing'),
  ('Warner Bros Games', 'WBD', 'NASDAQ', 'Hogwarts Legacy, Mortal Kombat, MultiVersus'),
  ('Keywords Studios', 'KWS.L', 'LSE', 'Outsourced game dev services, largest in sector'),
  ('Devolver Digital', 'DEVO.L', 'LSE', 'Indie publisher, cult following'),
  ('Tencent', '0700.HK', 'HKEX', 'World''s largest gaming company by revenue. Stakes in Riot, Supercell, Epic, Ubisoft')
) as v(name, ticker, exchange, description)
where e.canonical_name = v.name and e.entity_type = 'company';

update public.entity_aliases a set alias = v.old
from (values
  ('036570.KQ', '036570.KS'), ('259960.KQ', '259960.KS'), ('251270.KQ', '251270.KS'),
  ('462870.KQ', '462870.KS'), ('EMBRACB.ST', 'EMBRAC-B.ST')
) as v(old, new)
where a.alias = v.new;
delete from public.entity_aliases where alias in ('NC', 'Everplay', 'EVPL.L', 'SKYD', 'Zynga', '2K Games');

delete from public.entity_ownership o
using public.entities a, public.entities b, (values
  ('Tencent', 'Supercell'),
  ('Tencent', 'Miniclip'),
  ('Tencent', 'Epic Games'),
  ('Tencent', 'Ubisoft'),
  ('Tencent', 'Krafton'),
  ('Tencent', 'Shift Up'),
  ('Tencent', 'Sea Limited'),
  ('Tencent', 'Larian Studios'),
  ('Tencent', 'Paradox Interactive'),
  ('Tencent', 'FromSoftware'),
  ('Tencent', 'Kadokawa'),
  ('Sony Interactive Entertainment', 'FromSoftware')
) as v(owner, owned)
where o.owner_id = a.id and o.owned_id = b.id and o.until is null
  and a.canonical_name = v.owner and b.canonical_name = v.owned;
update public.entity_ownership o set stake_pct = null, source_url = null
from public.entities b
where o.owned_id = b.id and o.role = 'controlling' and o.until is null and b.canonical_name in ('Riot Games', 'FromSoftware');
update public.entity_ownership o set until = null, source_url = null
from public.entities a, public.entities b
where o.owner_id = a.id and o.owned_id = b.id
  and a.canonical_name = 'Embracer Group' and b.canonical_name = 'Coffee Stain';

update public.entities set market_cap_b = null;
update public.entities e set market_cap_b = v.cap
from (values
  ('11 bit studios', 0.4),
  ('Amazon', 2100),
  ('AppLovin', 30),
  ('Apple', 3500),
  ('Bandai Namco', 14),
  ('CD Projekt', 3.5),
  ('Capcom', 7),
  ('Com2uS', 0.8),
  ('DeNA', 2.3),
  ('Devolver Digital', 0.5),
  ('Electronic Arts', 40),
  ('Embracer Group', 1.2),
  ('Frontier Developments', 0.5),
  ('GDEV', 0.3),
  ('Google', 2100),
  ('Huuuge', 0.3),
  ('Kadokawa', 3.8),
  ('Kakao Games', 1.2),
  ('Keywords Studios', 2.2),
  ('Konami', 7.5),
  ('Krafton', 18),
  ('Meta', 1300),
  ('Microsoft Gaming', 3100),
  ('Modern Times Group', 1),
  ('NCSoft', 4),
  ('NetEase', 60),
  ('Netmarble', 6),
  ('Nexon', 15),
  ('Nintendo', 60),
  ('Paradox Interactive', 1.8),
  ('Pearl Abyss', 2),
  ('Playtika', 2.5),
  ('Roblox', 25),
  ('Sea Limited', 22),
  ('Sega', 3.5),
  ('Shift Up', 1.5),
  ('Sony Interactive Entertainment', 110),
  ('Square Enix', 5),
  ('Stillfront Group', 0.6),
  ('Take-Two Interactive', 32),
  ('Team17', 0.4),
  ('Tencent', 450),
  ('Ubisoft', 2.5),
  ('Unity Technologies', 8),
  ('Warner Bros Games', 30)
) as v(name, cap)
where e.canonical_name = v.name;
alter table public.entities drop column if exists market_cap_as_of;
commit;
