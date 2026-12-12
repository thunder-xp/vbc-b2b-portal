-- Isolated SQL tests only, on the local Docker DB via its Unix socket.
-- On an empty migrated database run this file, search_v2_sample.sql and
-- search_v2_retail_sample.sql in order. Then run search_v2_golden.sql and
-- catalog_search_v2_runtime.sql. Browser QA uses its existing identity setup.
begin;
do $$
begin
  if inet_client_addr() is not null or exists (select from auth.users)
    or exists (select from public.partner_companies)
    or exists (select from public.catalog_products)
    or exists (select from public.public_retail_publications)
  then raise exception 'Expected an empty local search test database'; end if;
end $$;

-- A synthetic SQL identity only. No credentials, login flow or outbound messages.
insert into auth.users(id,aud,role,email,created_at,updated_at)
values ('aa500000-0000-4000-8000-000000000002','authenticated','authenticated',
  'b2b-qa-partner@example.test',now(),now());
insert into public.user_profiles(id,email,full_name,status,user_type)
values ('aa500000-0000-4000-8000-000000000002','b2b-qa-partner@example.test',
  'Search QA Partner','active','partner');

-- Use governed partner profile references. Default capabilities are assigned
-- by the existing company trigger. The test actor has no membership in Beta.
insert into public.partner_companies(id,external_1c_id,display_name,status,external_1c_price_type_id)
values
  ('ba500000-0000-4000-8000-000000000001','SEARCH-ALPHA','Company Alpha QA','active','23cb93ec-3eb5-11f0-8d8a-7239d3b7bd5c'),
  ('ba500000-0000-4000-8000-000000000002','SEARCH-BETA','Company Beta QA','active','64592673-624e-4a13-849a-95a7336cfdc5');
insert into public.company_memberships(user_id,company_id,role_id,status,approved_at)
select 'aa500000-0000-4000-8000-000000000002','ba500000-0000-4000-8000-000000000001',
  id,'active',now() from public.roles where code='partner_manager';

-- Match the initial catalog size and numeric SKU in the browser fixture.
insert into public.catalog_products(external_1c_id,sku,name,slug)
values
  ('33333333-3333-4333-8333-333333333331','160016','ARA34E','ara34e-search-qa'),
  ('33333333-3333-4333-8333-333333333332','QTY-NO-PROMO','Quantity no promo product','quantity-no-promo-product'),
  ('33333333-3333-4333-8333-333333333333','ATTACH-C','Attach reward','attach-reward');
commit;
