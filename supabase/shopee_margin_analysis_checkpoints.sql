create table if not exists public.shopee_margin_analysis_checkpoints (
 shop_id bigint not null, discount_id bigint not null, item_id bigint not null,
 report jsonb not null, analyzed_at timestamptz not null default now(),
 invalidated boolean not null default false,
 primary key(shop_id,discount_id,item_id)
);
alter table public.shopee_margin_analysis_checkpoints enable row level security;
revoke all on table public.shopee_margin_analysis_checkpoints from public, anon, authenticated;
grant select,insert,update on table public.shopee_margin_analysis_checkpoints to service_role;
