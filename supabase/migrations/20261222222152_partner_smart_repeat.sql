-- STANDARD demand only. Preserve the existing checkout, campaign and single-order RPCs.
-- No prices, line lists or credentials in receipts. Keep successful keys for the
-- life of the database: expiring them would make old unacknowledged writes unsafe.
begin;
create table private.repeat_purchase_receipts (
  request_key uuid primary key,
  fingerprint bytea not null,
  applied_version bigint not null,
  recorded_at timestamptz not null default now()
);
create table private.repeat_purchase_signing (
  singleton boolean primary key default true check (singleton),
  secret bytea not null
);
alter table private.repeat_purchase_receipts enable row level security;
alter table private.repeat_purchase_signing enable row level security;
revoke all on private.repeat_purchase_receipts, private.repeat_purchase_signing
  from public, anon, authenticated, service_role;
insert into private.repeat_purchase_signing(secret) values (extensions.gen_random_bytes(32));

-- Materialize all commercial inputs on one statement snapshot. Called again
-- after upsert (before commit) to also catch new overrides, denials or FX rows.
create function private.repeat_purchase_snapshot(company uuid, ids uuid[])
returns jsonb language sql stable set search_path = '' as $$
  with ctx as materialized (
    select c.id, c.external_1c_price_type_id profile, c.external_1c_contract_id,
      c.commercial_profile_version, c.contract_mapping_version, c.commercial_contract_verification_id,
      c.external_1c_id, m.id member, m.role_id, m.version, a.effective_permission_codes
    from public.partner_companies c
    join public.company_memberships m on m.company_id = c.id and m.user_id = auth.uid()
    join public.get_effective_company_permissions(company) a on a.membership_id = m.id
    where c.id = company and c.status = 'active' and m.status = 'active'
      and not a.is_internal_override and a.user_id = auth.uid()
      and a.effective_permission_codes @> array['catalog.view','orders.view','cart.manage',
        'orders.manage','stock.view','pricing.partner_price.view']::text[]
  ), prices as materialized (
    select distinct on (p.product_id) p.*
    from ctx cross join lateral public.get_product_price_projection(company, ids, ctx.profile) p
    order by p.product_id, coalesce(p.company_id = company,false) desc, p.valid_from desc, p.id
  ), fx as (
    select id, rate, published_at, effective_at from public.commercial_exchange_rates
    where purpose='retail_price_usd_to_mdl' and is_active and is_published
    order by effective_at desc, id limit 1
  ), lines as (
    select p.id, p.sku, p.name, lower(p.external_1c_id) product_ref,
      p.is_active and p.is_visible and p.external_1c_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        and p.external_1c_id <> '00000000-0000-0000-0000-000000000000' visible,
      -- The current portal order uses DEFAULT_UNIT_REF and ZERO_CHARACTERISTIC_REF.
      -- This proves only a manually entered STANDARD order unit, never an old pack.
      case when s.has_variant_stock is false then 'a4f770f7-5a4e-435f-a55f-28cb995d36c9' end unit_ref,
      s.available_quantity stock, s.synced_at, s.freshness_state, s.warehouse_scope_version,
      q.id price_id, q.price_amount amount, q.currency, q.currency_status, q.updated_at priced_at,
      q.valid_from, q.valid_to, q.company_id price_owner,
      case when upper(q.currency) = 'USD' then (select to_jsonb(fx) from fx) end rate
    from public.catalog_products p
    left join public.product_stock_totals s on s.product_id=p.id and s.is_published
    left join prices q on q.product_id=p.id
    where p.id=any(ids)
  )
  select jsonb_build_object('context',to_jsonb(ctx),'rows',
    (select jsonb_agg(to_jsonb(l) order by l.id) from lines l))
  from ctx;
$$;
revoke all on function private.repeat_purchase_snapshot(uuid,uuid[]) from public, anon, authenticated, service_role;

create function public.partner_repeat_purchase_v1(
  p_company uuid, p_cart uuid, p_lines jsonb, p_key uuid,
  p_action text, p_proof text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  selected public.carts;
  normalized jsonb;
  ids uuid[];
  snapshot jsonb;
  checks jsonb;
  allowed boolean;
  proof text;
  signature bytea;
  receipt private.repeat_purchase_receipts;
  version_after bigint;
  actual jsonb;
begin
  if actor is null or p_company is null or p_cart is null or p_key is null
    or p_action is null or p_action not in ('review','commit','status')
    or (p_action='review' and p_proof is not null)
    or (p_action<>'review' and (p_proof is null or p_proof !~ '^[a-f0-9]{64}$'))
    or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 50
    or octet_length(p_lines::text)>8192 then
    raise exception 'Invalid selection' using errcode='22023';
  end if;
  select array_agg(id order by id), jsonb_agg(jsonb_build_object('product_id',id,'quantity',quantity) order by id)
    into ids, normalized
    from (
      select (item->>'id')::uuid id, (item->>'quantity')::integer quantity
      from jsonb_array_elements(p_lines) item
      where jsonb_typeof(item)='object' and item - 'id' - 'quantity' = '{}'::jsonb
        and item->>'id' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        and jsonb_typeof(item->'quantity')='number' and item->>'quantity' ~ '^[1-9][0-9]{0,3}$'
    ) input;
  if (select count(distinct id) from unnest(ids) id) <> jsonb_array_length(p_lines) then
    raise exception 'Invalid or duplicate lines' using errcode='22023';
  end if;

  -- Same ordering as checked reorder: key, company, cart, rows.
  perform pg_advisory_xact_lock(hashtextextended(p_key::text,0));
  selected := private.lock_partner_cart_context(p_company,p_cart,true);
  perform 1 from public.user_profiles where id=actor for share;
  perform 1 from public.partner_companies where id=p_company for share;
  perform 1 from public.company_memberships where user_id=actor and company_id=p_company for share;
  if selected.status is distinct from 'active' or selected.created_by is distinct from actor
    or not exists (select from public.get_effective_company_permissions(p_company) a
      where a.user_id=actor and a.membership_status='active' and not a.is_internal_override
      and a.effective_permission_codes @> array['catalog.view','orders.view','cart.manage',
        'orders.manage','stock.view','pricing.partner_price.view']::text[]) then
    raise exception 'Forbidden' using errcode='42501';
  end if;
  signature := sha256(convert_to(jsonb_build_array(actor,p_company,p_cart,normalized,p_proof)::text,'UTF8'));
  select * into receipt from private.repeat_purchase_receipts where request_key=p_key;
  if found then
    if receipt.fingerprint is distinct from signature then
      raise exception 'Request mismatch' using errcode='PT409';
    end if;
    return jsonb_build_object('state','applied','version',receipt.applied_version);
  elsif p_action='status' then
    return jsonb_build_object('state','unknown');
  end if;

  if p_action='commit' then
    perform 1 from public.cart_items where cart_id=p_cart order by product_id,id for update;
    perform 1 from public.catalog_products where id=any(ids) order by id for share;
    perform 1 from public.product_prices where product_id=any(ids) and is_published
      and external_1c_price_type_id=(select external_1c_price_type_id from public.partner_companies where id=p_company)
      and (company_id is null or company_id=p_company) order by id for share;
    perform 1 from public.product_stock_totals where product_id=any(ids) order by product_id for share;
    perform 1 from public.commercial_exchange_rates where purpose='retail_price_usd_to_mdl'
      and is_active and is_published order by id for share;
  end if;
  snapshot := private.repeat_purchase_snapshot(p_company,ids);
  if snapshot is null then raise exception 'Forbidden' using errcode='42501'; end if;
  if (select count(distinct lower(btrim(x.sku))) from jsonb_to_recordset(snapshot->'rows')
      x(sku text,visible boolean) where x.visible and nullif(btrim(x.sku),'') is not null) <> cardinality(ids)
    or (select count(distinct x.product_ref) from jsonb_to_recordset(snapshot->'rows') x(product_ref text)) <> cardinality(ids)
  then return jsonb_build_object('state','changed'); end if;

  with input as (
    select * from jsonb_to_recordset(normalized) i(product_id uuid,quantity integer)
  ), matches as (
    select product_id, sum(quantity) filter (where commercial_source='STANDARD') standard,
      sum(quantity) total from public.cart_items where cart_id=p_cart and product_id=any(ids) group by product_id
  ), checked as (
    select l.*, coalesce(m.standard,0) prior, i.quantity delta,
      case
        when l.unit_ref is null then 'unit'
        when coalesce(m.standard,0)+i.quantity > 9999 then 'limit'
        when l.priced_at is null or l.priced_at < statement_timestamp()-interval '36 hours'
          or (l.amount>0 and l.currency_status='resolved' and
            (upper(l.currency)='MDL' or (upper(l.currency)='USD' and (l.rate->>'rate')::numeric>0
                and l.rate->>'published_at' is not null))) is not true then 'price'
        when (l.stock>=coalesce(m.total,0)+i.quantity and l.freshness_state='authoritative'
          and l.synced_at>=statement_timestamp()-interval '5 hours') is not true then 'stock'
      end problem
    from input i join jsonb_to_recordset(snapshot->'rows') l(
      id uuid, sku text, unit_ref text, amount numeric, currency text, currency_status text,
      priced_at timestamptz, stock numeric, freshness_state text, synced_at timestamptz, rate jsonb
    ) on l.id=i.product_id left join matches m on m.product_id=i.product_id
  )
  select jsonb_agg(jsonb_build_object('id',id,'sku',sku,'before',prior,'added',delta,
    'unit',unit_ref,'problem',problem,'stock',stock,'amount',amount,'currency',currency,
    'updated',priced_at,'rate',rate->'rate','published',rate->'published_at') order by id),
    bool_and(problem is null) into checks,allowed from checked;
  if jsonb_array_length(checks) is distinct from cardinality(ids) then
    return jsonb_build_object('state','changed');
  end if;
  select encode(extensions.hmac(convert_to(jsonb_build_array(actor,p_company,p_cart,p_key,
    selected.intent_version,selected.updated_at,selected.project_name,normalized,snapshot,checks)::text,'UTF8'),
    secret,'sha256'),'hex') into strict proof from private.repeat_purchase_signing;
  if p_action='review' then
    return jsonb_build_object('state','review','rows',checks,'proof',case when allowed then proof end);
  end if;
  if allowed is not true or proof is distinct from p_proof then
    return jsonb_build_object('state','changed');
  end if;

  actual := public.add_partner_cart_items_checked(p_company,normalized,p_cart);
  select intent_version into version_after from public.carts
    where id=p_cart and created_by=actor and company_id=p_company and status='active';
  if actual->>'cart_id' is distinct from p_cart::text or version_after is distinct from selected.intent_version+cardinality(ids)
    or exists (
      select from jsonb_to_recordset(checks) l(id uuid,"before" integer,added integer)
      left join public.cart_items c on c.cart_id=p_cart and c.product_id=l.id and c.commercial_source='STANDARD'
      where c.quantity is distinct from l."before"+l.added
    ) or private.repeat_purchase_snapshot(p_company,ids) is distinct from snapshot then
    raise exception 'Selection changed' using errcode='PT409';
  end if;
  insert into private.repeat_purchase_receipts(request_key,fingerprint,applied_version)
    values(p_key,signature,version_after);
  return jsonb_build_object('state','applied','version',version_after);
end;
$$;
revoke all on function public.partner_repeat_purchase_v1(uuid,uuid,jsonb,uuid,text,text)
  from public, anon, service_role;
grant execute on function public.partner_repeat_purchase_v1(uuid,uuid,jsonb,uuid,text,text) to authenticated;
commit;
