-- Bounded, read-only snapshot. SQL-standard invoker wrapper resolves the private
-- function at definition time. No schema usage or table grants for clients.
create schema if not exists private;

create or replace function private.b2b_sales_intelligence_v1(p_from date, p_to date)
returns jsonb language plpgsql stable security definer
set search_path = ''
as $$
declare
  z constant text := 'Europe/Chisinau';
  d integer := p_to - p_from + 1;
  start_at timestamptz := p_from::timestamp at time zone z;
  prev_at timestamptz := (p_from-d)::timestamp at time zone z;
  end_at timestamptz := least((p_to+1)::timestamp at time zone z,statement_timestamp());
  result jsonb;
begin
  if not exists(
    select 1 from public.get_effective_internal_permissions() p
    where p.user_id=auth.uid() and p.profile_status='active' and p.is_platform_admin
      and p.effective_permission_codes @> array['admin.analytics.view','admin.orders.view','admin.companies.view','admin.finance.view']
  ) then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if d is null or d not between 1 and 366 or p_to > (statement_timestamp() at time zone z)::date then
    raise exception 'invalid sales period' using errcode='22023';
  end if;

  with companies as materialized (
    select c.id,c.display_name as name,u.full_name as manager,
      case when m.valid_until>statement_timestamp() then m.status end as momentum
    from public.partner_companies c
    left join public.user_profiles u on u.id=c.assigned_internal_manager_user_id
    left join public.partner_momentum_snapshots m on m.company_id=c.id
    where c.status='active'
  ), periods as (
    select true as curr,start_at a,end_at b
    union all select false,prev_at,start_at
  ), events as (
    select e.company_id, e.occurred_at>=start_at curr,
      min(e.occurred_at) filter(where e.event_name='product_viewed') first_view,
      bool_or(e.event_name='search_no_results') gap,
      bool_or(e.event_name='product_added_to_cart') cart,
      bool_or(e.event_name='checkout_started') checkout
    from public.partner_behavior_events e
    join companies c on c.id=e.company_id
    where e.occurred_at>=prev_at and e.occurred_at<end_at
    group by 1,2
  ), orders as materialized (
    select o.id,o.company_id,o.submitted_at, o.submitted_at>=start_at curr,
      (o.submitted_at at time zone z)::date as day,
      o.external_1c_ref ref,o.external_1c_number num,
      case when o.currency_code='MDL' then o.document_total end amount
    from public.partner_orders o join companies c on c.id=o.company_id
    where o.status='submitted' and o.integration_status='confirmed'
      and o.authoritative_presence='confirmed_present_in_1c'
      and o.submitted_at>=prev_at and o.submitted_at<end_at
  ), history as (
    select h.company_id, count(*) n
    from public.partner_order_history h join companies c on c.id=h.company_id
    where h.one_c_document_date>=start_at and h.one_c_document_date<end_at
      and h.one_c_state_code='completed' and h.one_c_posted and not h.one_c_deletion_mark
      and h.last_existence_result is distinct from 'absent'
    group by 1
  ), facts as (
    select c.id,c.name,c.manager,c.momentum,p.curr,
      e.company_id is not null as active, e.first_view is not null as viewed,
      coalesce(e.cart,false) cart,coalesce(e.gap,false) gap,coalesce(e.checkout,false) checkout,
      coalesce(h.n,0) as completed,
      count(o.id) orders,case when count(o.amount)=count(o.id) then coalesce(sum(o.amount),0) end amount,
      extract(epoch from (p.b-e.first_view)) as observed,
      extract(epoch from ((min(o.submitted_at) filter(where o.submitted_at>=e.first_view))-e.first_view)) as elapsed
    from companies c cross join periods p
    left join events e on e.company_id=c.id and e.curr=p.curr
    left join orders o on o.company_id=c.id and o.curr=p.curr
    left join history h on h.company_id=c.id and p.curr
    group by c.id,c.name,c.manager,c.momentum,p.curr,p.b,e.company_id,e.first_view,e.cart,e.gap,e.checkout,h.n
  ), days as (
    select day,count(*) orders,case when count(amount)=count(*) then sum(amount) end amount
    from orders group by day
  ), current_orders as (
    select o.*,count(*) over(partition by company_id,ref) as ref_count from orders o where o.curr
  ), linked as (
    select o.company_id,o.num,o.amount,
      case when direct.id is not null then 'direct' when extra.id is not null then 'additional' else 'missing' end as link,
      coalesce(direct.id,extra.id) as history_id,
      coalesce(direct.origin_type,extra.origin_type) as technical,
      case when coalesce(direct.currency_code,extra.currency_code)='MDL' then coalesce(direct.document_total,extra.document_total) end as history_amount
    from current_orders o
    left join public.partner_order_history direct on direct.portal_order_id=o.id and direct.company_id=o.company_id
      and not direct.one_c_deletion_mark and direct.last_existence_result is distinct from 'absent'
    left join public.partner_order_history extra on direct.id is null and o.ref_count=1 and extra.portal_order_id is null
      and extra.company_id=o.company_id and extra.external_1c_order_ref=o.ref
      and not extra.one_c_deletion_mark and extra.last_existence_result is distinct from 'absent'
  ), diagnostics as (
    select l.company_id,l.num,l.amount,l.link,l.technical,l.history_amount,exists(
      select 1 from public.partner_document_orders x join public.partner_documents doc on doc.id=x.document_id
      where x.order_history_id=l.history_id and doc.company_id=l.company_id and doc.source_system='onec'
        and doc.document_type='delivery_note' and doc.status='available' and doc.is_current
    ) as invoiced from linked l
  )
  select jsonb_build_object(
    'asOf',statement_timestamp(),'previousFrom',p_from-d,'previousTo',p_from-1,
    'sync',(select status from public.partner_order_history_global_sync_state where singleton_key=1),
    'facts',coalesce((select jsonb_agg(f order by f.id,f.curr) from facts f),'[]'::jsonb),
    'days',coalesce((select jsonb_agg(day_row order by day_row.day) from days day_row),'[]'::jsonb),
    'matches',coalesce((select jsonb_agg(m order by m.num,m.company_id) from diagnostics m),'[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function private.b2b_sales_intelligence_v1(date,date) from public,anon,authenticated;
grant execute on function private.b2b_sales_intelligence_v1(date,date) to authenticated;

create or replace function public.b2b_sales_intelligence_v1(p_from date,p_to date)
returns jsonb language sql stable security invoker set search_path=''
return private.b2b_sales_intelligence_v1(p_from,p_to);
revoke all on function public.b2b_sales_intelligence_v1(date,date) from public,anon,authenticated;
grant execute on function public.b2b_sales_intelligence_v1(date,date) to authenticated;
