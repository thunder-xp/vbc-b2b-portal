-- Run once after campaign_intent_fixture.sql in a disposable database.
-- PGAPPNAME=purchase-history-fixture psql -X -v ON_ERROR_STOP=1 -f ...
-- Both checked_order_reorder_runtime.sql and partner_purchase_catalog_runtime.sql
-- use these historical identities. No payment, export or reservation is created.
begin;
do $$
begin
  if current_setting('application_name') <> 'purchase-history-fixture'
     or (select count(*) from public.partner_companies) <> 2
     or not exists (select 1 from public.catalog_products
       where id = 'ca500000-0000-4000-8000-000000000001' and sku = '160016')
     or exists (select 1 from public.partner_order_history)
  then raise exception 'Requires clean disposable campaign intent fixture';
  end if;
end;
$$;

insert into public.catalog_products(id, external_1c_id, sku, name, slug)
select id, id::text, sku, name, lower('history-' || sku)
from (values ('QA002','DH-IPC-HFW2441T-ZS'), ('QA003','IPC-WIFI-2'), ('QA008','ST4000VX015')) s(sku,name)
cross join lateral (select md5('purchase-fixture-' || sku)::uuid as id) generated
where not exists (select 1 from public.catalog_products p where p.sku = s.sku);

insert into public.carts(company_id, created_by)
select company_id, user_id from public.company_memberships m
where user_id in ('aa500000-0000-4000-8000-000000000002', 'aa500000-0000-4000-8000-000000000003')
  and not exists (select 1 from public.carts c where c.company_id = m.company_id
    and c.created_by = m.user_id and c.status in ('active','submitting'));

insert into public.partner_order_history(
  id, company_id, external_1c_order_ref, external_1c_order_number, one_c_posted,
  one_c_deletion_mark, one_c_state_raw, one_c_state_code, one_c_document_date,
  one_c_last_synced_at, document_total, currency_code, origin_type, partner_visible,
  hidden_reason, position_count, total_unit_count, source_counterparty_1c_id
)
select ('dee14000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
  case when n = 4 then 'ba500000-0000-4000-8000-000000000002'::uuid
       else 'ba500000-0000-4000-8000-000000000001'::uuid end,
  'f0510000-0000-4000-8000-' || lpad(n::text,12,'0'), 'NSUU-00' || n, true,
  n = 5, 'Отгружен', 'completed', now() - interval '3 days' * n, now(),
  case n when 1 then 3840 when 3 then 600 else 1230 end, 'MDL',
  case n when 1 then 'partner_platform' when 6 then 'internal_1c' else 'legacy_b2b' end,
  n < 5, case n when 5 then 'deletion_mark' when 6 then 'internal' end,
  case n when 1 then 3 else 1 end, case n when 1 then 4 else 1 end,
  case n when 4 then '11111111-1111-4111-8111-111111111112' else '11111111-1111-4111-8111-111111111111' end
from generate_series(1,6) n;

insert into public.partner_order_history_items(
  order_history_id, line_number, product_id, external_product_ref, product_name,
  sku, quantity, unit_price, line_total, currency_code
)
select h.id, s.position, p.id, coalesce(p.external_1c_id,'99880000-0000-4000-8000-000000000089'),
  coalesce(p.name,'IPC Archive A1'), s.sku, s.quantity, s.price, s.price * s.quantity, 'MDL'
from (values (1,1,'QA002',2,1150), (1,2,'QA003',1,940), (1,3,'QA008',1,600),
  (2,1,'QA002',1,1230), (3,1,'OLD-89',1,600), (4,1,'QA003',1,1230),
  (5,1,'QA002',1,1230), (6,1,'QA002',1,1230)) s(n,position,sku,quantity,price)
join public.partner_order_history h on h.external_1c_order_number = 'NSUU-00' || s.n
left join public.catalog_products p on p.sku = s.sku;
commit;
