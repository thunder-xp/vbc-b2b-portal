-- Local only, after isolated readiness fixture.
begin;
do $$ begin
if (select count(*) from public.catalog_products)<>3 or not exists(select from auth.users where email='b2b-qa-partner@example.test') then raise exception 'QA fixture required';end if;
end $$;
create temporary table sample(sku text, model text, description text, brand text, category text, mp text, lens text, data text, channels text, ports text, poe text);
insert into sample values
('QA001','IPC-HDW2441T-S','IP камера Dahua 4 MP','Dahua','IP-камеры','4','2.8','PoE+TCP',null,null,null),
('QA002','DH-IPC-HFW2441T-ZS','IP camera','Dahua','IP-камеры','4','3.6','PoE+TCP',null,null,null),
('QA003','IPC-WIFI-2','IP камера','Dahua','IP-камеры','2','2.8','12V+TCP+WI-FI',null,null,null),
('QA004','IPC-8-S','IP камера с PoE','Hikvision','IP-камеры','8','2.8','PoE+TCP',null,null,null),
('QA005','DH-HAC-2441','HDCVI 4MP','Dahua','Аналоговые камеры','4','2.8','HDCVI',null,null,null),
('QA006','NVR-4216','NVR Dahua с поддержкой HDD','Dahua','Сетевые видеорегистраторы',null,null,null,'16',null,null),
('QA007','NVR-4208','NVR','Dahua','Сетевые видеорегистраторы',null,null,null,'8',null,null),
('QA008','ST4000VX015','HDD 4TB Жесткий диск Seagate','Seagate','Хранение данных',null,null,null,null,null,null),
('QA009','WD20PURX/PURZ','HDD 2 ТБ Western Digital','Western Digital','Хранение данных',null,null,null,null,null,null),
('QA010','SSD-4TB','SSD 4TB','Dahua','Хранение данных',null,null,null,null,null,null),
('QA011','DH-PFS3009-8ET','PoE switch','Dahua','Коммутаторы',null,null,null,null,'8','Да'),
('QA012','SW-16P','PoE коммутатор','Dahua','Коммутаторы',null,null,null,null,'16','Да'),
('QA013','SW-8','Switch','MikroTik','Коммутаторы',null,null,null,null,'8','Нет'),
('QA014','DHI-KTA02','Видеодомофон','Dahua','Видеодомофоны',null,null,null,null,null,null),
('QA015','PS-12-5','Блок питания','Dahua','Блоки питания',null,null,null,null,null,null),
('QA016','SOL-50','Солнечная панель 50W','Dahua','Солнечные панели',null,null,null,null,null,null),
('QA017','HDD-TRAY','Лоток для диска','Dahua','Аксессуары',null,null,null,null,null,null),
('QA018','IPC-QA-400','IP camera 4MP PoE 2.8mm','Dahua','IP-камеры',null,null,null,null,null,null),
('QA019','IPC-SOLAR-W','IP камера с солнечной панелью','Dahua','IP-камеры','4','2.8','12V+TCP+WI-FI',null,null,null);
insert into sample select 'SIM'||n,'QA-Accessory-'||n,'Accessory cable','Generic','Аксессуары',null,null,null,null,null,null from generate_series(1,880)n;
insert into catalog_brands(id,name,slug) select distinct md5(brand)::uuid,brand,'qa-'||lower(replace(brand,' ','-')) from sample;
insert into catalog_categories(id,name,slug) select distinct md5(category)::uuid,category,'qa-'||left(md5(category),8) from sample;
insert into catalog_products(id,sku,external_1c_id,name,short_description,brand_id,category_id,slug,is_active,is_visible)
select md5(sku)::uuid,sku,md5(sku)::uuid::text,model,description,md5(brand)::uuid,md5(category)::uuid,'v2-'||lower(sku),true,true from sample;
insert into catalog_product_attributes(product_id,property_ref,attribute_key,label,display_value,resolved_display_value,is_filterable,is_visible,resolution_status)
select md5(s.sku)::uuid,ref,'property_'||ref,label,v,v,true,true,'not_required' from sample s cross join lateral (values
('42aecb86-8fc1-11ec-ba8b-7239d3b7bd5c','Разрешение-MPx',s.mp),
('4da82782-90a0-11ec-ba8b-7239d3b7bd5c','Фокусное-расстояние',s.lens),
('c2344c2e-8fed-11ec-ba8b-7239d3b7bd5c','Передача-данных',s.data),
('3dfa658a-93ab-11ec-ba8b-7239d3b7bd5c','Цифровые-каналы',s.channels),
('dc4c1766-948d-11ec-ba8b-7239d3b7bd5c','Порты',s.ports),
('f3996324-948b-11ec-ba8b-7239d3b7bd5c','PoE-Питание',s.poe),
('8b99e620-93ac-11ec-ba8b-7239d3b7bd5c','Передача-питания',s.poe)) r(ref,label,v) where v is not null;
insert into product_stock_totals(product_id,physical_quantity,available_quantity,synced_at,last_seen_sync_id,freshness_state)
select md5(sku)::uuid,10,10,now(),gen_random_uuid(),'authoritative' from sample;
insert into product_prices(product_id,external_1c_price_type_id,currency,price_amount,valid_from,is_active,currency_status,is_published)
select md5(sku)::uuid,external_1c_price_type_id,'USD', (case when display_name='Company Alpha QA' then 50 else 80 end)+right(sku,1)::int,now()-interval '1 day',true,'resolved',true from sample cross join partner_companies where display_name like 'Company % QA';
analyze catalog_products,catalog_product_attributes,product_prices,product_stock_totals;
commit;
