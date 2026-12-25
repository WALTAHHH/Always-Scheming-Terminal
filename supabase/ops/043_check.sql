select
  (select count(*) from public.entities where ticker in ('036570.KS', '259960.KS', '251270.KS', '462870.KS', 'EMBRAC-B.ST', 'EVPL.L', 'SKYD')) = 7 as tickers_ok,
  (select count(*) from public.entities where canonical_name in ('Keywords Studios', 'Devolver Digital') and not is_public and ticker is null) = 2 as private_ok,
  (select count(*) from public.entity_aliases a join public.entities e on e.id = a.entity_id where a.alias = 'NC' and e.canonical_name = 'NCSoft') = 1 as nc_ok,
  (select count(*) from public.entity_ownership o join public.entities e on e.id = o.owner_id where e.canonical_name = 'Tencent' and o.until is null) as tencent_holdings_expect_12,
  (select count(*) from public.entities where market_cap_b is not null and market_cap_as_of is not null) as dated_values_expect_49,
  (select count(*) from public.content_tags t join public.entities e on e.id = t.entity_id where t.dimension = 'company' and t.value = 'NC' and e.canonical_name = 'NCSoft') as nc_stories_linked;
