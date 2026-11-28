-- ─────────────────────────────────────────────────────────────
--  집 관리 (Home Care) · Supabase 스키마
--  Supabase 대시보드 → SQL Editor 에 붙여넣고 한 번 실행하세요.
-- ─────────────────────────────────────────────────────────────

create table if not exists public.care_items (
  id           uuid primary key,
  name         text        not null,
  icon         text        default '🧽',
  category     text        default '',
  cycle_days   integer     not null default 7 check (cycle_days > 0),
  last_done_at timestamptz,
  note         text        default '',
  sort_order   integer     default 0,
  created_at   timestamptz default now()
);

create table if not exists public.care_logs (
  id        uuid primary key,
  item_id   uuid references public.care_items(id) on delete cascade,
  item_name text,
  icon      text,
  done_at   timestamptz default now(),
  note      text default ''
);

create index if not exists care_logs_item_idx on public.care_logs (item_id);
create index if not exists care_logs_done_idx on public.care_logs (done_at desc);

-- RLS 활성화 + 개인용 전체 허용 정책
alter table public.care_items enable row level security;
alter table public.care_logs  enable row level security;

drop policy if exists "homecare all items" on public.care_items;
create policy "homecare all items"
  on public.care_items for all
  using (true) with check (true);

drop policy if exists "homecare all logs" on public.care_logs;
create policy "homecare all logs"
  on public.care_logs for all
  using (true) with check (true);

-- 끝. 이제 사이트의 [설정]에서 Project URL 과 anon public key 를 입력하세요.


-- ─────────────────────────────────────────────────────────────
--  푸시 알림 (사이트를 닫아도 알림 받기)
--  이미 위 테이블을 만든 뒤라면 이 아래만 다시 실행해도 됩니다.
-- ─────────────────────────────────────────────────────────────

-- VAPID 공개키 보관 (사이트가 읽어서 구독에 사용)
create table if not exists public.push_config (
  id              integer primary key default 1,
  vapid_public_key text,
  updated_at      timestamptz default now(),
  constraint push_config_single_row check (id = 1)
);

insert into public.push_config (id) values (1) on conflict (id) do nothing;

-- 이 기기들의 푸시 구독 정보
create table if not exists public.push_subscriptions (
  endpoint   text primary key,
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz default now()
);

-- 같은 항목을 하루에 두 번 보내지 않기 위한 발송 기록
create table if not exists public.reminder_log (
  item_id    uuid not null references public.care_items(id) on delete cascade,
  sent_on    date not null,
  created_at timestamptz default now(),
  primary key (item_id, sent_on)
);

alter table public.push_config         enable row level security;
alter table public.push_subscriptions  enable row level security;
alter table public.reminder_log        enable row level security;

drop policy if exists "homecare all push_config" on public.push_config;
create policy "homecare all push_config"
  on public.push_config for all
  using (true) with check (true);

drop policy if exists "homecare all push_subs" on public.push_subscriptions;
create policy "homecare all push_subs"
  on public.push_subscriptions for all
  using (true) with check (true);

-- reminder_log 는 Edge Function(service role)만 접근합니다. (정책 없음)

