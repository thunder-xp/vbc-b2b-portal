-- PGAPPNAME=smart-repeat-disposable. Run only on an isolated seeded instance.
-- The three product IDs belong to the synthetic QA001, QA006 and QA011 fixtures.
begin;
set local plpgsql.check_asserts = on;
do $$
declare
  actor constant uuid := 'aa500000-0000-4000-8000-000000000003';
  company constant uuid := 'ba500000-0000-4000-8000-000000000002';
  target uuid;
  key uuid := gen_random_uuid();
  other_key uuid := gen_random_uuid();
  lines jsonb;
  review jsonb;
  parallel jsonb;
  result jsonb;
  replay jsonb;
begin
  if current_database() not like 'smart_repeat_qa_%'
    or current_setting('application_name') <> 'smart-repeat-disposable'
    or not exists (select from public.company_memberships where user_id=actor and company_id=company) then
    raise exception 'Requires disposable repeat purchase fixtures';
  end if;
  assert not has_table_privilege('authenticated','private.repeat_purchase_receipts','select');
  assert not has_table_privilege('authenticated','private.repeat_purchase_signing','select');
  assert not has_function_privilege('anon','public.partner_repeat_purchase_v1(uuid,uuid,jsonb,uuid,text,text)','execute');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform public.manage_partner_project_cart(company,'create',null,'Smart Repeat transaction QA');
  select id into strict target from public.carts where created_by=actor and status='active';
  select jsonb_agg(jsonb_build_object('id',id,'quantity',case sku when 'QA001' then 4 else 1 end) order by sku)
    into lines from public.catalog_products where sku in ('QA001','QA006','QA011');
  assert jsonb_array_length(lines)=3;
  perform public.add_partner_cart_item_checked(company,(lines->0->>'id')::uuid,1,target);
  review := public.partner_repeat_purchase_v1(company,target,lines,key,'review');
  parallel := public.partner_repeat_purchase_v1(company,target,lines,other_key,'review');
  assert review->>'proof' is not null;
  assert (select sum(quantity)=1 from public.cart_items where cart_id=target);
  assert public.partner_repeat_purchase_v1(company,target,lines,key,'commit',repeat('0',64))->>'state'='changed';
  assert public.partner_repeat_purchase_v1(company,target,lines-1,key,'commit',review->>'proof')->>'state'='changed';
  assert not exists (select from private.repeat_purchase_receipts where request_key=key);
  result := public.partner_repeat_purchase_v1(company,target,lines,key,'commit',review->>'proof');
  assert result->>'state'='applied';
  assert public.partner_repeat_purchase_v1(company,target,lines,key,'status',review->>'proof')=result;
  replay := public.partner_repeat_purchase_v1(company,target,lines,key,'commit',review->>'proof');
  assert replay=result;
  assert public.partner_repeat_purchase_v1(company,target,lines,other_key,'commit',parallel->>'proof')->>'state'='changed';
  begin
    perform public.partner_repeat_purchase_v1(company,target,lines-1,key,'commit',review->>'proof');
    raise exception 'Expected request mismatch';
  exception when sqlstate 'PT409' then null;
  end;
  assert (select jsonb_object_agg(p.sku,i.quantity) = '{"QA001":5,"QA006":1,"QA011":1}'::jsonb
    from public.cart_items i join public.catalog_products p on p.id=i.product_id where i.cart_id=target);
  assert (select count(*)=1 from private.repeat_purchase_receipts where request_key in (key,other_key));
end;
$$;
rollback;
