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

-- Source observation != row mutation. No backfill from existing timestamps.
-- Only the token-checked atomic publisher can advance a cohort. Its members
-- are exact versions, not products presumed covered by a healthy domain.
create table private.repeat_source_heads (
  domain text primary key check (domain in ('prices','stock')),
  run_id uuid not null,
  observed_at timestamptz not null
);
create table private.repeat_source_members (
  domain text not null references private.repeat_source_heads,
  item uuid not null,
  version bytea not null,
  -- NULL joins the current cohort. A key skipped by an incremental scan
  -- keeps ONLY the observation of its last explicit inclusion.
  detached_at timestamptz,
  primary key (domain,item)
);
alter table private.repeat_source_heads enable row level security;
alter table private.repeat_source_members enable row level security;
revoke all on private.repeat_source_heads,private.repeat_source_members
  from public,anon,authenticated,service_role;

-- PostgreSQL binary records include field types, NULL markers and lengths.
-- Include row id, ownership, currency, validity, source lineage and mutation
-- timestamp, plus the live ERP mapping. No mutable cohort time in the proof.
create function private.repeat_price_version(p public.product_prices, ref text)
returns bytea language sql stable strict set search_path='' as $$
  select sha256(record_send(row(p.*,ref)));
$$;
create function private.repeat_stock_version(s public.product_stock_totals, ref text)
returns bytea language sql stable strict set search_path='' as $$
  select sha256(record_send(row(s.*,ref)));
$$;
create function private.repeat_fresh(observed timestamptz, checked timestamptz, budget interval)
returns boolean language sql immutable set search_path='' as $$
  select coalesce(isfinite(observed) and observed between checked-budget and checked,false);
$$;
revoke all on function private.repeat_price_version(public.product_prices,text),
  private.repeat_stock_version(public.product_stock_totals,text),
  private.repeat_fresh(timestamptz,timestamptz,interval)
  from public,anon,authenticated,service_role;

-- Keep the existing publication/registration transaction and lease checks.
-- Only the existing backend role can enter the wrapper. No direct access
-- to the private implementation, coverage data or caller-supplied clocks.
alter function public.publish_commercial_sync_chunk(text,uuid,uuid) set schema private;
revoke all on function private.publish_commercial_sync_chunk(text,uuid,uuid)
  from public,anon,authenticated,service_role;
create function public.publish_commercial_sync_chunk(p_domain text,p_sync_id uuid,p_token uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  observed timestamptz;
  previous timestamptz;
  partial_prices boolean := false;
  price_rows public.product_price_sync_stage[];
  stock_rows public.stock_balance_sync_stage[];
  included text[];
  result jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_domain='prices' then
    select started_at,sync_mode='incremental' into strict observed,partial_prices
    from public.price_sync_state
    where id='product_prices' and active_sync_id=p_sync_id and active_chunk_token=p_token
      and status='running' and scan_complete and current_stage='price_publication' for update;

    -- Capture BEFORE self-healing fills the gaps from local prices. An
    -- older SliceLast entry superseded during that fill cannot match below.
    select array_agg(s) into price_rows
    from public.product_price_sync_stage s
    join public.product_price_type_sync_stage t on t.sync_id=s.sync_id
      and t.external_ref=s.external_price_type_ref and t.is_active
    join public.product_currency_sync_stage c on c.sync_id=t.sync_id
      and c.external_ref=t.currency_ref and c.is_active
    where s.sync_id=p_sync_id and s.is_current and s.amount>0
      and s.external_characteristic_ref='00000000-0000-0000-0000-000000000000';
  elsif p_domain='stock' then
    select case when snapshot_time is not null and started_at is not null
                 and greatest(snapshot_time,started_at)<=clock_timestamp()
                then least(snapshot_time,started_at) end into strict observed
    from public.stock_sync_state
    where id='exact_stock' and active_sync_id=p_sync_id and active_chunk_token=p_token
      -- resume_failed_stock_sync keeps the original scan and returns queued.
      and status in ('queued','running') and scan_complete and current_stage='stock_publication' for update;

    select array_agg(external_ref) into included from public.stock_warehouse_sync_stage
      where sync_id=p_sync_id and is_active;
    select array_agg(s) into stock_rows from public.stock_balance_sync_stage s
    where s.sync_id=p_sync_id and s.external_characteristic_ref='00000000-0000-0000-0000-000000000000'
      and s.balance_kind in ('physical','reserved');
  else
    raise exception 'Unsupported source' using errcode='22023';
  end if;
  select observed_at into previous from private.repeat_source_heads where domain=p_domain for update;
  if observed is null or not isfinite(observed) or observed>clock_timestamp() or observed<=previous then
    raise exception 'Invalid or out-of-order source observation' using errcode='55000';
  end if;
  result := private.publish_commercial_sync_chunk(p_domain,p_sync_id,p_token);

  insert into private.repeat_source_heads(domain,run_id,observed_at) values(p_domain,p_sync_id,observed)
  on conflict(domain) do update set run_id=excluded.run_id, observed_at=excluded.observed_at;

  -- One head write for an identical cohort. Never restamp commercial rows.
  if p_domain='prices' then
    merge into private.repeat_source_members m using (
      select p.id,private.repeat_price_version(p,c.external_1c_id) as version
      from unnest(price_rows) r
      join public.catalog_products c on c.external_1c_id=r.external_product_ref
      join public.price_types t on t.external_ref=r.external_price_type_ref and t.is_active
      join public.product_prices p on p.product_id=c.id and p.external_product_ref=r.external_product_ref
        and p.external_1c_price_type_id=r.external_price_type_ref and p.price_type_id=t.id
        and p.company_id is null and p.is_published and p.is_active
        and p.effective_at=r.effective_at and p.valid_from=r.effective_at and p.valid_to is null
        and p.price_amount=r.amount and p.currency=t.currency_code and p.currency_status='resolved'
    ) src on m.domain='prices' and m.item=src.id
    when matched and (m.version<>src.version or m.detached_at is not null)
      then update set version=src.version,detached_at=null
    when not matched by target then insert(domain,item,version) values('prices',src.id,src.version)
    when not matched by source and m.domain='prices' and
      (not partial_prices or m.detached_at < observed-interval '36 hours') then delete
    when not matched by source and m.domain='prices' and m.detached_at is null
      then update set detached_at=previous;
  else
    -- Reconstruct only v1 default-unit totals from this exact warehouse scan.
    -- Missing warehouse, unobserved item, other variant or stale scope => no proof.
    merge into private.repeat_source_members m using (
      with balances as (
        select r.external_product_ref, w.id,
          max(r.quantity) filter(where r.balance_kind='physical') physical,
          coalesce(max(r.quantity) filter(where r.balance_kind='reserved'),0) reserved
        from unnest(stock_rows) r
        join public.stock_warehouses w on w.external_ref=r.external_warehouse_ref
          and w.public_included and w.is_active and w.external_ref=any(included)
        group by r.external_product_ref,w.id
      ), qty as (
        select external_product_ref, sum(physical) physical,sum(reserved) reserved,
          sum(greatest(0,physical-reserved)) available
        from balances group by external_product_ref having sum(physical)>0
      )
      select c.id,private.repeat_stock_version(s,c.external_1c_id) as version
      from qty q join public.catalog_products c on c.external_1c_id=q.external_product_ref
      join public.product_stock_totals s on s.product_id=c.id
        and s.is_published and s.freshness_state='authoritative' and s.has_variant_stock is false
        and s.warehouse_scope_version='principal_chisinau:v1'
        and s.physical_quantity=q.physical and s.reserved_quantity=q.reserved and s.available_quantity=q.available
      where not exists (select from public.stock_warehouses w where w.is_active and w.public_included
        and (w.external_ref=any(included)) is not true)
    ) src on m.domain='stock' and m.item=src.id
    when matched and m.version<>src.version then update set version=src.version
    when not matched by target then insert(domain,item,version) values('stock',src.id,src.version)
    when not matched by source and m.domain='stock' then delete;
  end if;
  return result;
end;
$$;
revoke all on function public.publish_commercial_sync_chunk(text,uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.publish_commercial_sync_chunk(text,uuid,uuid) to service_role;

-- Materialize all commercial inputs on one statement snapshot. Called again
-- after upsert (before commit) to also catch new overrides, denials or FX rows.
create function private.repeat_purchase_snapshot(company uuid, ids uuid[])
returns jsonb language sql volatile set search_path = '' as $$
  with instant as materialized (select clock_timestamp() checked), ctx as materialized (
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
      pm.version price_version, sm.version stock_version,
      private.repeat_fresh(coalesce(pm.detached_at,ph.observed_at),instant.checked,interval '36 hours')
        and q.valid_from<=instant.checked and (q.valid_to is null or q.valid_to>=instant.checked) price_ok,
      private.repeat_fresh(sh.observed_at,instant.checked,interval '5 hours') stock_ok,
      case when upper(q.currency) = 'USD' then (select to_jsonb(fx) from fx) end rate
    from public.catalog_products p
    left join public.product_stock_totals s on s.product_id=p.id and s.is_published
    left join prices q on q.product_id=p.id
    cross join instant
    left join public.product_prices pp on pp.id=q.id and pp.company_id is null
    left join private.repeat_source_members pm on pm.domain='prices' and pm.item=pp.id
      and pm.version=private.repeat_price_version(pp,p.external_1c_id)
    left join private.repeat_source_heads ph on ph.domain=pm.domain
    left join private.repeat_source_members sm on sm.domain='stock' and sm.item=p.id
      and sm.version=private.repeat_stock_version(s,p.external_1c_id)
    left join private.repeat_source_heads sh on sh.domain=sm.domain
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
        when l.price_ok is not true
          or (l.amount>0 and l.currency_status='resolved' and
            (upper(l.currency)='MDL' or (upper(l.currency)='USD' and (l.rate->>'rate')::numeric>0
                and l.rate->>'published_at' is not null))) is not true then 'price'
        when (l.stock>=coalesce(m.total,0)+i.quantity and l.freshness_state='authoritative'
          and l.stock_ok) is not true then 'stock'
      end problem
    from input i join jsonb_to_recordset(snapshot->'rows') l(
      id uuid, sku text, unit_ref text, amount numeric, currency text, currency_status text,
      priced_at timestamptz, stock numeric, freshness_state text, price_ok boolean, stock_ok boolean, rate jsonb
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

  -- Do not sign a moving clock. Re-evaluate after waits and directly before
  -- the write. The existing post-write snapshot also rolls back a late expiry.
  if private.repeat_purchase_snapshot(p_company,ids) is distinct from snapshot then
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
