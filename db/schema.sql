-- 订单数据库。放在单独的 shop 里，Supabase 的公开接口读不到。可以重复运行。
-- 金额都用最小单位（分）存整数。没定的就是 NULL，程序不会替你猜。
create schema if not exists shop;
revoke all on schema shop from public;

create table if not exists shop.product (
  id int primary key check (id = 1),
  price int, currency text, shipping int,
  countries text,                          -- 送哪些国家，两位代码，逗号隔开：AU,HK
  stock int not null default 0 check (stock >= 0),
  per_order int not null default 5,
  open boolean not null default false
);
insert into shop.product (id) values (1) on conflict do nothing;

create table if not exists shop.orders (
  no int generated always as identity primary key,
  status text not null default 'unpaid' check (status in ('unpaid','topack','sent','done','refund','cancel')),
  qty int not null, unit_price int not null, shipping int not null, currency text not null,
  total int, lang text not null default 'zh',
  session_id text unique, payment_intent text, live boolean,
  name text, email text, phone text, address jsonb,
  carrier text, tracking text, note text not null default '',
  ip_hash text, created_at timestamptz not null default now(), paid_at timestamptz
);
create index if not exists orders_status on shop.orders (status, created_at);
create index if not exists orders_pi on shop.orders (payment_intent);

create table if not exists shop.serials (serial text primary key, order_no int not null references shop.orders (no));
create index if not exists serials_order on shop.serials (order_no);
create table if not exists shop.log (id bigint generated always as identity primary key, order_no int not null references shop.orders (no), at timestamptz not null default now(), what text not null, who text);
create index if not exists log_order on shop.log (order_no);
create table if not exists shop.subscribers (email text primary key, lang text, at timestamptz not null default now());

-- 后台登录用的一次性验证码（只存加密后的）和签名用的随机数（自动生成，不用管）
create table if not exists shop.codes (id uuid primary key default gen_random_uuid(), email text not null, hash text, ip_hash text, tries int not null default 0, used boolean not null default false, at timestamptz not null default now());
create index if not exists codes_at on shop.codes (at);
create table if not exists shop.secret (id int primary key check (id = 1), value text not null);
insert into shop.secret values (1, gen_random_uuid()::text || gen_random_uuid()::text) on conflict do nothing;

-- 双保险：就算 shop 被误开到公开接口，没有放行规则也读不到
alter table shop.product enable row level security;
alter table shop.orders enable row level security;
alter table shop.serials enable row level security;
alter table shop.log enable row level security;
alter table shop.subscribers enable row level security;
alter table shop.codes enable row level security;
alter table shop.secret enable row level security;
