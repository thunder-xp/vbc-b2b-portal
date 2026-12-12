-- Requires the isolated search_v2_sample fixture. No persistent writes.
-- Run with psql -v ON_ERROR_STOP=1. For a baseline pass -v baseline=true.
begin;
set local role authenticated;
set local request.jwt.claim.role='authenticated';
set local request.jwt.claim.sub='aa500000-0000-4000-8000-000000000002';
create temporary table golden(kind text, query text, expected text, actual text[], ms numeric);
insert into golden(kind,query,expected) values
  ('exact', 'QA001', 'QA001'),
  ('exact', 'IPC-HDW2441T-S', 'QA001'),
  ('exact', 'QA002', 'QA002'),
  ('exact', 'DH-IPC-HFW2441T-ZS', 'QA002'),
  ('exact', 'QA003', 'QA003'),
  ('exact', 'IPC-WIFI-2', 'QA003'),
  ('exact', 'QA004', 'QA004'),
  ('exact', 'IPC-8-S', 'QA004'),
  ('exact', 'QA005', 'QA005'),
  ('exact', 'DH-HAC-2441', 'QA005'),
  ('exact', 'QA006', 'QA006'),
  ('exact', 'NVR-4216', 'QA006'),
  ('exact', 'QA007', 'QA007'),
  ('exact', 'NVR-4208', 'QA007'),
  ('exact', 'QA008', 'QA008'),
  ('exact', 'ST4000VX015', 'QA008'),
  ('exact', 'QA009', 'QA009'),
  ('exact', 'WD20PURX/PURZ', 'QA009'),
  ('exact', 'QA010', 'QA010'),
  ('exact', 'SSD-4TB', 'QA010'),
  ('exact', 'QA011', 'QA011'),
  ('exact', 'DH-PFS3009-8ET', 'QA011'),
  ('exact', 'QA012', 'QA012'),
  ('exact', 'SW-16P', 'QA012'),
  ('exact', 'QA013', 'QA013'),
  ('exact', 'SW-8', 'QA013'),
  ('exact', 'QA014', 'QA014'),
  ('exact', 'DHI-KTA02', 'QA014'),
  ('exact', 'QA015', 'QA015'),
  ('exact', 'PS-12-5', 'QA015'),
  ('exact', 'QA016', 'QA016'),
  ('exact', 'SOL-50', 'QA016'),
  ('exact', 'QA017', 'QA017'),
  ('exact', 'HDD-TRAY', 'QA017'),
  ('exact', 'QA018', 'QA018'),
  ('exact', 'IPC-QA-400', 'QA018'),
  ('exact', 'QA019', 'QA019'),
  ('exact', 'IPC-SOLAR-W', 'QA019'),
  ('exact', '160016', '160016'),
  ('normalized', 'ipchdw2441ts', 'QA001'),
  ('normalized', 'ipc-hDw2441T-s', 'QA001'),
  ('normalized', 'IPC HDW 2441T S', 'QA001'),
  ('normalized', 'DHIPCHFW2441TZS', 'QA002'),
  ('normalized', 'wd20purxpurz', 'QA009'),
  ('partial', '2441T', 'QA001,QA002'),
  ('partial', '2441t-', 'QA001,QA002'),
  ('partial', 'hfw2441', 'QA002'),
  ('partial', 'HFW2441T-Z', 'QA002'),
  ('partial', '4000vx', 'QA008'),
  ('partial', 'vx015', 'QA008'),
  ('partial', 'PFS3009', 'QA011'),
  ('family', 'HDD', 'QA008,QA009'),
  ('family', 'hard disk', 'QA008,QA009'),
  ('family', 'жесткий диск', 'QA008,QA009'),
  ('family', 'жёсткий диск', 'QA008,QA009'),
  ('family', 'винчестер', 'QA008,QA009'),
  ('family', 'disc dur', 'QA008,QA009'),
  ('family', 'IP камера', 'QA001,QA002,QA003,QA004,QA018,QA019'),
  ('family', 'IP camera', 'QA001,QA002,QA003,QA004,QA018,QA019'),
  ('family', 'Cameră IP', 'QA001,QA002,QA003,QA004,QA018,QA019'),
  ('family', 'camera ip', 'QA001,QA002,QA003,QA004,QA018,QA019'),
  ('family', 'ip-камера', 'QA001,QA002,QA003,QA004,QA018,QA019'),
  ('family', 'NVR', 'QA006,QA007'),
  ('family', 'сетевой видеорегистратор', 'QA006,QA007'),
  ('family', 'videoregistrator de rețea', 'QA006,QA007'),
  ('family', 'network video recorder', 'QA006,QA007'),
  ('family', 'PoE switch', 'QA011,QA012'),
  ('family', 'коммутатор PoE', 'QA011,QA012'),
  ('family', 'switch poe', 'QA011,QA012'),
  ('family', 'video intercom', 'QA014'),
  ('family', 'видеодомофон', 'QA014'),
  ('family', 'videointerfon', 'QA014'),
  ('family', 'power supply', 'QA015'),
  ('family', 'блок питания', 'QA015'),
  ('family', 'sursă de alimentare', 'QA015'),
  ('family', 'solar panel', 'QA016'),
  ('family', 'солнечная панель', 'QA016'),
  ('family', 'panou solar', 'QA016'),
  ('spec', 'IP камера 4MP PoE', 'QA001,QA002'),
  ('spec', 'Dahua IP camera 4 MP PoE', 'QA001,QA002'),
  ('spec', 'Cameră IP 4MP 2,8 mm', 'QA001,QA019'),
  ('spec', 'IP камера 4МП 2.8мм', 'QA001,QA019'),
  ('spec', 'IP camera 4mp poe 2.8 mm', 'QA001'),
  ('spec', 'IP camera 8mp', 'QA004'),
  ('spec', 'Hikvision камера PoE', 'QA004'),
  ('spec', 'камера Wi-Fi', 'QA003,QA019'),
  ('spec', 'NVR 16 каналов', 'QA006'),
  ('spec', 'NVR 16ch', 'QA006'),
  ('spec', 'NVR 16 canale', 'QA006'),
  ('spec', 'HDD 4TB', 'QA008'),
  ('spec', 'жесткий диск 4ТБ', 'QA008'),
  ('spec', 'disc dur 4 TB', 'QA008'),
  ('spec', 'Seagate HDD', 'QA008'),
  ('spec', 'HDD 2 ТБ', 'QA009'),
  ('spec', 'Western Digital hard disk', 'QA009'),
  ('spec', 'Switch PoE 8 porturi', 'QA011'),
  ('spec', 'PoE коммутатор 8 портов', 'QA011'),
  ('spec', 'Switch PoE 16 ports', 'QA012'),
  ('spec', 'MikroTik switch 8 ports', 'QA013'),
  ('typo', 'IP камра 4MP PoE', 'QA001,QA002'),
  ('typo', 'camra IP 4 MP PoE', 'QA001,QA002'),
  ('typo', 'Dahau IP camera 4MP PoE', 'QA001,QA002'),
  ('typo', 'hard diks', 'QA008,QA009'),
  ('typo', 'disc drur', 'QA008,QA009'),
  ('typo', 'swtich poe', 'QA011,QA012'),
  ('typo', 'комутатор poe', 'QA011,QA012'),
  ('unknown', 'Камера Wi-Fi с солнечной панелью', ''),
  ('unknown', 'IP camera 64MP', ''),
  ('unknown', 'IP камера 4MP 7.7mm', ''),
  ('unknown', 'HDD 17TB', ''),
  ('unknown', 'NVR 99ch', ''),
  ('unknown', 'IP camera 45foo', ''),
  ('unknown', '160017', ''),
  ('unknown', 'ZZZ-404Z', ''),
  ('unknown', 'switch PoE 111 porturi', '');

do $golden$
declare
  test record;
  started timestamptz;
  result jsonb;
begin
  for test in select * from golden order by kind, query loop
    started := clock_timestamp();
    result := public.catalog_partner_page_v12('ba500000-0000-4000-8000-000000000001',p_search=>test.query,p_category_id=>null,p_limit=>6,p_filters=>'{}');
    update golden g set ms = round(1000 * extract(epoch from clock_timestamp()-started), 2),
      actual = array(select item->>'sku' from jsonb_array_elements(result->'items') item limit 5)
      where g.query = test.query;
  end loop;
end;
$golden$;

create temporary view verdict as
select *, case when kind in ('exact','normalized') then coalesce(actual[1] = expected,false)
  when kind = 'unknown' then cardinality(actual) = 0
  else actual && string_to_array(expected,',') end as ok
from golden;

select * from verdict where not ok order by kind, query;
select kind, count(*) filter(where ok) passed, count(*) total,
  percentile_disc(0.95) within group(order by ms) as p95_ms
from verdict group by rollup(kind);
\if :{?baseline}
\else
do $gate$
begin
  if exists (select from verdict where kind in ('exact','normalized','unknown') and not ok)
    or (select avg(ok::integer) from verdict where kind <> 'unknown') < 0.90
    or exists (select from verdict where kind in ('family','spec','typo') and not (actual <@ string_to_array(expected,',')))
  then raise exception 'Search golden dataset regression'; end if;
end;
$gate$;
\endif
rollback;
