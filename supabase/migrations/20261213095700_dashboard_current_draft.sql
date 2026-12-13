-- Draft status alone also matches estimates with a sent or accepted version.
-- Restrict the existing single-row continuation before ordering and limiting.
do $migration$
declare
  definition text := replace(pg_get_functiondef(
    'public.get_partner_workspace_dashboard_v2(uuid)'::regprocedure
  ), E'\r\n', E'\n');
  predicate text := $filter$and estimate.status = 'draft'
      and estimate.archived_at is null$filter$;
begin
  if array_length(string_to_array(definition, predicate), 1) <> 2 then
    raise exception 'Unexpected partner dashboard draft selection';
  end if;
  execute replace(definition, predicate, predicate || $live$
      and estimate.deleted_at is null
      and estimate.lifecycle_status = 'draft'
      and estimate.accepted_version_id is null
      and estimate.lifecycle_order_id is null$live$);
end
$migration$;
