-- One relevance policy for the existing catalog and its published retail snapshot.
-- No new endpoint, external search service, per-product price read or write trigger.
begin;

create function private.catalog_search_text(value text)
returns text language sql immutable parallel safe set search_path = '' as $$
  select translate(lower(coalesce(value, '')), 'ăâîșşțţё,', 'aaissttе.')
$$;

create function private.catalog_search_number(value text)
returns numeric language sql immutable parallel safe set search_path = '' as $$
  select case when btrim(value) ~ '^[0-9]{1,12}([.,][0-9]{1,6})?$'
    then replace(btrim(value), ',', '.')::numeric end
$$;

-- Parse once per RPC. Range keys travel in the existing multi-value filter map.
-- Only decimal scalar bounds are accepted. Exact facet values keep their original
-- semantics and remain in the original query, including facet self-exclusion.
create function private.catalog_search_plan(query text, filters jsonb)
returns jsonb language plpgsql immutable parallel safe set search_path = '' as $$
declare
  q text := private.catalog_search_text(btrim(query));
  -- A separated alphanumeric part number may itself contain MP/PoE/NVR.
  -- Never turn its fragments into requirements or apply typo corrections.
  identifier boolean := q ~ '^(?=.*[0-9])[a-z0-9]+(?:[-/._][a-z0-9]+)*$'
      and q !~ '^[0-9]+(?:\.[0-9]+)?-?(?:mpx?|mm|tb|ch|channels?|canale?|ports?|porturi)$';
  words text;
  brand text;
  typo boolean;
  corrected text;
  item record;
  hit text[];
  kind text;
  specs jsonb := '{}';
  bounds jsonb := '{}';
  bound numeric;
  key text;
begin
  if length(q) > 160 then
    raise exception 'Search query is too long.' using errcode = '22023';
  end if;
  for item in select * from jsonb_each(filters) where jsonb_each.key ~
    '^(price_(min|max)|(min|max)_property_[0-9a-f-]{36})$'
  loop
    bound := private.catalog_search_number(item.value->>0);
    if bound is null or jsonb_typeof(item.value) <> 'array'
       or jsonb_array_length(item.value) <> 1 then
      raise exception 'Invalid catalog range.' using errcode = '22023';
    end if;
    bounds := bounds || jsonb_build_object(item.key, bound);
  end loop;
  if q = '' and bounds = '{}' then return null; end if;

  words := case when identifier then '' else btrim(regexp_replace(q, '[^[:alnum:].]+', ' ', 'g')) end;
  -- Whole words only, never fuzzy-match a number or modify an identifier.
  corrected := regexp_replace(words, '\m(камеар|камреа|камра)\M', 'камера', 'g');
  corrected := regexp_replace(corrected, '\m(camra|camrea)\M', 'camera', 'g');
  corrected := regexp_replace(corrected, '\m(swtich|swith)\M', 'switch', 'g');
  corrected := regexp_replace(corrected, '\mкомутатор\M', 'коммутатор', 'g');
  corrected := regexp_replace(corrected, '\mвидеорегистатор\M', 'видеорегистратор', 'g');
  corrected := regexp_replace(corrected, '\mhard diks\M', 'hard disk', 'g');
  corrected := regexp_replace(corrected, '\mdisc drur\M', 'disc dur', 'g');
  corrected := regexp_replace(corrected, '\mdahau\M', 'dahua', 'g');
  typo := corrected <> words;
  words := corrected;
  brand := substring(words from '\m(dahua|hikvision|seagate|western digital|mikrotik|ajax)\M');
  if brand is not null then words := replace(words,brand,' '); end if;

  for item in select * from (values
    ('ip_camera', 'ip (camera|камера)|(camera|камера) ip'),
    ('camera', 'camera|камера'),
    ('hdd', 'hdd|жесткий диск|винчестер|hard disk|disc dur'),
    ('nvr', 'nvr|сетевой видеорегистратор|videoregistrator de retea|network video recorder'),
    ('switch', 'switch|коммутатор'),
    ('intercom', 'video intercom|видеодомофон|videointerfon'),
    ('supply', 'power supply|блок питания|sursa de alimentare'),
    ('solar', 'solar panel|солнечная панель|panou solar')
  ) dictionary(id, pattern) loop
    hit := regexp_match(words, '\m(' || item.pattern || ')\M');
    if hit is not null then
      words := replace(words, hit[1], ' ');
      kind := item.id;
      exit;
    end if;
  end loop;

  if words ~ '\mpoe\M' then
    specs := specs || '{"poe":true}'::jsonb;
    words := regexp_replace(words, '\mpoe\M', ' ', 'g');
  end if;
  if words ~ '\mwi *fi\M' then
    specs := specs || '{"wifi":true}'::jsonb;
    words := regexp_replace(words, '\mwi *fi\M', ' ', 'g');
  end if;
  if words ~ '\m(с солнечной панелью|cu panou solar|with solar panel|solar panel|panou solar|солнечная панель)\M' then
    specs := specs || '{"solar":true}'::jsonb;
    words := regexp_replace(words, '\m(с солнечной панелью|cu panou solar|with solar panel|solar panel|panou solar|солнечная панель)\M', ' ', 'g');
  end if;
  for hit in select regexp_matches(words,
    '\m(([0-9]{1,6}(?:\.[0-9]{1,4})?) *(mpx?|мп|mm|мм|tb|тб|канал(?:а|ов|ы)?|ch|channels?|canale?|ports?|porturi|порт(?:а|ов|ы)?))\M', 'g')
  loop
    key := case when hit[3] in ('mp','mpx','мп') then 'mp'
                when hit[3] in ('mm','мм') then 'mm'
                when hit[3] in ('tb','тб') then 'tb'
                when hit[3] ~ '^(port|порт)' then 'ports'
                else 'channels' end;
    if specs ? key and (specs->>key)::numeric <> hit[2]::numeric then
      return '{"invalid":true}'::jsonb;
    end if;
    specs := specs || jsonb_build_object(key, hit[2]::numeric);
    words := replace(words, hit[1], ' ');
  end loop;
  return jsonb_strip_nulls(jsonb_build_object(
    'raw', nullif(q, ''),
    'flat', nullif(regexp_replace(q, '[^[:alnum:]]', '', 'g'), ''),
    'kind', kind, 'brand', brand, 'identifier', case when identifier then true end,
    'terms', btrim(regexp_replace(words, ' +', ' ', 'g')),
    'typo', case when typo then true end,
    'specs', nullif(specs, '{}'::jsonb),
    'bounds', nullif(bounds - 'price_min' - 'price_max', '{}'::jsonb),
    'price_min', bounds->'price_min', 'price_max', bounds->'price_max'
  ));
end;
$$;

-- The two projections supply the same public label/value shape. Ignore missing,
-- unresolved, mixed-unit or contradictory values. A description that mentions
-- PoE or 16 channels cannot satisfy a technical condition.
create function private.catalog_search_specs(
  plan jsonb, attributes jsonb, disk_text text
) returns boolean language plpgsql immutable parallel safe set search_path = '' as $$
declare
  pending jsonb := coalesce(plan->'specs','{}');
  bounds jsonb := coalesce(plan->'bounds','{}');
  spec jsonb;
  label text;
  value text;
  prop text;
  number_value numeric;
  capacity text[];
begin
  for spec in select * from jsonb_array_elements(attributes) loop
    value := private.catalog_search_text(btrim(spec->>'value'));
    if value = '' then continue; end if;
    prop := spec->>'key';
    if bounds ? ('min_' || prop) or bounds ? ('max_' || prop) then
      number_value := private.catalog_search_number(value);
      if number_value between coalesce((bounds->>('min_'||prop))::numeric,0)
                          and coalesce((bounds->>('max_'||prop))::numeric,'Infinity'::numeric) then
        bounds := bounds - ('min_' || prop) - ('max_' || prop);
      end if;
    end if;
    if pending <> '{}' then
      label := translate(private.catalog_search_text(coalesce(spec->>'labelRu',spec->>'labelRo')), '- _', '');
      if label in ('разрешениеmpx','разрешениеmp','resolutionmp','rezolutiemp','resolution','разрешение','rezolutie')
         and private.catalog_search_number(regexp_replace(value,' *(mpx?|мп)$','')) = (pending->>'mp')::numeric then
        pending := pending - 'mp';
      elsif label in ('фокусноерасстояние','focallength','distantafocala','focala')
         and private.catalog_search_number(regexp_replace(value,' *(mm|мм)$','')) = (pending->>'mm')::numeric then
        pending := pending - 'mm';
      elsif label in ('цифровыеканалы','каналы','каналов','channels','canale','ipchannels')
         and private.catalog_search_number(value) = (pending->>'channels')::numeric then
        pending := pending - 'channels';
      elsif label in ('порты','ports','porturi')
         and private.catalog_search_number(value) = (pending->>'ports')::numeric then
        pending := pending - 'ports';
      elsif label in ('передачаданных','datatransmission','conectivitate') then
        if value ~ '\mpoe\M' then pending := pending - 'poe'; end if;
        if value ~ '\mwi[- ]?fi\M' then pending := pending - 'wifi'; end if;
      elsif label in ('poeпитание','poe','wifi','солнечнаяпанель','solarpanel','panousolar')
          and value in ('да','yes','da','true','1') then
        pending := pending - case when label in ('poeпитание','poe') then 'poe'
                                  when label = 'wifi' then 'wifi' else 'solar' end;
      elsif label in ('емкость','объем','capacity','capacitate','емкостьтб','capacitytb','capacitatetb') then
        if (value ~ '(tb|тб)$' or label ~ '(tb|тб)$')
            and private.catalog_search_number(regexp_replace(value,' *(tb|тб)$','')) = (pending->>'tb')::numeric then
          pending := pending - 'tb';
        elsif pending ? 'tb' then
          return false;
        end if;
      end if;
    end if;
    if pending = '{}' and bounds = '{}' then return true; end if;
  end loop;
  -- The disk family currently lacks a capacity facet. Accept only explicit
  -- unit-bound capacity on a confirmed HDD, never decode it from a part number.
  if pending ? 'tb' and disk_text is not null then
    capacity := regexp_match(disk_text,'\m([0-9]+(?:\.[0-9]+)?) *(?:tb|тб)\M');
    if private.catalog_search_number(capacity[1]) = (pending->>'tb')::numeric then
      pending := pending - 'tb';
    end if;
  end if;
  return pending = '{}' and bounds = '{}';
end;
$$;

-- Return NULL for a non-match. Ranking happens before pagination, then the
-- original deterministic catalog order resolves ties.
create function private.catalog_search_rank(
  plan jsonb, sku text, model text, translated_model text,
  brand text, category text, description text, attributes jsonb
) returns integer language plpgsql immutable parallel safe set search_path = '' as $$
declare
  q text := plan->>'raw';
  flat text := plan->>'flat';
  kind text := plan->>'kind';
  terms text := plan->>'terms';
  title text;
  model_id text;
  sku_id text;
  family text;
  disk_text text;
  haystack text;
  word text;
  score integer;
begin
  if plan ? 'invalid' then return null; end if;
  if q is not null then
    title := lower(model);
    if lower(sku) = q or title = q or lower(translated_model) = q then
      score := 0;
    elsif flat is null then return null;
    else
      -- Avoid Unicode regexp work on every candidate for a part number.
      -- Keep the separator set aligned with the model spellings used by ERP.
      model_id := translate(title,' -_.:/\()+,[]','');
      sku_id := translate(lower(sku),' -_.:/\()+,[]','');
      translated_model := lower(translated_model);
      if flat = model_id or flat = sku_id
          or (left(title,3) in ('dh-','dh ') and flat = substr(model_id,3))
          or (left(title,4) in ('dhi-','dhi ') and flat = substr(model_id,4))
          or flat = translate(translated_model,' -_.:/\()+,[]','') then
        score := 1;
      elsif (kind is null or flat ~ '[0-9]') and not (plan ? 'specs') and
            (strpos(model_id,flat) > 0 or strpos(sku_id,flat) > 0
             or strpos(translate(translated_model,' -_.:/\()+,[]',''), flat) > 0) then
        score := 2;
      elsif plan ? 'identifier' then
        return null;
      end if;
    end if;
  end if;
  if score is null and q is not null then
    title := private.catalog_search_text(title || ' ' || coalesce(translated_model,''));
    category := private.catalog_search_text(category);
    family := category || ' ' || title;
    if plan ? 'brand' then
      if strpos(coalesce(nullif(private.catalog_search_text(brand),''),
                title || ' ' || private.catalog_search_text(description)), plan->>'brand') = 0 then
        return null;
      end if;
      score := 4;
    end if;
    if kind is not null then
      if kind = 'hdd' then
        disk_text := title || ' ' || private.catalog_search_text(description);
        if family ~ '\m(nvr|xvr|dvr|видеорегистратор|videoregistrator|ssd|ram|лоток|tray|аксессуар|accesori|accessor)' or
          not (title ~ '\m(hdd\M|wd[0-9]+pur|st[0-9]+v[xe]|ds[0-9]+hkvs|жесткий диск|hard disk|disc dur)'
            or category ~ '\m(hdd\M|жесткие диски|hard disks|discuri dure)'
            or (category ~ '(хранение данных|storage|stocare)'
              and disk_text ~ '\m(hdd\M|жесткий диск|hard disk|disc dur)')) then
          return null;
        end if;
      elsif not (case kind
        when 'ip_camera' then family ~ '\m(ip[- ]*(камер|camera|camere)|камер[аы][ -]*ip\M|camer[ae] ip\M|ipc[- ]?[a-z0-9])'
        when 'camera' then family ~ '\m(камер[аы]|camer[ae]|видеокамер|ipc[- ]?[a-z0-9])'
        when 'nvr' then family ~ '\m(nvr([0-9]|\M)|сетев(ой|ые) (ip[- ])?видеорегистратор|videoregistrator de retea|network video recorder)'
        when 'switch' then family ~ '\m(switch(es|uri)?\M|коммутатор)'
        when 'intercom' then family ~ '\m(видеодомофон|video intercom|videointerfon)'
        when 'supply' then family ~ '\m(блок[и]? питания|источник[и]? питания|power suppl(y|ies)|surs[ae] de alimentare)'
        when 'solar' then family ~ '\m(солнечн(ая|ые) панел|solar panel|panou(ri)? solar)'
        else false end) then return null;
      end if;
    end if;
    if terms <> '' then
      brand := private.catalog_search_text(brand);
      if strpos(category, terms) > 0 then score := 3;
      elsif strpos(title, terms) > 0 or strpos(brand, terms) > 0 then score := 4;
      else
        haystack := family || ' ' || brand || ' ' || lower(sku);
        if length(terms) >= 3 then haystack := haystack || ' ' || private.catalog_search_text(description); end if;
        foreach word in array string_to_array(terms,' ') loop
          if strpos(haystack,word) = 0 then return null; end if;
        end loop;
        score := 5;
      end if;
    end if;
    if plan ? 'typo' then score := 6;
    elsif plan ? 'specs' or strpos(category,q) > 0 then score := 3;
    elsif strpos(title,q) > 0 then score := 4;
    else score := coalesce(score,5); end if;
  end if;
  -- Explicit facet ranges still apply to exact matches.
  if score in (0,1) then plan := plan - 'specs'; end if;
  if (plan ? 'bounds' or plan ? 'specs')
     and not private.catalog_search_specs(plan, attributes, disk_text) then return null; end if;
  return coalesce(score, 0);
end;
$$;

revoke all on function private.catalog_search_text(text),
  private.catalog_search_number(text),
  private.catalog_search_plan(text,jsonb),
  private.catalog_search_specs(jsonb,jsonb,text),
  private.catalog_search_rank(jsonb,text,text,text,text,text,text,jsonb)
from public, anon, authenticated, service_role;

-- Use the same validated source edit mechanism as the merchandising migrations.
-- Retain the existing signatures, ACLs, authorization, selection and enrichment
-- logic. Fail the transaction if a required clause is absent or ambiguous.
create function pg_temp.catalog_search_patch(src text, needle text, patch text)
returns text language plpgsql set search_path = '' as $$
begin
  if needle is null or needle = '' or strpos(src, needle) = 0
     or strpos(substr(src, strpos(src, needle) + length(needle)), needle) > 0 then
    raise exception 'Catalog source mismatch in %: %', left(src,90), left(needle,96);
  end if;
  return replace(src, needle, patch);
end;
$$;

do $partner$
declare
  target text;
  src text;
  is_facet boolean;
  price_read text;
  price_check text := $sql$
    where not use_price_range or (
      can_view_partner_price
      and partner_price.price_amount > 0
      and partner_price.currency_status = 'resolved'
      and upper(partner_price.currency) in ('USD','840','999')
      and partner_price.price_amount between coalesce((search_plan->>'price_min')::numeric,0)
                                        and coalesce((search_plan->>'price_max')::numeric,'Infinity'::numeric)
    )$sql$;
  vars text := $sql$
  search_plan jsonb;
  use_price_range boolean;
$sql$;
  setup text := $sql$
  search_plan := private.catalog_search_plan(p_search, p_filters);
  use_price_range := coalesce(search_plan ?| array['price_min','price_max'],false);
  if use_price_range and can_view_partner_price is not true then
    raise exception 'Price filter access denied.' using errcode = '42501';
  end if;
  p_filters := p_filters - 'price_min' - 'price_max'
    - array(select jsonb_object_keys(search_plan->'bounds'));
$sql$;
  -- Resolve the active category hierarchy and relevant attributes in sets.
  -- The one-time predicates avoid reading either when no search needs them.
  search_ctes text := $sql$with recursive
  search_categories as (
    select c.id, c.name::text as names
    from public.catalog_categories c
    where search_plan ? 'raw' and not (search_plan ? 'identifier') and c.parent_id is null and c.is_active
    union all
    select c.id, parent.names || ' ' || c.name
    from search_categories parent
    join public.catalog_categories c on c.parent_id = parent.id and c.is_active
  ),
  search_attributes as (
    select a.product_id, jsonb_agg(jsonb_build_object(
      'key',a.attribute_key, 'labelRu',a.label,
      'value',public.catalog_public_attribute_value(
        a.resolution_status,a.display_value,a.resolved_display_value))) as specs
    from public.catalog_product_attributes a
    where search_plan ?| array['specs','bounds'] and a.is_visible and a.is_filterable
      and a.resolution_status in ('not_required','resolved')
    group by a.product_id
  ),
  category_scope as ($sql$;
  -- Cheap identifier candidates before any joins or function calls. Keep
  -- separator-insensitive infix matching even for non-prefix searches.
  search_predicate text := $sql$and (not coalesce(search_plan ? 'identifier',false)
        or strpos(translate(lower(product.sku),' -_.:/\()+,[]',''),search_plan->>'flat') > 0
        or strpos(translate(lower(product.name),' -_.:/\()+,[]',''),search_plan->>'flat') > 0)
      and matched.relevance is not null$sql$;
  search_join text := $sql$
    left join search_categories ancestry on ancestry.id = product.category_id
    left join search_attributes detail on detail.product_id = product.id
    cross join lateral (
      select case when search_plan is null then 0 else private.catalog_search_rank(
        search_plan, product.sku, product.name, null, brand.name, ancestry.names,
        product.short_description, detail.specs) end as relevance offset 0
    ) matched
$sql$;
begin
  foreach target in array array[
    'catalog_partner_page_category_set_base',
    'catalog_partner_page_period_base',
    'catalog_partner_page_new_period_base',
    'catalog_partner_page_unified_period_base',
    'catalog_partner_page_automated_hot_base',
    'catalog_partner_facets_v7'
  ] loop
    select pg_get_functiondef(p.oid) into strict src
    from pg_proc p where p.pronamespace = 'public'::regnamespace
      and p.proname = target and p.prosecdef;
    is_facet := target = 'catalog_partner_facets_v7';

    if is_facet then
      src := pg_temp.catalog_search_patch(src, E'\nbegin\n',
        E'\ndeclare\n  can_view_partner_price boolean;\n  partner_price_type_ref text;' || vars || E'begin\n');
      src := pg_temp.catalog_search_patch(src, '  return query', $sql$
  if p_filters ?| array['price_min','price_max'] then
    can_view_partner_price := public.has_permission(p_company_id, 'pricing.partner_price.view');
    select external_1c_price_type_id into partner_price_type_ref
    from public.partner_companies where id = p_company_id and status = 'active';
  end if;
$sql$ || setup || '  return query');
      src := pg_temp.catalog_search_patch(src, '    where p.is_active and p.is_visible',
        replace(replace(search_join,'product.','p.'),'brand.','b.') ||
        price_read ||
        replace(price_check, 'where not use_price_range or (','where p.is_active and p.is_visible and (not use_price_range or (') || ')');
    else
      src := pg_temp.catalog_search_patch(src, E'\ndeclare\n', E'\ndeclare\n' || vars);
      src := pg_temp.catalog_search_patch(src, '  with recursive category_scope as (',
        setup || '  with recursive category_scope as (');
      src := pg_temp.catalog_search_patch(src, substring(src from
        $re$case\s+when nullif\(btrim\(p_search\), ''\) is null then 0.*?end as search_rank$re$),
        'matched.relevance as search_rank');
      src := pg_temp.catalog_search_patch(src, '    where product.is_active',
        search_join || '    where product.is_active');
      src := pg_temp.catalog_search_patch(src, $sql$'name', page.name,$sql$,
        $sql$'name', page.name,
        'short_description', left(page.short_description, 160),$sql$);
      src := pg_temp.catalog_search_patch(src, '    ) labels on true', '    ) labels on true' || price_check);
      if price_read is null then
        -- Share the existing priority and validity rules with the facet query.
        price_read := substring(src from $re$left join lateral \(\s+select price\.price_amount.*?\) partner_price on true$re$);
        -- No extra per-product price lookup for facet counts. Convert the
        -- original lateral top price into one scoped, conditional price set.
        price_read := pg_temp.catalog_search_patch(price_read, 'left join lateral (', 'left join (');
        price_read := pg_temp.catalog_search_patch(price_read, 'select price.price_amount,',
          'select distinct on (price.product_id) price.product_id, price.price_amount,');
        price_read := pg_temp.catalog_search_patch(price_read, 'where can_view_partner_price',
          'where use_price_range and can_view_partner_price');
        price_read := pg_temp.catalog_search_patch(price_read, 'and price.product_id = filtered.id', '');
        price_read := pg_temp.catalog_search_patch(price_read, 'order by (price.company_id',
          'order by price.product_id, (price.company_id');
        price_read := pg_temp.catalog_search_patch(price_read, 'limit 1', '');
        price_read := pg_temp.catalog_search_patch(price_read, 'partner_price on true',
          'partner_price on partner_price.product_id = p.id');
      end if;
    end if;
    src := pg_temp.catalog_search_patch(src, 'with recursive category_scope as (', search_ctes);
    src := pg_temp.catalog_search_patch(src, substring(src from
      $re$and \(\s+nullif\(btrim\(p_search\), ''\) is null\s+or lower\(.*?short_description ilike '%' \|\| btrim\(p_search\) \|\| '%'\s*\)\s*\)$re$),
      case when is_facet then replace(search_predicate,'product.','p.') else search_predicate end);
    execute src;
  end loop;
end;
$partner$;

-- Retail uses exclusively the published snapshot. Never join the B2B price,
-- inventory or attribute tables on this path, including for facet counts.
do $retail$
declare
  target text;
  src text;
  head text;
  setup text := $sql$
  search_plan := private.catalog_search_plan(p_search, p_facets);
  p_facets := p_facets - 'price_min' - 'price_max'
    - array(select jsonb_object_keys(search_plan->'bounds'));
$sql$;
  join_clause text := $sql$
    cross join lateral (
      select case when search_plan is null then 0 else private.catalog_search_rank(
        search_plan, product.sku, product.name_ru, product.name_ro,
        concat_ws(' ',product.brand->>'nameRu',product.brand->>'nameRo'),
        case when search_plan ? 'raw' then
          jsonb_path_query_array(product.category_path,'$[*].nameRu')::text || ' ' ||
          jsonb_path_query_array(product.category_path,'$[*].nameRo')::text end,
        concat_ws(' ',product.short_description_ru,product.short_description_ro),
        product.specifications) end as relevance offset 0
    ) matched
$sql$;
  predicate text := $sql$and matched.relevance is not null
      and (not coalesce(search_plan ?| array['price_min','price_max'],false)
        or (product.retail_price_currency = 'MDL' and product.retail_price_amount
              between coalesce((search_plan->>'price_min')::numeric,0)
                  and coalesce((search_plan->>'price_max')::numeric,'Infinity'::numeric)))$sql$;
begin
  foreach target in array array[
    'list_public_retail_products_snapshot_v2',
    'list_public_retail_facets_v2',
    'list_public_retail_products_v5',
    'list_public_retail_hot_products_v3',
    'list_public_retail_products_v6'
  ] loop
    select pg_get_functiondef(p.oid) into strict src
    from pg_proc p where p.pronamespace = 'public'::regnamespace
      and p.proname = target and p.prosecdef;
    src := pg_temp.catalog_search_patch(src, 'declare result jsonb;', 'declare result jsonb; search_plan jsonb;');
    head := case when target = 'list_public_retail_facets_v2' then '  with scoped_products as ('
                 else '  with current_products as (' end;
    src := pg_temp.catalog_search_patch(src, head, setup || head);
    src := pg_temp.catalog_search_patch(src, 'from public.public_retail_products product',
      'from public.public_retail_products product' || join_clause);
    if target in ('list_public_retail_products_snapshot_v2','list_public_retail_facets_v2') then
      src := pg_temp.catalog_search_patch(src,
        $sql$and (p_search is null or lower(product.search_document) like '%' || lower(btrim(p_search)) || '%')$sql$,
        predicate);
    end if;
    if target = 'list_public_retail_facets_v2' then
      src := pg_temp.catalog_search_patch(src, $sql$selected.key !~ '^property_[0-9a-f-]{36}$'$sql$,
        $sql$selected.key !~ '^(price_(min|max)|((min|max)_)?property_[0-9a-f-]{36})$'$sql$);
    elsif target = 'list_public_retail_products_snapshot_v2' then
      src := pg_temp.catalog_search_patch(src, 'select product.* from',
        'select product as product_row, matched.relevance, product.public_id,
          product.popular_priority, product.new_started_at, product.new_priority,
          product.special_offer_priority, product.retail_price_amount,
          product.sort_order, product.name_ru from');
      src := pg_temp.catalog_search_patch(src, 'select * from current_products order by',
        'select * from current_products order by relevance,');
      src := pg_temp.catalog_search_patch(src, 'page::public.public_retail_products, p_locale) order by',
        'page.product_row, p_locale) order by page.relevance,');
    elsif target in ('list_public_retail_products_v5','list_public_retail_hot_products_v3') then
      src := pg_temp.catalog_search_patch(src, 'select product as product_row,',
        'select product as product_row, matched.relevance,');
      if target = 'list_public_retail_products_v5' then
        src := pg_temp.catalog_search_patch(src, substring(src from
          $re$and \(nullif\(btrim\(p_search\), ''\) is null.*?or product.name_ro ilike .*?'\%'\)$re$), predicate);
        src := pg_temp.catalog_search_patch(src,'order by market_entry_at','order by relevance, market_entry_at');
        src := pg_temp.catalog_search_patch(src,'order by page.market_entry_at','order by page.relevance, page.market_entry_at');
      else
        src := pg_temp.catalog_search_patch(src, substring(src from
          $re$and \(nullif\(btrim\(p_search\),''\) is null.*?or product.brand->>'nameRo' ilike .*?'\%'\)$re$), predicate);
        src := pg_temp.catalog_search_patch(src,'order by hot_rank','order by relevance, hot_rank');
        src := pg_temp.catalog_search_patch(src,'order by page.hot_rank','order by page.relevance, page.hot_rank');
      end if;
    else
      -- Active popular slice has no free text but still honors range filters.
      src := pg_temp.catalog_search_patch(src,'and not exists (select 1 from jsonb_each(p_facets)',
        predicate || ' and not exists (select 1 from jsonb_each(p_facets)');
    end if;
    execute src;
  end loop;
end;
$retail$;

drop function pg_temp.catalog_search_patch(text,text,text);
commit;
