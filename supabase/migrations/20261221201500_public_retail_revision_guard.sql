-- Keep the active-version check and the existing STABLE reader on the
-- statement's MVCC snapshot. A token is a precondition, never a selector.
create function public.read_public_retail_at_revision_v1(
  p_revision text, p_operation text, p_args jsonb
) returns jsonb
language plpgsql stable security invoker
set search_path = ''
as $$
declare
  locale text := coalesce(p_args->>'p_locale', 'ru');
  category text := p_args->>'p_category_slug';
  query_text text := p_args->>'p_search';
  availability text := p_args->>'p_availability';
  facets jsonb := coalesce(p_args->'p_facets', '{}'::jsonb);
begin
  if p_revision is null or p_revision is distinct from public.get_public_retail_revision_v1() then
    raise sqlstate 'PT409' using message = 'Public catalog revision changed';
  end if;
  -- Static dispatch only. Preserve the legacy defaults and validations.
  case p_operation
    when 'list_public_retail_categories' then
      return public.list_public_retail_categories(locale);
    when 'list_public_retail_products_v6' then
      return public.list_public_retail_products_v6(
        locale, category, query_text, availability, facets, p_args->>'p_mode',
        coalesce((p_args->>'p_limit')::integer, 24), coalesce((p_args->>'p_offset')::integer, 0),
        coalesce((p_args->>'p_period_days')::integer, 365));
    when 'list_public_retail_hot_products_v3' then
      return public.list_public_retail_hot_products_v3(
        locale, category, query_text, availability, facets,
        coalesce((p_args->>'p_limit')::integer, 24), coalesce((p_args->>'p_offset')::integer, 0),
        coalesce((p_args->>'p_period_days')::integer, 365));
    when 'list_public_retail_facets_v2' then
      return public.list_public_retail_facets_v2(
        category, query_text, availability, facets, locale, coalesce((p_args->>'p_max_values')::integer, 30));
    when 'get_public_retail_showcase_v7' then
      return public.get_public_retail_showcase_v7(
        locale, p_args->>'p_rotation_seed', coalesce((p_args->>'p_popular_period_days')::integer, 365),
        coalesce((p_args->>'p_new_period_days')::integer, 365), coalesce((p_args->>'p_hot_period_days')::integer, 365));
    when 'get_public_retail_product' then
      return public.get_public_retail_product(p_args->>'p_slug', locale);
    when 'list_public_retail_related_products' then
      return public.list_public_retail_related_products(p_args->>'p_slug', locale, coalesce((p_args->>'p_limit')::integer, 6));
    when 'list_public_retail_sitemap_inventory' then
      return public.list_public_retail_sitemap_inventory();
    else
      raise sqlstate '22023' using message = 'Unknown public catalog operation';
  end case;
end
$$;

revoke all on function public.read_public_retail_at_revision_v1(text, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.read_public_retail_at_revision_v1(text, text, jsonb) to anon;
