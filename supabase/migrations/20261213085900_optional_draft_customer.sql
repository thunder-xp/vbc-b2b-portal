begin;

create or replace function public.create_estimate_v3(
  target_company_id uuid,
  estimate_name text,
  target_final_customer_id uuid,
  target_customer_name text,
  target_project_name text,
  target_currency_code text,
  target_validity_days integer,
  request_key uuid
)
returns public.estimates
language plpgsql
security definer
set search_path = ''
as $$
declare
  customer public.partner_final_customers;
  created public.estimates;
begin
  -- The original v2 draft supports an unassigned customer. Keep that contract
  -- for a blank or catalog-backed draft. Never trust a free-form customer name.
  if target_final_customer_id is null then
    select * into created from public.create_estimate_v2(
      target_company_id, estimate_name, null, target_project_name,
      target_currency_code, target_validity_days, request_key
    );
    if created.final_customer_id is not null then
      raise exception 'Estimate request key was reused with another customer.' using errcode = '22023';
    end if;
    return created;
  end if;
  select * into customer from public.partner_final_customers
  where id = target_final_customer_id and company_id = target_company_id and archived_at is null;
  if customer.id is null then raise exception 'Final customer is not available.' using errcode = '42501'; end if;

  select * into created from public.create_estimate_v2(
    target_company_id, estimate_name, customer.display_name, target_project_name,
    target_currency_code, target_validity_days, request_key
  );
  if created.final_customer_id is not null and created.final_customer_id <> customer.id then
    raise exception 'Estimate request key was reused with another customer.' using errcode = '22023';
  end if;
  if created.final_customer_id is null then
    update public.estimates set final_customer_id = customer.id where id = created.id returning * into created;
    insert into public.partner_final_customer_events (customer_id, company_id, actor_user_id, event_type, metadata)
    values (customer.id, customer.company_id, auth.uid(), 'estimate_attached', jsonb_build_object('estimate_id', created.id));
  end if;
  return created;
end;
$$;

-- CREATE OR REPLACE preserves the authenticated-only grant.
commit;
