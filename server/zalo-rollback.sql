-- ============================================================
-- AG^House.vn — GỠ module CSKH (Zalo + Telegram) khỏi PostgreSQL (chạy tay, KHÔNG tự chạy)
--
-- Xoá toàn bộ dữ liệu Zalo và Telegram: hội thoại, tin nhắn, liên kết khách, hàng đợi, token đã mã hoá, nhật ký.
-- Không đụng tới dữ liệu nghiệp vụ (khách thuê, hợp đồng, hoá đơn…).
--
-- Trước khi chạy:
--   1. Sao lưu: pg_dump -Fc -n web -f ..\aghouse_backup\zalo-truoc-khi-go.dump aghouse
--   2. Tắt start-zalo.cmd.
--   3. Đặt "enabled": false trong mục "zalo" của server\config.local.json,
--      nếu không thì server.ps1 sẽ tạo lại các bảng ở lần khởi động sau.
-- Chạy:  psql -U aghouse -d aghouse -f server\zalo-rollback.sql
-- ============================================================
BEGIN;

-- Quyền zalo:* (bảng public chỉ bị xoá đúng các dòng của module này)
DELETE FROM public.role_permissions WHERE permission_id IN (SELECT id FROM public.permissions WHERE module = 'zalo');
UPDATE web.user_permissions SET perms = ARRAY(SELECT p FROM unnest(perms) p WHERE p NOT LIKE 'zalo:%') WHERE EXISTS (SELECT 1 FROM unnest(perms) p WHERE p LIKE 'zalo:%');
DELETE FROM public.permissions WHERE module = 'zalo';

-- Bảng (CASCADE gỡ luôn các hàm nhận kiểu dòng của bảng)
DROP TABLE IF EXISTS web.zalo_api_log, web.zalo_jobs, web.zalo_events, web.zalo_messages, web.zalo_conversations,
                     web.zalo_link_codes, web.zalo_links, web.zalo_rules, web.zalo_templates,
                     web.zalo_oauth_state, web.zalo_account, web.zalo_kv CASCADE;

-- Các hàm còn lại của module
DO $$
DECLARE f RECORD;
BEGIN
    FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
              WHERE n.nspname = 'web' AND (p.proname LIKE 'zalo%' OR p.proname LIKE '\_zalo%' OR p.proname LIKE 'tg\_%'
                   OR p.proname LIKE '\_tg\_%' OR p.proname LIKE '\_cs\_%' OR p.proname = '_urlenc') LOOP
        EXECUTE 'DROP FUNCTION IF EXISTS ' || f.sig;
    END LOOP;
END $$;

COMMIT;
