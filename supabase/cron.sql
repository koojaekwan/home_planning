-- ─────────────────────────────────────────────────────────────
--  매시간 푸시 알림 발송 예약 (pg_cron + pg_net)
--
--  실행 전에 아래 두 값을 바꾸세요:
--    YOUR-PROJECT  → Supabase 프로젝트 주소 (예: abcd1234)
--    YOUR-ANON-KEY → Supabase anon public key
--
--  Supabase 대시보드 → SQL Editor 에 붙여넣고 Run.
-- ─────────────────────────────────────────────────────────────

-- 1) 필요한 확장 기능 (이미 켜져 있으면 건너뜁니다)
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- 2) 같은 이름의 예약이 있으면 정리
do $$
begin
  perform cron.unschedule('homecare-reminders');
exception
  when others then null;
end $$;

-- 3) 매시 정각에 Edge Function 호출
--    (함수 안에서 08:00~22:00 사이에만 실제 발송합니다)
select cron.schedule(
  'homecare-reminders',
  '0 * * * *',
  $$
  select net.http_post(
    url := 'https://YOUR-PROJECT.supabase.co/functions/v1/send-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer YOUR-ANON-KEY'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  );
  $$
);

-- 확인: select * from cron.job;
-- 해제: select cron.unschedule('homecare-reminders');
