-- Local campaign fixture only. Tests the same authenticated entry point used by the app.
begin;
set local plpgsql.check_asserts = on;
set local role authenticated;
set local request.jwt.claim.sub = 'aa500000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"aa500000-0000-4000-8000-000000000002","role":"authenticated"}';

do $$
declare
  company constant uuid := 'ba500000-0000-4000-8000-000000000001';
  endpoint constant oid := 'public.create_estimate_v3(uuid,text,uuid,text,text,text,integer,uuid)'::regprocedure;
  key_ref uuid := gen_random_uuid();
  draft public.estimates;
  retry public.estimates;
begin
  if current_setting('application_name') <> 'estimate-draft-disposable' then
    raise exception 'Disposable local fixture required';
  end if;
  assert has_function_privilege('authenticated', endpoint, 'execute');
  assert not has_function_privilege('anon', endpoint, 'execute');
  select * into draft from public.create_estimate_v3(company, 'Fixture', null, 'Untrusted', null, 'USD', 14, key_ref);
  assert draft.id is not null and draft.status = 'draft' and draft.final_customer_id is null and draft.customer_name is null;
  select * into retry from public.create_estimate_v3(company, 'Fixture', null, null, null, 'USD', 14, key_ref);
  assert draft.id = retry.id;
  begin
    perform public.create_estimate_v3(company, 'Fixture', gen_random_uuid(), null, null, 'USD', 14, gen_random_uuid());
    raise exception 'Unverified customer accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.create_estimate_v3(gen_random_uuid(), 'Fixture', null, null, null, 'USD', 14, gen_random_uuid());
    raise exception 'Unauthorized company accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;
rollback;
