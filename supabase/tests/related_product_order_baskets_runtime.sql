-- Isolated local replay only. Duplicate lines count once. Each order contributes at most one pair.
begin;
set local request.jwt.claim.role = 'service_role';

do $$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid();
  src uuid := gen_random_uuid(); dst uuid := gen_random_uuid();
  cat uuid := gen_random_uuid(); order_id uuid; member_id uuid; company uuid;
  evidence record;
begin
  if exists (select from public.partner_companies) then raise exception 'Requires empty QA companies'; end if;
  foreach company in array array[a,b] loop
    member_id := gen_random_uuid();
    insert into auth.users(id,email) values(member_id,member_id||'@example.invalid');
    insert into public.user_profiles(id,email,user_type) values(member_id,member_id||'@example.invalid','partner')
      on conflict (id) do nothing;
    insert into public.partner_companies(id,external_1c_id,display_name,status,commercial_profile_state)
      values(company,company::text,'QA partner','active','aligned');
    insert into public.company_memberships(company_id,user_id,role_id,status)
      select company,member_id,id,'active' from public.roles where code='partner_owner';
  end loop;
  insert into public.catalog_categories(id,name,slug) values(cat,'QA category',cat::text);
  insert into public.catalog_products(id,external_1c_id,sku,name,slug,is_active,is_visible,category_id)
    values(src,src::text,src::text,'Source',src::text,true,true,cat),
          (dst,dst::text,dst::text,'Target',dst::text,true,true,null);
  insert into public.product_relations(source_product_id,target_product_id,relation_type,
    source_product_external_1c_id,target_product_external_1c_id,source_fingerprint,source_version,synchronized_at,is_active)
    values(src,dst,'related',src::text,dst::text,'qa','1',now(),true);

  -- Eight reliable orders. The last three do not contain either product.
  for i in 1..8 loop
    company := case when i<=3 then a else b end;
    order_id := gen_random_uuid();
    insert into public.partner_order_history(id,company_id,external_1c_order_ref,external_1c_order_number,
      one_c_posted,one_c_deletion_mark,one_c_document_date,one_c_last_synced_at,document_total,
      source_counterparty_1c_id,partner_visible,hidden_reason,origin_type,one_c_state_code)
      values(order_id,company,order_id::text,i::text,true,false,now(),now(),5,company::text,true,null,'legacy_b2b','completed');
    insert into public.partner_order_history_items(order_history_id,line_number,product_id,external_product_ref,quantity,unit_price,line_total)
      select order_id,line_no,product,product::text,1,1,1
      from (values (1,src,i<=4),(2,src,i=1),(3,dst,i in (1,4,5)),(4,dst,i=4)) lines(line_no,product,include_line)
      where include_line;
  end loop;
  select * into strict evidence from private.partner_related_product_candidates(a);
  if row(evidence.source_product_id, evidence.target_product_id, evidence.source_purchase_count,
         evidence.relation_source_order_count, evidence.relation_target_order_count,
         evidence.relation_coorder_count, evidence.relation_company_count,
         evidence.relation_confidence, evidence.relation_lift)
     is distinct from row(src, dst, 3, 4, 3, 2, 2, 0.5, 16::numeric / 12) then
    raise exception 'Incorrect co-order evidence: %',evidence;
  end if;
  if exists(select from private.partner_related_product_candidates(b)) then
    raise exception 'Other company lacks three source purchases';
  end if;
  raise notice 'PASS unique orders, distinct companies, purchase threshold, confidence and lift';
end $$;
rollback;
