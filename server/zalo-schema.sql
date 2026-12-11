-- ============================================================
-- AG^House.vn — module CSKH: Zalo Official Account + Telegram Bot (schema "web", bảng web.zalo_*)
-- Chạy bởi server/server.ps1 sau schema.sql, mỗi lần khởi động (chạy lại nhiều lần OK).
-- Không sửa bảng public nào ngoài việc thêm 4 quyền zalo:* vào public.permissions.
-- Gỡ bỏ: server/zalo-rollback.sql
--
--   web.zalo(uid, req, key, cfg)  mọi lệnh của website (kiểm tra quyền ở đây). Không bao giờ trả token.
--   web.zalo_w_* / web.tg_w_*     chỉ zalo-worker.ps1 gọi (qua psql trực tiếp, website không gọi được)
-- Hai kênh dùng chung bảng, phân biệt bằng cột channel ('zalo' | 'telegram'; lệnh gửi Telegram có channel = 'tg').
-- Quản trị chọn MỘT kênh hoạt động (settings.active_channel): thông báo tự động và tin nhân viên trả lời chỉ đi qua kênh đó;
-- hội thoại kênh còn lại vẫn xem được (chỉ đọc), liên kết khách được giữ để đổi lại sau.
-- Tài liệu: docs/zalo-integration.md, docs/telegram-integration.md
-- ============================================================
\set ON_ERROR_STOP on
SET client_min_messages = warning;
BEGIN;
SELECT pg_advisory_xact_lock(7234001);

INSERT INTO public.permissions (module, action, name, description)
SELECT 'zalo', a, initcap(a) || ' zalo', 'Quyền ' || a || ' trên Zalo & CSKH' FROM unnest(ARRAY['view','create','edit','delete']) a ON CONFLICT (module, action) DO NOTHING;

-- Cấu hình (k='settings'), nhịp worker (k='worker'), cảnh báo (k='alert'), lần nhận webhook cuối (k='webhook')
CREATE TABLE IF NOT EXISTS web.zalo_kv (
    k  TEXT PRIMARY KEY,
    v  JSONB NOT NULL DEFAULT '{}',
    at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Một OA. Token chỉ lưu dạng mã hoá (pgp_sym_encrypt với zalo.token_key trong config.local.json)
CREATE TABLE IF NOT EXISTS web.zalo_account (
    oa_id              TEXT PRIMARY KEY,
    name               TEXT NOT NULL DEFAULT '',
    access_enc         BYTEA,
    refresh_enc        BYTEA,
    access_expires     TIMESTAMPTZ,
    refresh_expires    TIMESTAMPTZ,
    status             TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected','expired','revoked','disconnected')),
    last_error         TEXT,
    refresh_lock_until TIMESTAMPTZ,
    connected_by       BIGINT,
    connected_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Yêu cầu cấp quyền đang chờ (PKCE): code_verifier mã hoá, hết hạn sau 10 phút
CREATE TABLE IF NOT EXISTS web.zalo_oauth_state (
    state        TEXT PRIMARY KEY,
    verifier_enc BYTEA NOT NULL,
    created_by   BIGINT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Liên kết khách thuê ↔ Zalo UID (theo OA). Một khách chỉ có một liên kết hiệu lực; một UID có thể gắn nhiều hồ sơ (khách trùng hồ sơ).
CREATE TABLE IF NOT EXISTS web.zalo_links (
    id          BIGSERIAL PRIMARY KEY,
    tenant_id   BIGINT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    zalo_uid    TEXT NOT NULL,
    method      TEXT NOT NULL CHECK (method IN ('code','staff','submit_info','widget')),
    status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','pending','revoked')),
    notify      BOOLEAN NOT NULL DEFAULT TRUE,
    opt_out_at  TIMESTAMPTZ,
    note        TEXT NOT NULL DEFAULT '',
    created_by  BIGINT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    approved_by BIGINT,
    revoked_at  TIMESTAMPTZ,
    revoked_by  BIGINT
);
ALTER TABLE web.zalo_links ADD COLUMN IF NOT EXISTS opt_out_by TEXT;   -- tenant: khách tự tắt (#AG TAT), nhân viên không được bật lại thay khách
CREATE INDEX IF NOT EXISTS zalo_links_uid ON web.zalo_links (zalo_uid);

-- Mã liên kết 6 số: khách nhắn "#AG 123456" tới OA. Dùng 1 lần, hết hạn sau 7 ngày.
CREATE TABLE IF NOT EXISTS web.zalo_link_codes (
    code       TEXT PRIMARY KEY CHECK (code ~ '^\d{6}$'),
    tenant_id  BIGINT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at    TIMESTAMPTZ,
    used_by    TEXT,
    created_by BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS web.zalo_conversations (
    id           BIGSERIAL PRIMARY KEY,
    zalo_uid     TEXT NOT NULL,          -- Zalo: user id; Telegram: chat id
    display_name TEXT NOT NULL DEFAULT '',
    tenant_id    BIGINT REFERENCES public.tenants(id) ON DELETE SET NULL,
    assignee_id  BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
    labels       TEXT[] NOT NULL DEFAULT '{}',
    status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
    unread       INT NOT NULL DEFAULT 0,
    is_follower  BOOLEAN,
    shared_info  JSONB,
    bad_codes    INT NOT NULL DEFAULT 0,
    bad_codes_at DATE,
    last_user_at TIMESTAMPTZ,
    last_msg_at  TIMESTAMPTZ,
    last_text    TEXT NOT NULL DEFAULT '',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS web.zalo_messages (
    id              BIGSERIAL PRIMARY KEY,
    conversation_id BIGINT NOT NULL REFERENCES web.zalo_conversations(id) ON DELETE CASCADE,
    direction       TEXT NOT NULL CHECK (direction IN ('in','out')),
    kind            TEXT NOT NULL DEFAULT 'text',
    body            TEXT NOT NULL DEFAULT '',
    attachment      JSONB,
    zalo_msg_id     TEXT UNIQUE,
    sent_by         BIGINT,               -- nhân viên gửi từ website
    via             TEXT NOT NULL DEFAULT 'web' CHECK (via IN ('web','oa_app','auto','zalo')),
    status          TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','queued','sent','failed')),
    error           TEXT,
    seen_at         TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS zalo_messages_conv ON web.zalo_messages (conversation_id, id);

-- Mẫu ZBS theo mục đích nghiệp vụ. params: {"tham_so_zalo": "bien_nghiep_vu"}
CREATE TABLE IF NOT EXISTS web.zalo_templates (
    purpose     TEXT PRIMARY KEY,
    label       TEXT NOT NULL,
    template_id TEXT,
    params      JSONB NOT NULL DEFAULT '{}',
    uid_ok      BOOLEAN NOT NULL DEFAULT FALSE,
    status      TEXT NOT NULL DEFAULT 'NONE',
    reason      TEXT,
    price_sdt   NUMERIC,
    price_uid   NUMERIC,
    checked_at  TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS web.zalo_rules (
    purpose      TEXT PRIMARY KEY REFERENCES web.zalo_templates(purpose),
    enabled      BOOLEAN NOT NULL DEFAULT TRUE,
    offset_days  INT NOT NULL DEFAULT 0,
    approval     BOOLEAN NOT NULL DEFAULT TRUE,     -- TRUE: lập danh sách chờ duyệt, không tự gửi
    min_gap_days INT NOT NULL DEFAULT 3,
    max_times    INT NOT NULL DEFAULT 1
);

-- Sự kiện webhook thô. hash = sha256(thân request) → gửi lại (num_retry) không xử lý hai lần.
CREATE TABLE IF NOT EXISTS web.zalo_events (
    id           BIGSERIAL PRIMARY KEY,
    hash         TEXT NOT NULL UNIQUE,
    event_name   TEXT NOT NULL DEFAULT '',
    payload      JSONB NOT NULL,
    received_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    processed_at TIMESTAMPTZ,
    error        TEXT
);
CREATE INDEX IF NOT EXISTS zalo_events_todo ON web.zalo_events (id) WHERE processed_at IS NULL;

-- Hàng đợi gửi + kết quả gửi. dedup_key chặn gửi trùng cùng một thông báo cho cùng một hoá đơn/hợp đồng.
CREATE TABLE IF NOT EXISTS web.zalo_jobs (
    id           BIGSERIAL PRIMARY KEY,
    kind         TEXT NOT NULL,          -- purpose của mẫu, 'reply' hoặc 'test'
    dedup_key    TEXT NOT NULL UNIQUE,
    tenant_id    BIGINT,
    invoice_id   BIGINT,
    contract_id  BIGINT,
    issue_id     BIGINT,
    message_id   BIGINT,
    channel      TEXT NOT NULL CHECK (channel IN ('zbs_phone','zbs_uid','cs')),
    recipient    TEXT NOT NULL DEFAULT '',
    data         JSONB NOT NULL DEFAULT '{}',
    dev          BOOLEAN NOT NULL DEFAULT FALSE,
    status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','sending','sent','failed','cancelled')),
    scheduled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    next_try_at  TIMESTAMPTZ,
    attempts     INT NOT NULL DEFAULT 0,
    approved_by  BIGINT,
    approved_at  TIMESTAMPTZ,
    error_code   TEXT,
    error        TEXT,
    tracking_id  TEXT UNIQUE,
    zalo_msg_id  TEXT,
    cost         NUMERIC NOT NULL DEFAULT 0,
    sent_at      TIMESTAMPTZ,
    delivered_at TIMESTAMPTZ,
    created_by   BIGINT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS zalo_jobs_ready ON web.zalo_jobs (scheduled_at) WHERE status = 'approved';
CREATE INDEX IF NOT EXISTS zalo_jobs_msg ON web.zalo_jobs (zalo_msg_id);

-- Nhật ký gọi API: không ghi token, không ghi nội dung tin, không ghi số điện thoại
CREATE TABLE IF NOT EXISTS web.zalo_api_log (
    id       BIGSERIAL PRIMARY KEY,
    at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    endpoint TEXT NOT NULL,
    http     INT,
    error    TEXT,
    message  TEXT,
    ms       INT,
    job_id   BIGINT
);

-- ---------- Kênh thứ hai: Telegram Bot (cùng bảng, thêm cột channel) ----------
ALTER TABLE web.zalo_conversations ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'zalo';
ALTER TABLE web.zalo_conversations DROP CONSTRAINT IF EXISTS zalo_conversations_zalo_uid_key;
CREATE UNIQUE INDEX IF NOT EXISTS zalo_conv_channel_uid ON web.zalo_conversations (channel, zalo_uid);
ALTER TABLE web.zalo_links ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'zalo';
DROP INDEX IF EXISTS web.zalo_links_one_active;   -- bản cũ: 1 liên kết/khách; nay 1 liên kết/khách/kênh
CREATE UNIQUE INDEX IF NOT EXISTS zalo_links_one_active_ch ON web.zalo_links (tenant_id, channel) WHERE status = 'active';
ALTER TABLE web.zalo_links DROP CONSTRAINT IF EXISTS zalo_links_method_check;
ALTER TABLE web.zalo_links ADD CONSTRAINT zalo_links_method_check CHECK (method IN ('code','staff','submit_info','widget','deeplink','contact'));
ALTER TABLE web.zalo_messages DROP CONSTRAINT IF EXISTS zalo_messages_via_check;
ALTER TABLE web.zalo_messages ADD CONSTRAINT zalo_messages_via_check CHECK (via IN ('web','oa_app','auto','zalo','telegram'));
ALTER TABLE web.zalo_jobs DROP CONSTRAINT IF EXISTS zalo_jobs_channel_check;
ALTER TABLE web.zalo_jobs ADD CONSTRAINT zalo_jobs_channel_check CHECK (channel IN ('zbs_phone','zbs_uid','cs','tg'));
-- skipped: khách chưa liên kết Telegram / đã chặn bot → không gửi, liệt kê để nhân viên báo trực tiếp
ALTER TABLE web.zalo_jobs DROP CONSTRAINT IF EXISTS zalo_jobs_status_check;
ALTER TABLE web.zalo_jobs ADD CONSTRAINT zalo_jobs_status_check CHECK (status IN ('draft','approved','sending','sent','failed','cancelled','skipped'));
CREATE INDEX IF NOT EXISTS zalo_jobs_tg_ready ON web.zalo_jobs (scheduled_at) WHERE status = 'approved' AND channel = 'tg';
-- Nội dung tin Telegram do quản trị soạn, biến dạng {customer_name} (Telegram không có tin mẫu phải duyệt như ZBS)
ALTER TABLE web.zalo_templates ADD COLUMN IF NOT EXISTS tg_text TEXT;

INSERT INTO web.zalo_templates (purpose, label) VALUES
    ('invoice_new', 'Thông báo hoá đơn tiền thuê'), ('pay_remind', 'Nhắc thanh toán (trước hạn)'), ('pay_due', 'Đến hạn thanh toán'),
    ('pay_overdue', 'Quá hạn thanh toán'), ('pay_ok', 'Xác nhận thanh toán thành công'), ('contract_expiring', 'Hợp đồng sắp hết hạn'),
    ('contract_renew', 'Nhắc gia hạn hợp đồng'), ('issue_received', 'Xác nhận yêu cầu sửa chữa'), ('issue_done', 'Thông báo hoàn thành sửa chữa'),
    ('maintenance', 'Thông báo bảo trì toà nhà'), ('viewing', 'Xác nhận lịch xem căn hộ')
ON CONFLICT (purpose) DO NOTHING;
INSERT INTO web.zalo_rules (purpose, offset_days, min_gap_days, max_times) VALUES
    ('invoice_new', 0, 0, 1), ('pay_remind', -3, 0, 1), ('pay_due', 0, 0, 1), ('pay_overdue', 3, 3, 3), ('pay_ok', 0, 0, 1),
    ('contract_expiring', -30, 0, 1), ('contract_renew', -15, 0, 1), ('issue_received', 0, 0, 1), ('issue_done', 0, 0, 1)
ON CONFLICT (purpose) DO NOTHING;
-- Nội dung Telegram mặc định (chỉ điền khi còn trống; quản trị sửa ở trang Cài đặt)
UPDATE web.zalo_templates tp SET tg_text = x.t FROM (VALUES
    ('invoice_new', E'An Gia House gửi {customer_name}\nHoá đơn tiền thuê tháng {billing_month} - phòng {room_code}, {building_name}\nTổng cộng: {total_amount}\nHạn thanh toán: {due_date}\nChuyển khoản: {bank_info}\nCảm ơn Anh/Chị!'),
    ('pay_remind', E'An Gia House nhắc {customer_name}: hoá đơn tháng {billing_month} (phòng {room_code}) còn {amount_due}, hạn thanh toán {due_date}.\nChuyển khoản: {bank_info}\nNếu Anh/Chị đã thanh toán, vui lòng bỏ qua tin này.'),
    ('pay_due', E'Hôm nay ({due_date}) là hạn thanh toán hoá đơn tháng {billing_month} phòng {room_code}. Số tiền còn lại: {amount_due}.\nChuyển khoản: {bank_info}'),
    ('pay_overdue', E'Hoá đơn tháng {billing_month} phòng {room_code} đã quá hạn ({due_date}). Số tiền còn lại: {amount_due}.\nAnh/Chị vui lòng thanh toán hoặc liên hệ quản lý toà nhà.'),
    ('pay_ok', E'An Gia House đã nhận thanh toán hoá đơn tháng {billing_month} phòng {room_code}: {paid_amount}. Cảm ơn Anh/Chị!'),
    ('contract_expiring', E'Hợp đồng {contract_code} (phòng {room_code}, {building_name}) sẽ hết hạn ngày {end_date}. Anh/Chị vui lòng báo quản lý nếu muốn gia hạn.'),
    ('contract_renew', E'Nhắc gia hạn: hợp đồng {contract_code} phòng {room_code} hết hạn ngày {end_date}. Liên hệ quản lý toà nhà để làm thủ tục gia hạn.'),
    ('issue_received', E'An Gia House đã nhận yêu cầu {issue_code}: {issue_title} (phòng {room_code}). Kỹ thuật sẽ liên hệ Anh/Chị để hẹn giờ.'),
    ('issue_done', E'Yêu cầu {issue_code}: {issue_title} (phòng {room_code}) đã xử lý xong. Cảm ơn Anh/Chị đã báo.'),
    ('maintenance', E'Thông báo bảo trì {building_name}. Chi tiết sẽ được quản lý toà nhà gửi kèm.'),
    ('viewing', E'An Gia House xác nhận lịch xem căn hộ của {customer_name}. Hẹn gặp Anh/Chị!')
) x(p, t) WHERE tp.purpose = x.p AND tp.tg_text IS NULL;

-- ---------- Tiện ích ----------
CREATE OR REPLACE FUNCTION web.zalo_settings() RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('enabled', false, 'enabled_at', null, 'send_from', 8, 'send_to', 20, 'budget_month', 300000,
             'price_phone', 300, 'price_uid', 210, 'oa_name', 'An Gia House', 'active_channel', 'zalo',
             'quick_replies', jsonb_build_array('Dạ, An Gia House đã nhận được thông tin, nhân viên sẽ phản hồi Anh/Chị trong thời gian sớm nhất.',
                                                'Anh/Chị vui lòng gửi giúp em hình ảnh chỗ hư hỏng để kỹ thuật chuẩn bị vật tư ạ.',
                                                'Dạ, em đã ghi nhận yêu cầu sửa chữa, kỹ thuật sẽ liên hệ Anh/Chị để hẹn giờ.'))
        || coalesce((SELECT v FROM web.zalo_kv WHERE k = 'settings'), '{}')
$$;

CREATE OR REPLACE FUNCTION web.zalo_phone(p TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN d ~ '^84\d{9}$' THEN d WHEN d ~ '^0\d{9}$' THEN '84' || substr(d, 2) WHEN d ~ '^\d{9}$' THEN '84' || d END
      FROM (SELECT regexp_replace(coalesce(p, ''), '\D', '', 'g') AS d) x
$$;
CREATE OR REPLACE FUNCTION web.zalo_mask(p TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN length(coalesce(p,'')) < 7 THEN coalesce(p,'') ELSE left(p, 4) || repeat('•', length(p) - 7) || right(p, 3) END
$$;
CREATE OR REPLACE FUNCTION web.zalo_money(n NUMERIC) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
    SELECT replace(to_char(round(coalesce(n, 0)), 'FM999G999G999G990'), ',', '.') || ' đ'
$$;
CREATE OR REPLACE FUNCTION web._urlenc(s TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
    SELECT string_agg(CASE WHEN c ~ '[A-Za-z0-9_.~-]' THEN c ELSE (SELECT string_agg('%' || upper(lpad(to_hex(get_byte(b, i)), 2, '0')), '')
                       FROM (SELECT convert_to(c, 'UTF8') AS b) y, generate_series(0, length(convert_to(c, 'UTF8')) - 1) i) END, '' ORDER BY n)
      FROM regexp_split_to_table(coalesce(s, ''), '') WITH ORDINALITY t(c, n)
$$;
CREATE OR REPLACE FUNCTION web._zalo_need(p_uid BIGINT, p_action TEXT) RETURNS VOID LANGUAGE plpgsql STABLE AS $$
BEGIN
    IF p_action = 'admin' THEN
        IF NOT EXISTS (SELECT 1 FROM public.users u JOIN public.roles r ON r.id = u.role_id WHERE u.id = p_uid AND u.is_active AND u.deleted_at IS NULL AND r.slug = 'admin') THEN
            RAISE EXCEPTION 'forbidden' USING ERRCODE = 'AG403', DETAIL = 'zalo:cấu hình (chỉ quản trị)';
        END IF;
    ELSIF NOT web.can(p_uid, 'zalo', p_action) THEN
        RAISE EXCEPTION 'forbidden' USING ERRCODE = 'AG403', DETAIL = 'zalo:' || p_action;
    END IF;
END $$;
CREATE OR REPLACE FUNCTION web._zalo_err(msg TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '%', msg USING ERRCODE = 'AGZ00'; END $$;

-- Hợp đồng đang hiệu lực của khách (ngày thật nằm trong web.extras khi lấy từ Excel)
CREATE OR REPLACE FUNCTION web.zalo_tenant_rooms(p_tenant BIGINT) RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('contract_id', c.id, 'contract_code', c.code, 'room', r.code, 'building', b.name, 'building_id', b.id,
             'end_date', coalesce((ex.data->>'end_raw')::date, c.end_date)) ORDER BY c.id), '[]')
      FROM public.contracts c JOIN public.rooms r ON r.id = c.room_id JOIN public.buildings b ON b.id = r.building_id
      LEFT JOIN web.extras ex ON ex.table_name = 'contracts' AND ex.record_id = c.id
     WHERE c.tenant_id = p_tenant AND c.deleted_at IS NULL AND c.status IN ('active','ending_soon')
$$;

-- Biến nghiệp vụ của một lệnh gửi, tính lại ngay trước khi gửi (số liệu luôn mới nhất)
CREATE OR REPLACE FUNCTION web.zalo_vars(j web.zalo_jobs) RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE v JSONB := '{}'; t public.tenants; i public.invoices; c RECORD; s RECORD;
BEGIN
    SELECT * INTO t FROM public.tenants WHERE id = j.tenant_id;
    v := jsonb_build_object('customer_name', coalesce(t.name, ''));
    IF j.invoice_id IS NOT NULL THEN
        SELECT * INTO i FROM public.invoices WHERE id = j.invoice_id;
        SELECT r.code AS room, b.name AS building, coalesce(b.config->>'bank_info', '') AS bank INTO c
          FROM public.rooms r JOIN public.buildings b ON b.id = r.building_id WHERE r.id = i.room_id;
        v := v || jsonb_build_object('invoice_code', i.code, 'billing_month', lpad(i.month::text, 2, '0') || '/' || i.year,
               'total_amount', web.zalo_money(i.total), 'paid_amount', web.zalo_money(i.paid), 'amount_due', web.zalo_money(i.total - i.paid),
               'due_date', to_char(i.due_date, 'DD/MM/YYYY'), 'room_code', coalesce(c.room, ''), 'building_name', coalesce(c.building, ''), 'bank_info', coalesce(c.bank, ''));
    END IF;
    IF j.contract_id IS NOT NULL THEN
        SELECT ct.code, r.code AS room, b.name AS building, coalesce((ex.data->>'end_raw')::date, ct.end_date) AS end_date INTO c
          FROM public.contracts ct JOIN public.rooms r ON r.id = ct.room_id JOIN public.buildings b ON b.id = r.building_id
          LEFT JOIN web.extras ex ON ex.table_name = 'contracts' AND ex.record_id = ct.id WHERE ct.id = j.contract_id;
        v := v || jsonb_build_object('contract_code', c.code, 'end_date', to_char(c.end_date, 'DD/MM/YYYY'), 'room_code', c.room, 'building_name', c.building);
    END IF;
    IF j.issue_id IS NOT NULL THEN
        SELECT ii.code, ii.title, r.code AS room, b.name AS building INTO s FROM public.issues ii
          LEFT JOIN public.rooms r ON r.id = ii.room_id LEFT JOIN public.buildings b ON b.id = ii.building_id WHERE ii.id = j.issue_id;
        v := v || jsonb_build_object('issue_code', s.code, 'issue_title', s.title, 'room_code', coalesce(s.room, ''), 'building_name', coalesce(s.building, ''));
    END IF;
    RETURN v || coalesce(j.data->'vars', '{}');
END $$;

-- Người nhận cho một khách: UID nếu đã liên kết và mẫu cho gửi qua UID, ngược lại số điện thoại. NULL nếu khách đã tắt thông báo.
CREATE OR REPLACE FUNCTION web.zalo_recipient(p_tenant BIGINT, p_purpose TEXT) RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT CASE
        WHEN l.notify IS FALSE THEN NULL
        WHEN l.zalo_uid IS NOT NULL AND tp.uid_ok THEN jsonb_build_object('channel', 'zbs_uid', 'to', l.zalo_uid)
        WHEN web.zalo_phone(t.phone) IS NOT NULL THEN jsonb_build_object('channel', 'zbs_phone', 'to', web.zalo_phone(t.phone))
        ELSE jsonb_build_object('channel', 'zbs_phone', 'to', '') END
      FROM public.tenants t LEFT JOIN web.zalo_links l ON l.tenant_id = t.id AND l.status = 'active' AND l.channel = 'zalo'
      LEFT JOIN web.zalo_templates tp ON tp.purpose = p_purpose
     WHERE t.id = p_tenant
$$;

-- Telegram: chỉ gửi được cho khách đã liên kết (bot không nhắn được theo số điện thoại).
-- {to: chat_id} | {to: '', why: NO_LINK|BLOCKED} (không gửi, liệt kê để báo trực tiếp) | NULL (khách tự tắt thông báo)
CREATE OR REPLACE FUNCTION web.tg_recipient(p_tenant BIGINT) RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN l.id IS NULL THEN jsonb_build_object('channel', 'tg', 'to', '', 'why', 'NO_LINK')
                WHEN l.notify THEN jsonb_build_object('channel', 'tg', 'to', l.zalo_uid)
                WHEN l.opt_out_by = 'blocked' THEN jsonb_build_object('channel', 'tg', 'to', '', 'why', 'BLOCKED')
                ELSE NULL END
      FROM (SELECT 1) x LEFT JOIN web.zalo_links l ON l.tenant_id = p_tenant AND l.channel = 'telegram' AND l.status = 'active'
$$;

-- Nội dung tin Telegram của một lệnh: thay {bien} bằng số liệu mới nhất. {text, miss} (text NULL nếu mẫu trống)
CREATE OR REPLACE FUNCTION web.tg_render(j web.zalo_jobs) RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE src TEXT; vars JSONB; out_txt TEXT; nm TEXT; miss TEXT;
BEGIN
    SELECT tg_text INTO src FROM web.zalo_templates WHERE purpose = coalesce(j.data->>'purpose', j.kind);
    IF coalesce(btrim(src), '') = '' THEN RETURN jsonb_build_object('text', NULL, 'miss', NULL); END IF;
    vars := web.zalo_vars(j); out_txt := src;
    FOR nm IN SELECT DISTINCT mm[1] FROM regexp_matches(src, '\{([a-z_]+)\}', 'g') mm LOOP
        IF coalesce(vars->>nm, '') <> '' THEN out_txt := replace(out_txt, '{' || nm || '}', vars->>nm);
        ELSIF j.kind = 'test' THEN out_txt := replace(out_txt, '{' || nm || '}', '[' || nm || ']');
        ELSE miss := coalesce(miss || ', ', '') || nm; END IF;
    END LOOP;
    RETURN jsonb_build_object('text', out_txt, 'miss', miss);
END $$;

-- ---------- Lập lịch: tạo lệnh gửi theo quy tắc (chỉ đối tượng phát sinh sau khi bật tích hợp) ----------
CREATE OR REPLACE FUNCTION web.zalo_w_schedule() RETURNS INT LANGUAGE plpgsql AS $$
DECLARE st JSONB := web.zalo_settings(); since TIMESTAMPTZ; today DATE := current_date; n INT := 0; nk INT; r web.zalo_rules; t_at TIMESTAMPTZ;
        use_tg BOOLEAN := web.zalo_settings()->>'active_channel' = 'telegram';
BEGIN
    IF NOT coalesce((st->>'enabled')::boolean, false) OR st->>'enabled_at' IS NULL THEN RETURN 0; END IF;
    since := (st->>'enabled_at')::timestamptz;
    t_at := greatest(now(), today + make_interval(hours => (st->>'send_from')::int));
    -- Dọn dữ liệu cũ (lưu trữ có thời hạn)
    DELETE FROM web.zalo_events WHERE processed_at < now() - interval '90 days';
    DELETE FROM web.zalo_api_log WHERE at < now() - interval '180 days';
    DELETE FROM web.zalo_oauth_state WHERE created_at < now() - interval '1 day';

    FOR r IN SELECT * FROM web.zalo_rules WHERE enabled LOOP
        WITH cand AS (
            -- Hoá đơn mới: đã kiểm tra xong (review_total = total) sau khi bật tích hợp
            SELECT 'invoice_new:' || i.id AS key, i.tenant_id, i.id AS inv, NULL::bigint AS con, NULL::bigint AS iss
              FROM public.invoices i JOIN web.extras ex ON ex.table_name = 'invoices' AND ex.record_id = i.id
             WHERE r.purpose = 'invoice_new' AND i.deleted_at IS NULL AND i.status <> 'cancelled'
               AND (ex.data->>'review_total')::numeric = i.total AND (ex.data->>'reviewed_at')::timestamptz >= since
            UNION ALL
            SELECT r.purpose || ':' || i.id, i.tenant_id, i.id, NULL, NULL FROM public.invoices i
             WHERE r.purpose IN ('pay_remind','pay_due') AND i.deleted_at IS NULL AND i.status <> 'cancelled' AND i.paid < i.total
               AND i.due_date + r.offset_days = today AND i.due_date >= since::date
            UNION ALL
            SELECT 'pay_overdue:' || i.id || ':' || ((today - i.due_date - r.offset_days) / greatest(r.min_gap_days, 1)), i.tenant_id, i.id, NULL, NULL
              FROM public.invoices i
             WHERE r.purpose = 'pay_overdue' AND i.deleted_at IS NULL AND i.status <> 'cancelled' AND i.paid < i.total AND i.due_date >= since::date
               AND today >= i.due_date + r.offset_days AND (today - i.due_date - r.offset_days) % greatest(r.min_gap_days, 1) = 0
               AND (today - i.due_date - r.offset_days) / greatest(r.min_gap_days, 1) < r.max_times
            UNION ALL
            SELECT 'pay_ok:' || i.id, i.tenant_id, i.id, NULL, NULL FROM public.invoices i
             WHERE r.purpose = 'pay_ok' AND i.deleted_at IS NULL AND i.total > 0 AND i.paid >= i.total
               AND EXISTS (SELECT 1 FROM public.payments p WHERE p.invoice_id = i.id AND p.created_at >= greatest(since, now() - interval '3 days'))
            UNION ALL
            SELECT r.purpose || ':' || c.id || ':' || e.end_date, c.tenant_id, NULL, c.id, NULL
              FROM public.contracts c LEFT JOIN web.extras ex ON ex.table_name = 'contracts' AND ex.record_id = c.id
              CROSS JOIN LATERAL (SELECT coalesce((ex.data->>'end_raw')::date, c.end_date) AS end_date) e
             WHERE r.purpose IN ('contract_expiring','contract_renew') AND c.deleted_at IS NULL AND c.status IN ('active','ending_soon')
               AND e.end_date + r.offset_days = today
            UNION ALL
            SELECT r.purpose || ':' || i.id, (SELECT c.tenant_id FROM public.contracts c WHERE c.room_id = i.room_id AND c.deleted_at IS NULL AND c.status IN ('active','ending_soon') ORDER BY c.id DESC LIMIT 1),
                   NULL, NULL, i.id
              FROM public.issues i
             WHERE i.deleted_at IS NULL AND i.room_id IS NOT NULL AND i.created_at >= since
               AND ((r.purpose = 'issue_received' AND i.created_at >= now() - interval '2 days') OR (r.purpose = 'issue_done' AND i.status = 'done'))
        ), ins AS (
            INSERT INTO web.zalo_jobs (kind, dedup_key, tenant_id, invoice_id, contract_id, issue_id, channel, recipient, status, scheduled_at, error_code, error)
            SELECT r.purpose, c.key, c.tenant_id, c.inv, c.con, c.iss, rc->>'channel', rc->>'to',
                   CASE WHEN rc ? 'why' THEN 'skipped' WHEN r.approval THEN 'draft' ELSE 'approved' END, t_at, rc->>'why',
                   CASE rc->>'why' WHEN 'NO_LINK' THEN 'Khách chưa liên kết Telegram - cần báo trực tiếp' WHEN 'BLOCKED' THEN 'Khách đã chặn bot Telegram - cần báo trực tiếp' END
              FROM cand c CROSS JOIN LATERAL (SELECT CASE WHEN use_tg THEN web.tg_recipient(c.tenant_id) ELSE web.zalo_recipient(c.tenant_id, r.purpose) END AS rc) x
             WHERE c.tenant_id IS NOT NULL AND x.rc IS NOT NULL
            ON CONFLICT (dedup_key) DO NOTHING RETURNING 1)
        SELECT count(*) INTO nk FROM ins;
        n := n + nk;
    END LOOP;
    INSERT INTO web.zalo_kv (k, v) VALUES ('schedule', jsonb_build_object('created', n)) ON CONFLICT (k) DO UPDATE SET v = excluded.v, at = now();
    RETURN n;
END $$;

-- ---------- Worker: lấy lệnh đến giờ gửi (kiểm tra lại mọi điều kiện ngay trước khi gửi) ----------
CREATE OR REPLACE FUNCTION web.zalo_w_claim(p_limit INT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE st JSONB := web.zalo_settings(); j web.zalo_jobs; tp web.zalo_templates; res_arr JSONB := '[]'; vars JSONB; td JSONB; pk TEXT; pv TEXT;
        hr INT := extract(hour FROM now())::int; used NUMERIC; price NUMERIC; why TEXT; inv public.invoices; acc web.zalo_account;
        miss TEXT; known TEXT[] := ARRAY['customer_name','invoice_code','billing_month','total_amount','paid_amount','amount_due','due_date','room_code','building_name','bank_info','contract_code','end_date','issue_code','issue_title'];
BEGIN
    SELECT * INTO acc FROM web.zalo_account ORDER BY connected_at DESC LIMIT 1;
    IF acc.status IS DISTINCT FROM 'connected' THEN RETURN res_arr; END IF;
    -- Lệnh kẹt ở "đang gửi" (worker dừng giữa chừng): không tự gửi lại để tránh gửi trùng
    UPDATE web.zalo_jobs SET status = 'failed', error_code = 'UNKNOWN', error = 'Không rõ kết quả (worker dừng khi đang gửi). Kiểm tra trên Zalo trước khi gửi lại.'
     WHERE status = 'sending' AND channel <> 'tg' AND coalesce(next_try_at, created_at) < now() - interval '10 minutes';
    SELECT coalesce(sum(z.cost), 0) INTO used FROM web.zalo_jobs z WHERE z.status = 'sent' AND z.sent_at >= date_trunc('month', now());

    FOR j IN SELECT * FROM web.zalo_jobs WHERE status = 'approved' AND channel <> 'tg' AND scheduled_at <= now() AND coalesce(next_try_at, now()) <= now()
              ORDER BY (kind IN ('reply','test')) DESC, scheduled_at, id LIMIT p_limit FOR UPDATE SKIP LOCKED LOOP
        why := NULL;
        IF j.kind = 'reply' THEN
            res_arr := res_arr || jsonb_build_object('id', j.id, 'channel', 'cs', 'to', j.recipient, 'text', j.data->>'text');
            UPDATE web.zalo_jobs SET status = 'sending', attempts = attempts + 1, next_try_at = now() WHERE id = j.id;
            CONTINUE;
        END IF;
        SELECT * INTO tp FROM web.zalo_templates WHERE purpose = coalesce(j.data->>'purpose', j.kind);
        -- Điều kiện nghiệp vụ mới nhất
        IF j.invoice_id IS NOT NULL THEN
            SELECT * INTO inv FROM public.invoices WHERE id = j.invoice_id;
            IF inv.id IS NULL OR inv.deleted_at IS NOT NULL OR inv.status = 'cancelled' THEN why := 'Hoá đơn đã huỷ';
            ELSIF j.kind IN ('pay_remind','pay_due','pay_overdue') AND inv.paid >= inv.total THEN why := 'Khách đã thanh toán đủ trước giờ gửi';
            ELSIF j.kind = 'invoice_new' AND NOT EXISTS (SELECT 1 FROM web.extras ex WHERE ex.table_name = 'invoices' AND ex.record_id = inv.id AND (ex.data->>'review_total')::numeric = inv.total)
                THEN why := 'Hoá đơn đã sửa sau khi kiểm tra, cần kiểm tra lại';
            END IF;
        END IF;
        IF why IS NULL AND j.contract_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.contracts c WHERE c.id = j.contract_id AND c.deleted_at IS NULL AND c.status IN ('active','ending_soon'))
            THEN why := 'Hợp đồng không còn hiệu lực'; END IF;
        IF why IS NULL AND j.kind <> 'test' AND EXISTS (SELECT 1 FROM web.zalo_links l WHERE l.tenant_id = j.tenant_id AND l.channel = 'zalo' AND l.status = 'active' AND NOT l.notify)
            THEN why := 'Khách đã tắt nhận thông báo Zalo'; END IF;
        IF why IS NOT NULL THEN UPDATE web.zalo_jobs SET status = 'cancelled', error = why WHERE id = j.id; CONTINUE; END IF;

        -- Điều kiện gửi (chưa đủ thì để chờ, không huỷ)
        IF j.recipient = '' THEN UPDATE web.zalo_jobs SET status = 'failed', error_code = 'NO_PHONE', error = 'Khách chưa có số điện thoại hợp lệ' WHERE id = j.id; CONTINUE; END IF;
        IF tp.template_id IS NULL OR tp.status <> 'ENABLE' THEN
            UPDATE web.zalo_jobs SET error_code = 'TEMPLATE', error = 'Mẫu tin chưa được Zalo duyệt hoặc chưa nhập mã mẫu', next_try_at = now() + interval '30 minutes' WHERE id = j.id; CONTINUE;
        END IF;
        IF j.kind <> 'test' AND NOT coalesce((st->>'enabled')::boolean, false) THEN CONTINUE; END IF;
        IF j.kind <> 'test' AND (hr < (st->>'send_from')::int OR hr >= (st->>'send_to')::int) THEN CONTINUE; END IF;
        price := CASE WHEN j.dev THEN 0 WHEN j.channel = 'zbs_uid' THEN coalesce(tp.price_uid, (st->>'price_uid')::numeric) ELSE coalesce(tp.price_sdt, (st->>'price_phone')::numeric) END;
        IF used + price > (st->>'budget_month')::numeric THEN
            UPDATE web.zalo_jobs SET error_code = 'BUDGET', error = 'Đã chạm ngân sách tin nhắn của tháng', next_try_at = now() + interval '1 hour' WHERE id = j.id;
            INSERT INTO web.zalo_kv (k, v) VALUES ('alert', jsonb_build_object('code', 'BUDGET', 'message', 'Đã chạm ngân sách tin nhắn tháng này, các thông báo đang tạm dừng.'))
                ON CONFLICT (k) DO UPDATE SET v = excluded.v, at = now();
            CONTINUE;
        END IF;
        -- Tham số: tên biến (danh sách known) lấy số liệu mới nhất; giá trị khác là hằng số. Thiếu số liệu thì KHÔNG gửi (tránh khách nhận chữ "due_date").
        vars := web.zalo_vars(j); td := '{}'; miss := NULL;
        FOR pk, pv IN SELECT key, value #>> '{}' FROM jsonb_each(tp.params) LOOP
            IF pv = ANY(known) THEN
                IF coalesce(vars->>pv, '') <> '' THEN td := td || jsonb_build_object(pk, vars->>pv);
                ELSIF j.kind = 'test' THEN td := td || jsonb_build_object(pk, '[' || pv || ']');   -- gửi thử: chỉ tới quản trị viên
                ELSE miss := coalesce(miss || ', ', '') || pv; END IF;
            ELSE td := td || jsonb_build_object(pk, pv); END IF;
        END LOOP;
        IF miss IS NOT NULL THEN
            UPDATE web.zalo_jobs SET status = 'failed', error_code = 'MISSING_VAR', error = 'Thiếu số liệu để điền mẫu tin: ' || miss WHERE id = j.id; CONTINUE;
        END IF;
        used := used + price;
        UPDATE web.zalo_jobs SET status = 'sending', attempts = attempts + 1, next_try_at = now(), cost = price,
               tracking_id = coalesce(tracking_id, 'ag' || id || 'x' || substr(md5(random()::text), 1, 8)) WHERE id = j.id RETURNING * INTO j;
        res_arr := res_arr || jsonb_build_object('id', j.id, 'channel', j.channel, 'to', j.recipient, 'template_id', tp.template_id, 'template_data', td,
                                         'tracking_id', j.tracking_id, 'dev', j.dev);
    END LOOP;
    RETURN res_arr;
END $$;

-- Trả về hàng đợi những tin đã nhận (sending) nhưng worker chưa gửi (dừng giữa lượt vì token hết hạn hoặc lỗi)
CREATE OR REPLACE FUNCTION web.zalo_w_release(p_ids BIGINT[]) RETURNS INT LANGUAGE sql AS $$
    WITH u AS (UPDATE web.zalo_jobs SET status = 'approved', attempts = greatest(attempts - 1, 0), next_try_at = now() + interval '30 seconds'
               WHERE id = ANY(p_ids) AND status = 'sending' RETURNING 1)
    SELECT count(*)::int FROM u
$$;

-- Kết quả gửi. r = {ok, error, message, msg_id, http, ms, endpoint}
CREATE OR REPLACE FUNCTION web.zalo_w_result(p_id BIGINT, r JSONB) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE j web.zalo_jobs; e TEXT := r->>'error'; nxt TIMESTAMPTZ; st JSONB := web.zalo_settings(); res TEXT;
BEGIN
    SELECT * INTO j FROM web.zalo_jobs WHERE id = p_id FOR UPDATE;
    INSERT INTO web.zalo_api_log (endpoint, http, error, message, ms, job_id) VALUES (r->>'endpoint', (r->>'http')::int, e, left(r->>'message', 300), (r->>'ms')::int, p_id);
    IF coalesce((r->>'ok')::boolean, false) THEN
        UPDATE web.zalo_jobs SET status = 'sent', sent_at = now(), zalo_msg_id = r->>'msg_id', error = NULL, error_code = NULL WHERE id = p_id;
        IF j.message_id IS NOT NULL THEN UPDATE web.zalo_messages SET status = 'sent', zalo_msg_id = r->>'msg_id', error = NULL WHERE id = j.message_id; END IF;
        RETURN 'sent';
    END IF;
    nxt := date_trunc('day', now()) + make_interval(hours => (st->>'send_from')::int);
    IF nxt <= now() THEN nxt := nxt + interval '1 day'; END IF;
    res := CASE
        WHEN e IN ('-216','-220','-124') THEN 'token'                                   -- token hết hạn → làm mới rồi thử lại
        WHEN e IN ('-32','-100','-200','NET') OR (r->>'http')::int >= 500 THEN 'retry'  -- lỗi tạm thời
        WHEN e IN ('-133','-234') THEN 'night'                                          -- không gửi ban đêm
        WHEN e IN ('-144','-211','-218','-147') THEN 'quota'                            -- hết hạn mức trong ngày
        WHEN e IN ('-115','-137','-321','-131','-117','-109','-135','-136','-120','-221','-223','-224','-212','-209','-219','-138','-104','-101','-103') THEN 'account'
        ELSE 'failed' END;
    IF res = 'token' AND j.attempts < 3 THEN
        UPDATE web.zalo_jobs SET status = 'approved', next_try_at = now() + interval '30 seconds', error_code = e, error = r->>'message' WHERE id = p_id;
        UPDATE web.zalo_account SET status = 'expired', last_error = 'Access token hết hạn (' || e || ')', updated_at = now() WHERE status = 'connected';
    ELSIF res = 'retry' AND j.attempts < 4 THEN
        UPDATE web.zalo_jobs SET status = 'approved', error_code = e, error = r->>'message',
               next_try_at = now() + (ARRAY[interval '1 minute', interval '5 minutes', interval '30 minutes'])[least(j.attempts, 3)] WHERE id = p_id;
    ELSIF res IN ('night','quota') THEN
        UPDATE web.zalo_jobs SET status = 'approved', attempts = attempts - 1, error_code = e, error = r->>'message', next_try_at = nxt WHERE id = p_id;
    ELSE
        UPDATE web.zalo_jobs SET status = 'failed', error_code = e, error = r->>'message' WHERE id = p_id;
        IF j.message_id IS NOT NULL THEN UPDATE web.zalo_messages SET status = 'failed', error = coalesce(e, '') || ' ' || coalesce(r->>'message', '') WHERE id = j.message_id; END IF;
        IF res = 'account' THEN
            INSERT INTO web.zalo_kv (k, v) VALUES ('alert', jsonb_build_object('code', e, 'message', r->>'message')) ON CONFLICT (k) DO UPDATE SET v = excluded.v, at = now();
            IF e = '-131' THEN UPDATE web.zalo_templates SET status = 'PENDING_REVIEW' WHERE template_id = j.data->>'template_id' OR purpose = coalesce(j.data->>'purpose', j.kind); END IF;
        END IF;
        res := 'failed';
    END IF;
    RETURN res;
END $$;

-- ---------- Worker Telegram: lấy lệnh đến giờ gửi (cùng kiểm tra nghiệp vụ như Zalo; Telegram không tính phí) ----------
CREATE OR REPLACE FUNCTION web.tg_w_claim(p_limit INT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE st JSONB := web.zalo_settings(); j web.zalo_jobs; res_arr JSONB := '[]'; why TEXT; inv public.invoices; lk web.zalo_links; rd JSONB;
        hr INT := extract(hour FROM now())::int;
BEGIN
    UPDATE web.zalo_jobs SET status = 'failed', error_code = 'UNKNOWN', error = 'Không rõ kết quả (worker dừng khi đang gửi). Kiểm tra trên Telegram trước khi gửi lại.'
     WHERE channel = 'tg' AND status = 'sending' AND coalesce(next_try_at, created_at) < now() - interval '10 minutes';

    FOR j IN SELECT * FROM web.zalo_jobs WHERE channel = 'tg' AND status = 'approved' AND scheduled_at <= now() AND coalesce(next_try_at, now()) <= now()
              ORDER BY (kind IN ('reply','test')) DESC, scheduled_at, id LIMIT p_limit FOR UPDATE SKIP LOCKED LOOP
        why := NULL;
        IF j.kind = 'reply' THEN
            res_arr := res_arr || jsonb_build_object('id', j.id, 'chat_id', j.recipient, 'text', j.data->>'text', 'reply_markup', j.data->'reply_markup');
            UPDATE web.zalo_jobs SET status = 'sending', attempts = attempts + 1, next_try_at = now() WHERE id = j.id;
            CONTINUE;
        END IF;
        IF j.invoice_id IS NOT NULL THEN
            SELECT * INTO inv FROM public.invoices WHERE id = j.invoice_id;
            IF inv.id IS NULL OR inv.deleted_at IS NOT NULL OR inv.status = 'cancelled' THEN why := 'Hoá đơn đã huỷ';
            ELSIF j.kind IN ('pay_remind','pay_due','pay_overdue') AND inv.paid >= inv.total THEN why := 'Khách đã thanh toán đủ trước giờ gửi';
            ELSIF j.kind = 'invoice_new' AND NOT EXISTS (SELECT 1 FROM web.extras ex WHERE ex.table_name = 'invoices' AND ex.record_id = inv.id AND (ex.data->>'review_total')::numeric = inv.total)
                THEN why := 'Hoá đơn đã sửa sau khi kiểm tra, cần kiểm tra lại';
            END IF;
        END IF;
        IF why IS NULL AND j.contract_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.contracts c WHERE c.id = j.contract_id AND c.deleted_at IS NULL AND c.status IN ('active','ending_soon'))
            THEN why := 'Hợp đồng không còn hiệu lực'; END IF;
        IF why IS NOT NULL THEN UPDATE web.zalo_jobs SET status = 'cancelled', error = why WHERE id = j.id; CONTINUE; END IF;

        IF j.kind <> 'test' THEN
            -- Người nhận luôn lấy theo liên kết hiện tại (khách có thể vừa liên kết, đổi tài khoản hoặc chặn bot)
            SELECT * INTO lk FROM web.zalo_links l WHERE l.tenant_id = j.tenant_id AND l.channel = 'telegram' AND l.status = 'active';
            IF lk.id IS NULL THEN
                UPDATE web.zalo_jobs SET status = 'skipped', error_code = 'NO_LINK', error = 'Khách chưa liên kết Telegram - cần báo trực tiếp' WHERE id = j.id; CONTINUE;
            ELSIF NOT lk.notify AND lk.opt_out_by = 'blocked' THEN
                UPDATE web.zalo_jobs SET status = 'skipped', error_code = 'BLOCKED', error = 'Khách đã chặn bot Telegram - cần báo trực tiếp' WHERE id = j.id; CONTINUE;
            ELSIF NOT lk.notify THEN
                UPDATE web.zalo_jobs SET status = 'cancelled', error = 'Khách đã tắt nhận thông báo' WHERE id = j.id; CONTINUE;
            END IF;
            IF j.recipient IS DISTINCT FROM lk.zalo_uid THEN UPDATE web.zalo_jobs SET recipient = lk.zalo_uid WHERE id = j.id; j.recipient := lk.zalo_uid; END IF;
            IF NOT coalesce((st->>'enabled')::boolean, false) THEN CONTINUE; END IF;
            IF hr < (st->>'send_from')::int OR hr >= (st->>'send_to')::int THEN CONTINUE; END IF;
        END IF;
        rd := web.tg_render(j);
        IF rd->>'text' IS NULL THEN
            UPDATE web.zalo_jobs SET error_code = 'TEMPLATE', error = 'Chưa soạn nội dung Telegram cho loại thông báo này', next_try_at = now() + interval '30 minutes' WHERE id = j.id; CONTINUE;
        END IF;
        IF rd->>'miss' IS NOT NULL THEN
            UPDATE web.zalo_jobs SET status = 'failed', error_code = 'MISSING_VAR', error = 'Thiếu số liệu để điền mẫu tin: ' || (rd->>'miss') WHERE id = j.id; CONTINUE;
        END IF;
        IF length(rd->>'text') > 4096 THEN
            UPDATE web.zalo_jobs SET status = 'failed', error_code = 'TOO_LONG', error = 'Tin dài quá 4.096 ký tự (giới hạn của Telegram)' WHERE id = j.id; CONTINUE;
        END IF;
        UPDATE web.zalo_jobs SET status = 'sending', attempts = attempts + 1, next_try_at = now(), cost = 0,
               tracking_id = coalesce(tracking_id, 'tg' || id || 'x' || substr(md5(random()::text), 1, 8)) WHERE id = j.id;
        res_arr := res_arr || jsonb_build_object('id', j.id, 'chat_id', j.recipient, 'text', rd->>'text');
    END LOOP;
    RETURN res_arr;
END $$;

-- Kết quả sendMessage. r = {ok, http, error (error_code Telegram | NET), message (description), retry_after, msg_id, ms, endpoint}
CREATE OR REPLACE FUNCTION web.tg_w_result(p_id BIGINT, r JSONB) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE j web.zalo_jobs; e TEXT := r->>'error'; res TEXT; mid TEXT; hc INT := coalesce((r->>'http')::int, 0);
BEGIN
    SELECT * INTO j FROM web.zalo_jobs WHERE id = p_id FOR UPDATE;
    INSERT INTO web.zalo_api_log (endpoint, http, error, message, ms, job_id) VALUES (coalesce(r->>'endpoint', 'sendMessage'), hc, e, left(r->>'message', 300), (r->>'ms')::int, p_id);
    IF coalesce((r->>'ok')::boolean, false) THEN
        mid := 'tg:' || j.recipient || ':' || (r->>'msg_id');
        UPDATE web.zalo_jobs SET status = 'sent', sent_at = now(), delivered_at = now(), zalo_msg_id = mid, error = NULL, error_code = NULL WHERE id = p_id;
        IF j.message_id IS NOT NULL THEN UPDATE web.zalo_messages SET status = 'sent', zalo_msg_id = mid, error = NULL WHERE id = j.message_id; END IF;
        RETURN 'sent';
    END IF;
    res := CASE WHEN e = '429' THEN 'wait'                                 -- gửi quá nhanh: chờ đúng retry_after Telegram báo
                WHEN e IN ('401','404') THEN 'token'                       -- bot token sai hoặc bị thu hồi
                WHEN e = '403' THEN 'blocked'                              -- khách chặn bot / chưa từng bấm Start
                WHEN e = 'NET' OR hc >= 500 THEN 'retry'
                ELSE 'failed' END;
    IF res = 'wait' THEN
        UPDATE web.zalo_jobs SET status = 'approved', attempts = greatest(attempts - 1, 0), error_code = e, error = r->>'message',
               next_try_at = now() + make_interval(secs => least(greatest(coalesce((r->>'retry_after')::int, 5), 1), 3600)) WHERE id = p_id;
    ELSIF res = 'token' THEN
        UPDATE web.zalo_jobs SET status = 'approved', attempts = greatest(attempts - 1, 0), error_code = e, error = r->>'message', next_try_at = now() + interval '30 minutes' WHERE id = p_id;
        INSERT INTO web.zalo_kv (k, v) VALUES ('alert', jsonb_build_object('code', 'TG_TOKEN', 'message', 'Telegram từ chối bot token (' || e || '). Kiểm tra telegram.bot_token trong config.local.json rồi chạy lại start-zalo.cmd.'))
            ON CONFLICT (k) DO UPDATE SET v = excluded.v, at = now();
    ELSIF res = 'retry' AND j.attempts < 4 THEN
        UPDATE web.zalo_jobs SET status = 'approved', error_code = e, error = r->>'message',
               next_try_at = now() + (ARRAY[interval '1 minute', interval '5 minutes', interval '30 minutes'])[least(greatest(j.attempts, 1), 3)] WHERE id = p_id;
    ELSE
        IF res = 'blocked' THEN
            UPDATE web.zalo_links SET notify = FALSE, opt_out_at = now(), opt_out_by = 'blocked' WHERE channel = 'telegram' AND zalo_uid = j.recipient AND status = 'active';
            UPDATE web.zalo_conversations SET is_follower = FALSE WHERE channel = 'telegram' AND zalo_uid = j.recipient;
            UPDATE web.zalo_jobs SET status = 'skipped', error_code = 'BLOCKED', error = 'Khách đã chặn bot Telegram - cần báo trực tiếp'
             WHERE channel = 'tg' AND recipient = j.recipient AND status IN ('draft','approved') AND kind NOT IN ('reply','test') AND id <> p_id;
            e := 'BLOCKED';
        END IF;
        UPDATE web.zalo_jobs SET status = 'failed', error_code = e, error = r->>'message' WHERE id = p_id;
        IF j.message_id IS NOT NULL THEN UPDATE web.zalo_messages SET status = 'failed', error = coalesce(e, '') || ' ' || coalesce(r->>'message', '') WHERE id = j.message_id; END IF;
        res := CASE WHEN res = 'blocked' THEN 'blocked' ELSE 'failed' END;
    END IF;
    RETURN res;
END $$;

-- Thông tin bot (getMe) và cảnh báo từ luồng nhận tin
CREATE OR REPLACE FUNCTION web.tg_w_bot(info JSONB) RETURNS VOID LANGUAGE sql AS $$
    INSERT INTO web.zalo_kv (k, v) VALUES ('tg_bot', info) ON CONFLICT (k) DO UPDATE SET v = excluded.v, at = now();
    DELETE FROM web.zalo_kv WHERE k = 'alert' AND v->>'code' LIKE 'TG\_%';
$$;
CREATE OR REPLACE FUNCTION web.tg_w_alert(p_code TEXT, p_msg TEXT) RETURNS VOID LANGUAGE sql AS $$
    INSERT INTO web.zalo_kv (k, v) VALUES ('alert', jsonb_build_object('code', p_code, 'message', p_msg)) ON CONFLICT (k) DO UPDATE SET v = excluded.v, at = now();
$$;
-- offset getUpdates đã xác nhận (theo bot: đổi bot thì bắt đầu lại)
CREATE OR REPLACE FUNCTION web.tg_w_offset(p_bot TEXT) RETURNS BIGINT LANGUAGE sql STABLE AS $$
    SELECT coalesce((SELECT (v->>'offset')::bigint FROM web.zalo_kv WHERE k = 'tg_poll' AND v->>'bot' = p_bot), 0)
$$;
-- Ghi các update từ getUpdates (p_res = nguyên phản hồi {ok, result:[...]}) vào web.zalo_events, lưu offset kế tiếp.
-- update_id trùng (Telegram gửi lại khi chưa xác nhận) bị bỏ qua nhờ hash.
CREATE OR REPLACE FUNCTION web.tg_w_updates(p_bot TEXT, p_res JSONB) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE u JSONB; n INT := 0; mx BIGINT; nk INT;
BEGIN
    FOR u IN SELECT value FROM jsonb_array_elements(coalesce(p_res->'result', '[]')) LOOP
        INSERT INTO web.zalo_events (hash, event_name, payload) VALUES ('tg:' || p_bot || ':' || (u->>'update_id'), 'tg_update', u) ON CONFLICT (hash) DO NOTHING;
        GET DIAGNOSTICS nk = ROW_COUNT; n := n + nk;
        mx := greatest(coalesce(mx, 0), (u->>'update_id')::bigint);
    END LOOP;
    INSERT INTO web.zalo_kv (k, v) VALUES ('tg_poll', jsonb_build_object('bot', p_bot, 'offset', CASE WHEN mx IS NOT NULL THEN mx + 1 ELSE web.tg_w_offset(p_bot) END, 'received', n))
        ON CONFLICT (k) DO UPDATE SET v = excluded.v, at = now();
    RETURN n;
END $$;

-- ---------- Worker: token ----------
CREATE OR REPLACE FUNCTION web.zalo_w_token(p_key TEXT) RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT coalesce((SELECT jsonb_build_object('oa_id', oa_id, 'status', status, 'access_token', web.pgp_sym_decrypt(access_enc, p_key),
             'refresh_token', web.pgp_sym_decrypt(refresh_enc, p_key), 'access_expires', access_expires, 'refresh_expires', refresh_expires,
             'needs_refresh', status = 'expired' OR access_expires < now() + interval '60 minutes')
        FROM web.zalo_account WHERE status IN ('connected','expired') AND refresh_enc IS NOT NULL ORDER BY connected_at DESC LIMIT 1), '{}')
$$;
-- Chỉ một tiến trình được làm mới tại một thời điểm (refresh token dùng một lần)
CREATE OR REPLACE FUNCTION web.zalo_w_lock_refresh() RETURNS BOOLEAN LANGUAGE sql AS $$
    WITH x AS (UPDATE web.zalo_account SET refresh_lock_until = now() + interval '2 minutes'
                WHERE status IN ('connected','expired') AND coalesce(refresh_lock_until, '-infinity') < now() RETURNING 1)
    SELECT EXISTS (SELECT 1 FROM x)
$$;
CREATE OR REPLACE FUNCTION web.zalo_w_token_save(p_oa TEXT, p_access TEXT, p_refresh TEXT, p_expires INT, p_key TEXT, p_uid BIGINT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF p_oa IS NULL THEN SELECT oa_id INTO p_oa FROM web.zalo_account WHERE status IN ('connected','expired') ORDER BY connected_at DESC LIMIT 1; END IF;
    INSERT INTO web.zalo_account (oa_id, access_enc, refresh_enc, access_expires, refresh_expires, status, connected_by)
    VALUES (p_oa, web.pgp_sym_encrypt(p_access, p_key), web.pgp_sym_encrypt(p_refresh, p_key), now() + make_interval(secs => p_expires), now() + interval '3 months', 'connected', p_uid)
    ON CONFLICT (oa_id) DO UPDATE SET access_enc = excluded.access_enc, refresh_enc = excluded.refresh_enc, access_expires = excluded.access_expires,
        refresh_expires = excluded.refresh_expires, status = 'connected', last_error = NULL, refresh_lock_until = NULL, updated_at = now(),
        connected_by = coalesce(excluded.connected_by, web.zalo_account.connected_by), connected_at = CASE WHEN p_uid IS NULL THEN web.zalo_account.connected_at ELSE now() END;
    DELETE FROM web.zalo_kv WHERE k = 'alert' AND v->>'code' = 'TOKEN';
END $$;
CREATE OR REPLACE FUNCTION web.zalo_w_token_fail(p_msg TEXT, p_revoked BOOLEAN) RETURNS VOID LANGUAGE sql AS $$
    UPDATE web.zalo_account SET status = CASE WHEN p_revoked THEN 'revoked' ELSE 'expired' END, last_error = p_msg, refresh_lock_until = NULL, updated_at = now()
     WHERE status IN ('connected','expired');
    INSERT INTO web.zalo_kv (k, v) VALUES ('alert', jsonb_build_object('code', 'TOKEN', 'message', p_msg)) ON CONFLICT (k) DO UPDATE SET v = excluded.v, at = now();
$$;
-- OAuth callback: trả code_verifier của state (dùng 1 lần, hạn 10 phút). Thiếu state → yêu cầu mới nhất (Zalo có thể không gửi lại state).
CREATE OR REPLACE FUNCTION web.zalo_w_oauth_verifier(p_state TEXT, p_key TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE s web.zalo_oauth_state;
BEGIN
    DELETE FROM web.zalo_oauth_state WHERE created_at < now() - interval '10 minutes';
    SELECT * INTO s FROM web.zalo_oauth_state WHERE (coalesce(p_state, '') = '' OR state = p_state) ORDER BY created_at DESC LIMIT 1;
    IF s.state IS NULL THEN RETURN NULL; END IF;
    DELETE FROM web.zalo_oauth_state WHERE state = s.state;
    RETURN jsonb_build_object('verifier', web.pgp_sym_decrypt(s.verifier_enc, p_key), 'uid', s.created_by);
END $$;
CREATE OR REPLACE FUNCTION web.zalo_w_template(p_purpose TEXT, d JSONB) RETURNS VOID LANGUAGE sql AS $$
    UPDATE web.zalo_templates SET status = coalesce(d->>'status', 'UNKNOWN'), reason = d->>'reason', checked_at = now(),
           price_sdt = coalesce((d->>'price_sdt')::numeric, price_sdt), price_uid = coalesce((d->>'price_uid')::numeric, price_uid)
     WHERE purpose = p_purpose
$$;
CREATE OR REPLACE FUNCTION web.zalo_w_beat(info JSONB) RETURNS VOID LANGUAGE sql AS $$
    INSERT INTO web.zalo_kv (k, v) VALUES ('worker', info) ON CONFLICT (k) DO UPDATE SET v = excluded.v, at = now()
$$;

-- ---------- Worker: webhook ----------
-- Ghi sự kiện thô (đã kiểm tra chữ ký ở worker). Trả FALSE nếu trùng.
CREATE OR REPLACE FUNCTION web.zalo_w_event(p_body TEXT) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
DECLARE j JSONB := p_body::jsonb; n INT;
BEGIN
    INSERT INTO web.zalo_events (hash, event_name, payload) VALUES (encode(web.digest(p_body, 'sha256'), 'hex'), coalesce(j->>'event_name', ''), j)
    ON CONFLICT (hash) DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    INSERT INTO web.zalo_kv (k, v) VALUES ('webhook', jsonb_build_object('event', j->>'event_name')) ON CONFLICT (k) DO UPDATE SET v = excluded.v, at = now();
    RETURN n > 0;
END $$;

-- Hội thoại theo (kênh, uid). Zalo: uid = user id; Telegram: chat id.
CREATE OR REPLACE FUNCTION web._cs_conv(p_channel TEXT, p_uid TEXT) RETURNS web.zalo_conversations LANGUAGE plpgsql AS $$
DECLARE c web.zalo_conversations;
BEGIN
    INSERT INTO web.zalo_conversations (channel, zalo_uid) VALUES (p_channel, p_uid) ON CONFLICT (channel, zalo_uid) DO NOTHING;
    SELECT * INTO c FROM web.zalo_conversations cc WHERE cc.channel = p_channel AND cc.zalo_uid = p_uid;
    IF c.tenant_id IS NULL THEN
        UPDATE web.zalo_conversations SET tenant_id = (SELECT l.tenant_id FROM web.zalo_links l WHERE l.zalo_uid = p_uid AND l.channel = p_channel AND l.status = 'active' ORDER BY l.id DESC LIMIT 1)
         WHERE id = c.id RETURNING * INTO c;
    END IF;
    RETURN c;
END $$;
CREATE OR REPLACE FUNCTION web._zalo_conv(p_uid TEXT) RETURNS web.zalo_conversations LANGUAGE sql AS $$ SELECT web._cs_conv('zalo', p_uid) $$;

-- Tin trả lời tự động (Zalo: tin Tư vấn, khách vừa nhắn nên trong khung 48 giờ miễn phí; Telegram: sendMessage, có thể kèm bàn phím)
CREATE OR REPLACE FUNCTION web._cs_autoreply(c web.zalo_conversations, p_text TEXT, p_key TEXT, p_markup JSONB) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE m BIGINT;
BEGIN
    INSERT INTO web.zalo_messages (conversation_id, direction, body, via, status) VALUES (c.id, 'out', p_text, 'auto', 'queued') RETURNING id INTO m;
    INSERT INTO web.zalo_jobs (kind, dedup_key, tenant_id, message_id, channel, recipient, data, status)
    VALUES ('reply', 'auto:' || p_key, c.tenant_id, m, CASE WHEN c.channel = 'telegram' THEN 'tg' ELSE 'cs' END, c.zalo_uid,
            jsonb_build_object('text', p_text) || CASE WHEN p_markup IS NOT NULL THEN jsonb_build_object('reply_markup', p_markup) ELSE '{}' END, 'approved')
    ON CONFLICT (dedup_key) DO NOTHING;
END $$;
CREATE OR REPLACE FUNCTION web._zalo_autoreply(c web.zalo_conversations, p_text TEXT, p_key TEXT) RETURNS VOID LANGUAGE sql AS $$ SELECT web._cs_autoreply(c, p_text, p_key, NULL) $$;

-- Khách gửi mã liên kết 6 số (Zalo: "#AG 123456"; Telegram: cũng vậy, hoặc bấm link t.me/<bot>?start=AG123456)
CREATE OR REPLACE FUNCTION web._cs_link_code(c web.zalo_conversations, p_code TEXT, p_key TEXT, p_method TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE lc web.zalo_link_codes; nm TEXT := CASE c.channel WHEN 'telegram' THEN 'Telegram' ELSE 'Zalo' END;
BEGIN
    IF c.bad_codes_at = current_date AND c.bad_codes >= 5 THEN RETURN; END IF;   -- chặn dò mã: tối đa 5 lần sai mỗi ngày
    SELECT * INTO lc FROM web.zalo_link_codes k WHERE k.code = p_code AND k.used_at IS NULL AND k.expires_at > now() FOR UPDATE;
    IF lc.code IS NULL THEN
        UPDATE web.zalo_conversations SET bad_codes = CASE WHEN bad_codes_at = current_date THEN bad_codes + 1 ELSE 1 END, bad_codes_at = current_date WHERE id = c.id;
        PERFORM web._cs_autoreply(c, 'Mã liên kết không đúng hoặc đã hết hạn. Anh/Chị vui lòng liên hệ quản lý toà nhà để nhận mã mới.', p_key, NULL);
        RETURN;
    END IF;
    UPDATE web.zalo_link_codes k SET used_at = now(), used_by = c.zalo_uid WHERE k.code = lc.code;
    UPDATE web.zalo_links l SET status = 'revoked', revoked_at = now(), note = 'Thay bằng liên kết mới' WHERE l.tenant_id = lc.tenant_id AND l.channel = c.channel AND l.status IN ('active','pending');
    INSERT INTO web.zalo_links (tenant_id, zalo_uid, method, status, created_by, channel) VALUES (lc.tenant_id, c.zalo_uid, p_method, 'active', lc.created_by, c.channel);
    UPDATE web.zalo_conversations SET tenant_id = lc.tenant_id WHERE id = c.id RETURNING * INTO c;
    PERFORM web._cs_autoreply(c, 'An Gia House đã liên kết ' || nm || ' này với hồ sơ khách thuê của Anh/Chị. Từ nay thông báo hoá đơn và sửa chữa sẽ được gửi qua ' || nm || '. Nhắn "#AG TAT" nếu muốn ngừng nhận thông báo.',
                              p_key, CASE WHEN c.channel = 'telegram' THEN '{"remove_keyboard": true}'::jsonb END);
END $$;

-- "#AG TAT" / "#AG BAT": khách tự tắt/bật thông báo trên kênh đang nhắn
CREATE OR REPLACE FUNCTION web._cs_toggle(c web.zalo_conversations, p_cmd TEXT, p_key TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE cnt INT; nm TEXT := CASE c.channel WHEN 'telegram' THEN 'Telegram' ELSE 'Zalo' END; turn_on BOOLEAN := p_cmd IN ('BAT','BẬT');
BEGIN
    UPDATE web.zalo_links l SET notify = turn_on, opt_out_at = CASE WHEN turn_on THEN NULL ELSE now() END, opt_out_by = CASE WHEN turn_on THEN NULL ELSE 'tenant' END
     WHERE l.zalo_uid = c.zalo_uid AND l.channel = c.channel AND l.status = 'active';
    GET DIAGNOSTICS cnt = ROW_COUNT;
    PERFORM web._cs_autoreply(c, CASE WHEN cnt = 0 THEN nm || ' này chưa liên kết với hồ sơ khách thuê nào.'
        WHEN turn_on THEN 'Đã bật lại nhận thông báo từ An Gia House.' ELSE 'Đã tắt nhận thông báo tự động từ An Gia House. Nhắn "#AG BAT" để bật lại.' END, p_key, NULL);
END $$;

-- Một update Telegram (message / my_chat_member). Trả payload để lưu (số điện thoại đã che).
CREATE OR REPLACE FUNCTION web._tg_update(p JSONB, p_key TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE m JSONB; chat TEXT; c web.zalo_conversations; ts TIMESTAMPTZ; txt TEXT; knd TEXT; prm TEXT; cmd TEXT; ph TEXT; tid BIGINT; cnt INT; nst TEXT; nm TEXT;
BEGIN
    IF p ? 'my_chat_member' THEN
        -- Khách chặn bot (kicked) / mở lại (member): theo tài liệu Bot API, bot nhận my_chat_member trong chat riêng
        IF p #>> '{my_chat_member,chat,type}' IS DISTINCT FROM 'private' THEN RETURN p; END IF;
        chat := p #>> '{my_chat_member,chat,id}'; nst := p #>> '{my_chat_member,new_chat_member,status}';
        c := web._cs_conv('telegram', chat);
        IF nst = 'kicked' THEN
            UPDATE web.zalo_conversations SET is_follower = FALSE WHERE id = c.id;
            UPDATE web.zalo_links l SET notify = FALSE, opt_out_at = now(), opt_out_by = 'blocked' WHERE l.channel = 'telegram' AND l.zalo_uid = chat AND l.status = 'active' AND l.notify;
        ELSIF nst = 'member' THEN
            UPDATE web.zalo_conversations SET is_follower = TRUE WHERE id = c.id;
            UPDATE web.zalo_links l SET notify = TRUE, opt_out_at = NULL, opt_out_by = NULL WHERE l.channel = 'telegram' AND l.zalo_uid = chat AND l.status = 'active' AND l.opt_out_by = 'blocked';
        END IF;
        RETURN p;
    END IF;
    m := p->'message';
    IF m IS NULL OR m #>> '{chat,type}' IS DISTINCT FROM 'private' THEN RETURN p; END IF;   -- bỏ qua nhóm/kênh
    chat := m #>> '{chat,id}';
    ts := CASE WHEN m->>'date' ~ '^\d{9,11}$' THEN to_timestamp((m->>'date')::bigint) ELSE now() END;
    c := web._cs_conv('telegram', chat);
    nm := btrim(coalesce(m #>> '{from,first_name}', '') || ' ' || coalesce(m #>> '{from,last_name}', ''));
    knd := CASE WHEN m ? 'text' THEN 'text' WHEN m ? 'photo' THEN 'image' WHEN m ? 'document' THEN 'file' WHEN m ? 'sticker' THEN 'sticker'
                WHEN m ? 'voice' OR m ? 'audio' THEN 'audio' WHEN m ? 'location' THEN 'location' WHEN m ? 'contact' THEN 'contact' ELSE 'other' END;
    txt := coalesce(m->>'text', m->>'caption', '');
    IF knd = 'contact' THEN txt := 'Đã chia sẻ số điện thoại ' || web.zalo_mask(coalesce(web.zalo_phone(m #>> '{contact,phone_number}'), m #>> '{contact,phone_number}'));
    ELSIF txt = '' THEN txt := CASE knd WHEN 'image' THEN '[Ảnh]' WHEN 'file' THEN '[Tệp]' WHEN 'sticker' THEN '[Nhãn dán]' WHEN 'audio' THEN '[Tin thoại]' WHEN 'location' THEN '[Vị trí]' ELSE '[Tin không hỗ trợ]' END;
    END IF;
    INSERT INTO web.zalo_messages (conversation_id, direction, kind, body, zalo_msg_id, via, created_at)
    VALUES (c.id, 'in', knd, txt, 'tg:' || chat || ':' || (m->>'message_id'), 'telegram', ts) ON CONFLICT (zalo_msg_id) DO NOTHING;
    UPDATE web.zalo_conversations SET unread = unread + 1, status = 'open', is_follower = TRUE, display_name = CASE WHEN display_name = '' THEN nm ELSE display_name END,
           last_user_at = greatest(coalesce(last_user_at, ts), ts), last_msg_at = ts, last_text = left(txt, 120) WHERE id = c.id RETURNING * INTO c;

    IF knd = 'contact' THEN
        -- Nút "Chia sẻ số điện thoại" (request_contact) gửi số của chính người bấm; chỉ tạo liên kết CHỜ nhân viên xác nhận
        IF m #>> '{contact,user_id}' IS DISTINCT FROM m #>> '{from,id}' THEN
            PERFORM web._cs_autoreply(c, 'Vui lòng bấm nút "Chia sẻ số điện thoại" bên dưới để gửi số của chính Anh/Chị.', p_key, NULL);
        ELSE
            ph := web.zalo_phone(m #>> '{contact,phone_number}');
            UPDATE web.zalo_conversations SET shared_info = jsonb_build_object('name', nm, 'phone', m #>> '{contact,phone_number}') WHERE id = c.id;
            SELECT count(DISTINCT t.id), min(t.id) INTO cnt, tid FROM public.tenants t
             WHERE t.deleted_at IS NULL AND ph IS NOT NULL AND web.zalo_phone(t.phone) = ph
               AND EXISTS (SELECT 1 FROM public.contracts k WHERE k.tenant_id = t.id AND k.deleted_at IS NULL AND k.status IN ('active','ending_soon'));
            IF cnt = 1 AND NOT EXISTS (SELECT 1 FROM web.zalo_links l WHERE l.tenant_id = tid AND l.channel = 'telegram' AND l.status IN ('active','pending')) THEN
                INSERT INTO web.zalo_links (tenant_id, zalo_uid, method, status, note, channel) VALUES (tid, chat, 'contact', 'pending', 'Số điện thoại khách chia sẻ qua Telegram trùng hồ sơ', 'telegram');
            END IF;
            PERFORM web._cs_autoreply(c, 'Cảm ơn Anh/Chị. Nhân viên An Gia House sẽ kiểm tra và liên kết hồ sơ trong giờ làm việc.', p_key, '{"remove_keyboard": true}'::jsonb);
        END IF;
        RETURN jsonb_set(p, '{message,contact,phone_number}', to_jsonb(web.zalo_mask(m #>> '{contact,phone_number}')));
    END IF;

    prm := substring(txt FROM '^/start(?:@\w+)?\s+(\S+)');
    IF txt ~ '^/start(@\w+)?(\s|$)' AND coalesce(prm, '') !~ '^AG\d{6}$' THEN
        PERFORM web._cs_autoreply(c, 'Xin chào! Đây là kênh chăm sóc khách hàng của An Gia House.' || E'\n' ||
            'Để nhận thông báo hoá đơn, Anh/Chị nhắn mã liên kết 6 số do quản lý toà nhà gửi (ví dụ: AG 123456), hoặc bấm nút "Chia sẻ số điện thoại" bên dưới để nhân viên xác nhận.',
            p_key, '{"keyboard": [[{"text": "📱 Chia sẻ số điện thoại", "request_contact": true}]], "resize_keyboard": true, "one_time_keyboard": true}'::jsonb);
        RETURN p;
    END IF;
    IF prm ~ '^AG\d{6}$' THEN PERFORM web._cs_link_code(c, substr(prm, 3), p_key, 'deeplink'); RETURN p; END IF;
    cmd := substring(upper(txt) FROM '^\s*#?\s*AG[\s:-]*(\d{6}|TAT|TẮT|BAT|BẬT)\s*$');
    IF cmd ~ '^\d{6}$' THEN PERFORM web._cs_link_code(c, cmd, p_key, 'code');
    ELSIF cmd IN ('TAT','TẮT','BAT','BẬT') THEN PERFORM web._cs_toggle(c, cmd, p_key);
    END IF;
    RETURN p;
END $$;

CREATE OR REPLACE FUNCTION web.zalo_w_process() RETURNS INT LANGUAGE plpgsql AS $$
DECLARE ev web.zalo_events; p JSONB; c web.zalo_conversations; n INT := 0; uid TEXT; txt TEXT; cmd TEXT; lc web.zalo_link_codes;
        ph TEXT; tid BIGINT; cnt INT; ts TIMESTAMPTZ; mid TEXT; ids TEXT[];
BEGIN
    FOR ev IN SELECT * FROM web.zalo_events WHERE processed_at IS NULL ORDER BY id LIMIT 200 FOR UPDATE SKIP LOCKED LOOP
      BEGIN
        p := ev.payload;
        ts := CASE WHEN p->>'timestamp' ~ '^\d{12,13}$' THEN to_timestamp((p->>'timestamp')::bigint / 1000.0) ELSE ev.received_at END;
        IF ev.event_name LIKE 'user_send_%' THEN
            uid := p #>> '{sender,id}';
            c := web._zalo_conv(uid);
            mid := p #>> '{message,msg_id}';
            txt := coalesce(p #>> '{message,text}', '');
            INSERT INTO web.zalo_messages (conversation_id, direction, kind, body, attachment, zalo_msg_id, via, created_at)
            VALUES (c.id, 'in', substr(ev.event_name, 11), txt, p #> '{message,attachments}', mid, 'zalo', ts) ON CONFLICT (zalo_msg_id) DO NOTHING;
            UPDATE web.zalo_conversations SET unread = unread + 1, status = 'open', last_user_at = greatest(coalesce(last_user_at, ts), ts), last_msg_at = ts,
                   last_text = CASE WHEN txt <> '' THEN left(txt, 120) ELSE '[' || substr(ev.event_name, 11) || ']' END WHERE id = c.id;
            -- Lệnh của khách: "#AG 123456" (liên kết), "#AG TAT" / "#AG BAT" (tắt/bật nhận thông báo)
            cmd := substring(upper(txt) FROM '^\s*#?\s*AG[\s:-]*(\d{6}|TAT|TẮT|BAT|BẬT)\s*$');
            IF cmd ~ '^\d{6}$' THEN PERFORM web._cs_link_code(c, cmd, ev.hash, 'code');
            ELSIF cmd IN ('TAT','TẮT','BAT','BẬT') THEN PERFORM web._cs_toggle(c, cmd, ev.hash);
            END IF;

        ELSIF ev.event_name LIKE 'oa_send_%' THEN
            -- Tin nhân viên gửi từ ứng dụng OA (hoặc chính website): ghi vào hội thoại nếu chưa có
            uid := p #>> '{recipient,id}'; mid := p #>> '{message,msg_id}';
            IF mid IS NULL OR NOT EXISTS (SELECT 1 FROM web.zalo_messages WHERE zalo_msg_id = mid) THEN
                c := web._zalo_conv(uid);
                INSERT INTO web.zalo_messages (conversation_id, direction, kind, body, zalo_msg_id, via, status, created_at)
                VALUES (c.id, 'out', substr(ev.event_name, 9), coalesce(p #>> '{message,text}', ''), mid, 'oa_app', 'sent', ts) ON CONFLICT (zalo_msg_id) DO NOTHING;
                UPDATE web.zalo_conversations SET last_msg_at = ts, last_text = left(coalesce(p #>> '{message,text}', '[' || substr(ev.event_name, 9) || ']'), 120) WHERE id = c.id;
            END IF;

        ELSIF ev.event_name IN ('follow','unfollow') THEN
            c := web._zalo_conv(p #>> '{follower,id}');
            UPDATE web.zalo_conversations SET is_follower = ev.event_name = 'follow' WHERE id = c.id;

        ELSIF ev.event_name = 'user_submit_info' THEN
            uid := p #>> '{sender,id}'; c := web._zalo_conv(uid);
            ph := web.zalo_phone(p #>> '{info,phone}');
            UPDATE web.zalo_conversations SET shared_info = p->'info', display_name = coalesce(nullif(p #>> '{info,name}', ''), display_name) WHERE id = c.id;
            -- Số điện thoại khách tự gửi chỉ tạo liên kết "chờ xác nhận", nhân viên phải duyệt
            SELECT count(DISTINCT t.id), min(t.id) INTO cnt, tid FROM public.tenants t
             WHERE t.deleted_at IS NULL AND ph IS NOT NULL AND web.zalo_phone(t.phone) = ph
               AND EXISTS (SELECT 1 FROM public.contracts k WHERE k.tenant_id = t.id AND k.deleted_at IS NULL AND k.status IN ('active','ending_soon'));
            IF cnt = 1 AND NOT EXISTS (SELECT 1 FROM web.zalo_links WHERE tenant_id = tid AND channel = 'zalo' AND status IN ('active','pending')) THEN
                INSERT INTO web.zalo_links (tenant_id, zalo_uid, method, status, note) VALUES (tid, uid, 'submit_info', 'pending', 'Số điện thoại khách tự chia sẻ trùng hồ sơ');
            END IF;
            p := jsonb_set(p, '{info,phone}', to_jsonb(web.zalo_mask(p #>> '{info,phone}')));

        ELSIF ev.event_name = 'widget_interaction_accepted' THEN
            uid := p #>> '{data,user_id}'; c := web._zalo_conv(uid);
            tid := CASE WHEN p #>> '{data,user_external_id}' ~ '^\d{1,18}$' THEN (p #>> '{data,user_external_id}')::bigint END;
            IF tid IS NOT NULL AND EXISTS (SELECT 1 FROM public.tenants WHERE id = tid AND deleted_at IS NULL)
               AND NOT EXISTS (SELECT 1 FROM web.zalo_links WHERE tenant_id = tid AND channel = 'zalo' AND status IN ('active','pending')) THEN
                INSERT INTO web.zalo_links (tenant_id, zalo_uid, method, status, note) VALUES (tid, uid, 'widget', 'pending', 'Khách đồng ý cấp tương tác qua widget');
            END IF;

        ELSIF ev.event_name = 'tg_update' THEN
            p := web._tg_update(p, ev.hash);

        ELSIF ev.event_name IN ('user_received_message','user_seen_message') THEN
            ids := ARRAY(SELECT jsonb_array_elements_text(coalesce(p #> '{message,msg_ids}', '[]')));
            IF p #>> '{message,msg_id}' IS NOT NULL THEN ids := ids || (p #>> '{message,msg_id}'); END IF;
            IF ev.event_name = 'user_received_message' THEN
                UPDATE web.zalo_jobs SET delivered_at = coalesce(CASE WHEN p #>> '{message,delivery_time}' ~ '^\d{12,13}$' THEN to_timestamp((p #>> '{message,delivery_time}')::bigint / 1000.0) END, ts)
                 WHERE delivered_at IS NULL AND (zalo_msg_id = ANY(ids) OR (p #>> '{message,tracking_id}' IS NOT NULL AND tracking_id = p #>> '{message,tracking_id}'));
                IF (ev.payload #>> '{recipient,id}') ~ '^\d{10,12}$' THEN p := jsonb_set(p, '{recipient,id}', to_jsonb(web.zalo_mask(ev.payload #>> '{recipient,id}'))); END IF;
            ELSE
                UPDATE web.zalo_messages SET seen_at = ts WHERE zalo_msg_id = ANY(ids) AND seen_at IS NULL;
            END IF;
        END IF;
        UPDATE web.zalo_events SET processed_at = now(), payload = p, error = NULL WHERE id = ev.id;
        n := n + 1;
      EXCEPTION WHEN OTHERS THEN
        UPDATE web.zalo_events SET processed_at = now(), error = left(SQLERRM, 300) WHERE id = ev.id;
      END;
    END LOOP;
    RETURN n;
END $$;

-- ---------- Website: một điểm vào cho mọi lệnh ----------
-- req = {action, ...}; p_cfg = thông tin không bí mật từ config.local.json (mode, app_id, redirect_uri, auth_url, has_secret)
CREATE OR REPLACE FUNCTION web.zalo(p_uid BIGINT, req JSONB, p_key TEXT, p_cfg JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE a TEXT := req->>'action'; st JSONB; r JSONB; c web.zalo_conversations; n INT; xid BIGINT; v TEXT; tid BIGINT; t public.tenants; ids BIGINT[];
        is_admin BOOLEAN; can_inv BOOLEAN; can_ten BOOLEAN; act TEXT; chn TEXT; bot TEXT; bad TEXT;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE users.id = p_uid AND is_active AND deleted_at IS NULL) THEN RAISE EXCEPTION 'login required' USING ERRCODE = 'AG401'; END IF;
    is_admin := EXISTS (SELECT 1 FROM public.users u JOIN public.roles ro ON ro.id = u.role_id WHERE u.id = p_uid AND ro.slug = 'admin');
    st := web.zalo_settings();
    act := coalesce(st->>'active_channel', 'zalo');                     -- kênh đang hoạt động
    chn := CASE WHEN req->>'channel' IN ('zalo','telegram') THEN req->>'channel' ELSE act END;   -- kênh trang đang xem
    bot := (SELECT kv.v->>'username' FROM web.zalo_kv kv WHERE kv.k = 'tg_bot');

    IF a = 'overview' THEN
        PERFORM web._zalo_need(p_uid, 'view');
        RETURN jsonb_build_object(
            'channel', act,
            'telegram', jsonb_build_object('mode', p_cfg->>'tg_mode', 'configured', coalesce((p_cfg->>'tg_configured')::boolean, false),
                'bot', (SELECT jsonb_build_object('username', kv.v->>'username', 'first_name', kv.v->>'first_name', 'at', kv.at) FROM web.zalo_kv kv WHERE kv.k = 'tg_bot'),
                'poll', (SELECT jsonb_build_object('at', kv.at, 'received', kv.v->'received') FROM web.zalo_kv kv WHERE kv.k = 'tg_poll'),
                'linked', (SELECT count(DISTINCT l.tenant_id) FROM web.zalo_links l WHERE l.status = 'active' AND l.channel = 'telegram')),
            'linked_zalo', (SELECT count(DISTINCT l.tenant_id) FROM web.zalo_links l WHERE l.status = 'active' AND l.channel = 'zalo'),
            'skipped', (SELECT count(*) FROM web.zalo_jobs WHERE status = 'skipped'),
            'mode', p_cfg->>'mode', 'configured', coalesce((p_cfg->>'configured')::boolean, false), 'is_admin', is_admin,
            'app_id', CASE WHEN is_admin THEN web.zalo_mask(p_cfg->>'app_id') END, 'redirect_uri', CASE WHEN is_admin THEN p_cfg->>'redirect_uri' END,
            'account', (SELECT jsonb_build_object('oa_id', web.zalo_mask(oa_id), 'name', name, 'status', status, 'access_expires', access_expires,
                         'refresh_expires', refresh_expires, 'last_error', last_error, 'connected_at', connected_at) FROM web.zalo_account ORDER BY connected_at DESC LIMIT 1),
            'worker', (SELECT jsonb_build_object('at', kv.at, 'info', kv.v) FROM web.zalo_kv kv WHERE kv.k = 'worker'),
            'webhook', (SELECT jsonb_build_object('at', kv.at, 'event', kv.v->>'event') FROM web.zalo_kv kv WHERE kv.k = 'webhook'),
            'alert', (SELECT jsonb_build_object('at', kv.at, 'code', kv.v->>'code', 'message', kv.v->>'message') FROM web.zalo_kv kv WHERE kv.k = 'alert'),
            'settings', st,
            'unread', (SELECT count(*) FROM web.zalo_conversations WHERE unread > 0 AND status = 'open'),
            'drafts', (SELECT count(*) FROM web.zalo_jobs WHERE status = 'draft'),
            'failed', (SELECT count(*) FROM web.zalo_jobs WHERE status = 'failed' AND created_at > now() - interval '30 days'),
            'pending_links', (SELECT count(*) FROM web.zalo_links WHERE status = 'pending'),
            'budget_used', (SELECT coalesce(sum(cost), 0) FROM web.zalo_jobs WHERE status = 'sent' AND sent_at >= date_trunc('month', now())),
            'linked', (SELECT count(DISTINCT tenant_id) FROM web.zalo_links WHERE status = 'active' AND channel = act),
            'active_tenants', (SELECT count(DISTINCT tenant_id) FROM public.contracts WHERE deleted_at IS NULL AND status IN ('active','ending_soon')),
            'templates', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.purpose) FROM web.zalo_templates x),
            'rules', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.purpose) FROM web.zalo_rules x));

    ELSIF a = 'conversations' THEN
        PERFORM web._zalo_need(p_uid, 'view');
        RETURN coalesce((SELECT jsonb_agg(x ORDER BY x.last_msg_at DESC NULLS LAST, x.id DESC) FROM (
            SELECT cc.id, cc.channel, cc.channel <> act AS readonly, cc.display_name, cc.tenant_id, tt.name AS tenant_name, cc.assignee_id, u.name AS assignee_name, cc.labels, cc.status, cc.unread,
                   cc.is_follower, cc.last_user_at, cc.last_msg_at, cc.last_text,
                   CASE WHEN cc.channel = 'telegram' THEN CASE WHEN cc.is_follower IS FALSE THEN 'blocked' ELSE 'tg' END
                        WHEN cc.last_user_at > now() - interval '48 hours' THEN 'free' WHEN cc.last_user_at > now() - interval '7 days' THEN 'cs' ELSE 'closed' END AS win,
                   (SELECT string_agg(e->>'room', ', ') FROM jsonb_array_elements(web.zalo_tenant_rooms(cc.tenant_id)) e) AS rooms
              FROM web.zalo_conversations cc LEFT JOIN public.tenants tt ON tt.id = cc.tenant_id LEFT JOIN public.users u ON u.id = cc.assignee_id
             WHERE (coalesce(req->>'status', 'all') = 'all' OR cc.status = req->>'status')
               AND (coalesce(req->>'channel', 'all') NOT IN ('zalo','telegram') OR cc.channel = req->>'channel')
               AND (NOT coalesce((req->>'unread')::boolean, false) OR cc.unread > 0)
               AND (NOT coalesce((req->>'mine')::boolean, false) OR cc.assignee_id = p_uid)
               AND (coalesce(req->>'q', '') = '' OR cc.display_name ILIKE '%' || (req->>'q') || '%' OR tt.name ILIKE '%' || (req->>'q') || '%' OR cc.last_text ILIKE '%' || (req->>'q') || '%')
             LIMIT 300) x), '[]');

    ELSIF a = 'conversation' THEN
        PERFORM web._zalo_need(p_uid, 'view');
        SELECT * INTO c FROM web.zalo_conversations WHERE zalo_conversations.id = (req->>'id')::bigint;
        IF c.id IS NULL THEN PERFORM web._zalo_err('Không tìm thấy hội thoại'); END IF;
        can_inv := web.can(p_uid, 'invoices', 'view'); can_ten := web.can(p_uid, 'tenants', 'view') OR web.can(p_uid, 'contracts', 'view');
        SELECT * INTO t FROM public.tenants WHERE tenants.id = c.tenant_id;
        RETURN jsonb_build_object(
            'conversation', to_jsonb(c) - 'zalo_uid' - 'bad_codes' - 'bad_codes_at' || jsonb_build_object(
                'readonly', c.channel <> act, 'active_channel', act,
                'window', CASE WHEN c.channel = 'telegram' THEN CASE WHEN c.is_follower IS FALSE THEN 'blocked' ELSE 'tg' END
                               WHEN c.last_user_at > now() - interval '48 hours' THEN 'free' WHEN c.last_user_at > now() - interval '7 days' THEN 'cs' ELSE 'closed' END,
                'assignee_name', (SELECT name FROM public.users WHERE users.id = c.assignee_id)),
            'messages', coalesce((SELECT jsonb_agg(m ORDER BY m.id) FROM (SELECT mm.id, mm.direction, mm.kind, mm.body, mm.attachment, mm.via, mm.status, mm.error, mm.seen_at, mm.created_at,
                    u.name AS sent_by_name FROM web.zalo_messages mm LEFT JOIN public.users u ON u.id = mm.sent_by
                    WHERE mm.conversation_id = c.id ORDER BY mm.id DESC LIMIT 200) m), '[]'),
            'tenant', CASE WHEN t.id IS NOT NULL THEN jsonb_build_object('id', t.id, 'name', t.name, 'phone', web.zalo_mask(t.phone),
                'rooms', CASE WHEN can_ten THEN web.zalo_tenant_rooms(t.id) ELSE '[]' END,
                'link', (SELECT jsonb_build_object('id', l.id, 'status', l.status, 'method', l.method, 'notify', l.notify, 'opt_out_by', l.opt_out_by) FROM web.zalo_links l
                          WHERE l.tenant_id = t.id AND l.channel = c.channel AND l.status <> 'revoked' ORDER BY l.id DESC LIMIT 1),
                'debt', CASE WHEN can_inv THEN (SELECT jsonb_build_object('total', coalesce(sum(i.total - i.paid), 0), 'items', coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'code', i.code,
                        'period', i.month || '/' || i.year, 'due_date', i.due_date, 'remain', i.total - i.paid) ORDER BY i.year, i.month), '[]'))
                    FROM public.invoices i WHERE i.tenant_id = t.id AND i.deleted_at IS NULL AND i.status <> 'cancelled' AND i.paid < i.total) END,
                'issues', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'code', i.code, 'title', i.title, 'status', i.status) ORDER BY i.id DESC), '[]')
                    FROM public.issues i WHERE i.deleted_at IS NULL AND i.status <> 'done' AND web.can(p_uid, 'issues', 'view')
                      AND i.room_id IN (SELECT k.room_id FROM public.contracts k WHERE k.tenant_id = t.id AND k.deleted_at IS NULL AND k.status IN ('active','ending_soon'))))
            END,
            'pending_link', (SELECT jsonb_build_object('id', l.id, 'tenant_id', l.tenant_id, 'tenant_name', tt.name, 'note', l.note) FROM web.zalo_links l JOIN public.tenants tt ON tt.id = l.tenant_id
                              WHERE l.zalo_uid = c.zalo_uid AND l.channel = c.channel AND l.status = 'pending' ORDER BY l.id DESC LIMIT 1),
            'quick_replies', st->'quick_replies',
            'users', (SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name) ORDER BY u.name) FROM public.users u WHERE u.is_active AND u.deleted_at IS NULL AND web.can(u.id, 'zalo', 'view')));

    ELSIF a = 'mark_read' THEN
        PERFORM web._zalo_need(p_uid, 'view');
        UPDATE web.zalo_conversations SET unread = 0 WHERE zalo_conversations.id = (req->>'id')::bigint;
        RETURN '{}';

    ELSIF a = 'reply' THEN
        PERFORM web._zalo_need(p_uid, 'create');
        SELECT * INTO c FROM web.zalo_conversations WHERE zalo_conversations.id = (req->>'id')::bigint FOR UPDATE;
        v := btrim(coalesce(req->>'text', ''));
        IF c.id IS NULL THEN PERFORM web._zalo_err('Không tìm thấy hội thoại'); END IF;
        IF c.channel <> act THEN
            PERFORM web._zalo_err('Kênh ' || CASE c.channel WHEN 'telegram' THEN 'Telegram' ELSE 'Zalo' END || ' đang tắt nên hội thoại này chỉ xem được. Quản trị đổi kênh hoạt động ở trang Kết nối và cài đặt.');
        END IF;
        IF c.channel = 'telegram' THEN
            IF v = '' OR length(v) > 4096 THEN PERFORM web._zalo_err('Nội dung trả lời cần từ 1 đến 4.096 ký tự'); END IF;
            IF c.is_follower IS FALSE THEN PERFORM web._zalo_err('Khách đã chặn bot Telegram nên không gửi được. Hãy liên hệ khách bằng cách khác.'); END IF;
        ELSE
            IF v = '' OR length(v) > 2000 THEN PERFORM web._zalo_err('Nội dung trả lời cần từ 1 đến 2.000 ký tự'); END IF;
            IF c.last_user_at IS NULL OR c.last_user_at < now() - interval '7 days' THEN
                PERFORM web._zalo_err('Khách chưa nhắn cho OA trong 7 ngày qua nên Zalo không cho gửi tin Tư vấn. Dùng tin mẫu (ZBS) hoặc chờ khách nhắn lại.');
            END IF;
        END IF;
        INSERT INTO web.zalo_messages (conversation_id, direction, body, sent_by, via, status) VALUES (c.id, 'out', v, p_uid, 'web', 'queued') RETURNING zalo_messages.id INTO xid;
        INSERT INTO web.zalo_jobs (kind, dedup_key, tenant_id, message_id, channel, recipient, data, status, created_by, approved_by, approved_at)
        VALUES ('reply', 'reply:' || xid, c.tenant_id, xid, CASE WHEN c.channel = 'telegram' THEN 'tg' ELSE 'cs' END, c.zalo_uid, jsonb_build_object('text', v), 'approved', p_uid, p_uid, now());
        UPDATE web.zalo_conversations SET last_msg_at = now(), last_text = left(v, 120), unread = 0,
               assignee_id = coalesce(assignee_id, p_uid) WHERE zalo_conversations.id = c.id;
        RETURN jsonb_build_object('message_id', xid);

    ELSIF a = 'conv_update' THEN
        PERFORM web._zalo_need(p_uid, 'edit');
        UPDATE web.zalo_conversations SET
            assignee_id = CASE WHEN req ? 'assignee_id' THEN nullif(req->>'assignee_id', '')::bigint ELSE assignee_id END,
            labels = CASE WHEN req ? 'labels' THEN ARRAY(SELECT DISTINCT left(btrim(x), 30) FROM jsonb_array_elements_text(req->'labels') x WHERE btrim(x) <> '' LIMIT 10) ELSE labels END,
            status = CASE WHEN req->>'status' IN ('open','closed') THEN req->>'status' ELSE status END
         WHERE zalo_conversations.id = (req->>'id')::bigint;
        RETURN '{}';

    ELSIF a = 'tenant_search' THEN
        PERFORM web._zalo_need(p_uid, 'create');
        v := btrim(coalesce(req->>'q', ''));
        IF length(v) < 2 THEN RETURN '[]'; END IF;
        RETURN coalesce((SELECT jsonb_agg(x) FROM (SELECT tt.id, tt.name, web.zalo_mask(tt.phone) AS phone,
                (SELECT string_agg(e->>'building' || ' ' || (e->>'room'), ', ') FROM jsonb_array_elements(web.zalo_tenant_rooms(tt.id)) e) AS rooms
              FROM public.tenants tt WHERE tt.deleted_at IS NULL AND (tt.name ILIKE '%' || v || '%' OR regexp_replace(coalesce(tt.phone,''), '\D', '', 'g') LIKE '%' || regexp_replace(v, '\D', '', 'g') || '%' AND v ~ '\d{3}')
              ORDER BY tt.name LIMIT 20) x), '[]');

    ELSIF a = 'conv_link' THEN   -- nhân viên ghép hội thoại với hồ sơ khách (có ghi nhật ký)
        PERFORM web._zalo_need(p_uid, 'create');
        SELECT * INTO c FROM web.zalo_conversations WHERE zalo_conversations.id = (req->>'id')::bigint;
        tid := (req->>'tenant_id')::bigint;
        IF c.id IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants WHERE tenants.id = tid AND deleted_at IS NULL) THEN PERFORM web._zalo_err('Không tìm thấy hội thoại hoặc khách thuê'); END IF;
        UPDATE web.zalo_links SET status = 'revoked', revoked_at = now(), revoked_by = p_uid, note = 'Thay bằng liên kết mới' WHERE tenant_id = tid AND channel = c.channel AND status IN ('active','pending');
        INSERT INTO web.zalo_links (tenant_id, zalo_uid, method, status, created_by, approved_by, note, channel) VALUES (tid, c.zalo_uid, 'staff', 'active', p_uid, p_uid, coalesce(req->>'note', ''), c.channel);
        UPDATE web.zalo_conversations SET tenant_id = tid WHERE zalo_conversations.id = c.id;
        INSERT INTO public.audit_logs (user_id, table_name, record_id, action, new_values) VALUES (p_uid, 'zalo_links', tid, 'create', jsonb_build_object('method', 'staff', 'conversation', c.id, 'channel', c.channel));
        RETURN '{}';

    ELSIF a = 'links' THEN
        PERFORM web._zalo_need(p_uid, 'view');
        RETURN coalesce((SELECT jsonb_agg(x ORDER BY x.building, x.room, x.name) FROM (
            SELECT tt.id AS tenant_id, tt.name, web.zalo_mask(tt.phone) AS phone, web.zalo_phone(tt.phone) IS NOT NULL AS phone_ok,
                   (SELECT e->>'building' FROM jsonb_array_elements(web.zalo_tenant_rooms(tt.id)) e LIMIT 1) AS building,
                   (SELECT e->>'building_id' FROM jsonb_array_elements(web.zalo_tenant_rooms(tt.id)) e LIMIT 1) AS building_id,
                   (SELECT string_agg(e->>'room', ', ') FROM jsonb_array_elements(web.zalo_tenant_rooms(tt.id)) e) AS room,
                   l.id AS link_id, l.status, l.method, l.notify, l.opt_out_by, l.note, l.created_at AS linked_at,
                   (SELECT jsonb_build_object('code', CASE WHEN web.can(p_uid, 'zalo', 'create') THEN k.code END, 'expires_at', k.expires_at) FROM web.zalo_link_codes k
                     WHERE k.tenant_id = tt.id AND k.used_at IS NULL AND k.expires_at > now() ORDER BY k.created_at DESC LIMIT 1) AS code
              FROM public.tenants tt LEFT JOIN LATERAL (SELECT * FROM web.zalo_links l WHERE l.tenant_id = tt.id AND l.channel = chn AND l.status <> 'revoked' ORDER BY (l.status = 'active') DESC, l.id DESC LIMIT 1) l ON TRUE
             WHERE tt.deleted_at IS NULL AND (l.id IS NOT NULL OR EXISTS (SELECT 1 FROM public.contracts k WHERE k.tenant_id = tt.id AND k.deleted_at IS NULL AND k.status IN ('active','ending_soon')))
            ) x), '[]');

    ELSIF a = 'link_code' THEN
        PERFORM web._zalo_need(p_uid, 'create');
        tid := (req->>'tenant_id')::bigint;
        IF NOT EXISTS (SELECT 1 FROM public.tenants WHERE tenants.id = tid AND deleted_at IS NULL) THEN PERFORM web._zalo_err('Không tìm thấy khách thuê'); END IF;
        UPDATE web.zalo_link_codes SET expires_at = now() WHERE tenant_id = tid AND used_at IS NULL AND expires_at > now();
        LOOP
            v := lpad(((('x' || encode(web.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
            EXIT WHEN NOT EXISTS (SELECT 1 FROM web.zalo_link_codes WHERE code = v);
        END LOOP;
        INSERT INTO web.zalo_link_codes (code, tenant_id, expires_at, created_by) VALUES (v, tid, now() + interval '7 days', p_uid);
        -- Cùng một mã dùng được cho cả hai kênh. Telegram: link mở bot và tự gửi "/start AG<mã>" (deep link chính thức của Telegram)
        RETURN jsonb_build_object('code', v, 'expires_at', now() + interval '7 days', 'oa_name', st->>'oa_name', 'bot', bot,
                                  'tg_link', CASE WHEN bot IS NOT NULL THEN 'https://t.me/' || bot || '?start=AG' || v END);

    ELSIF a IN ('link_approve','link_revoke','link_notify') THEN
        PERFORM web._zalo_need(p_uid, CASE a WHEN 'link_revoke' THEN 'delete' ELSE 'edit' END);
        xid := (req->>'id')::bigint;
        IF a = 'link_approve' THEN
            SELECT tenant_id INTO tid FROM web.zalo_links WHERE zalo_links.id = xid AND status = 'pending';
            IF tid IS NULL THEN PERFORM web._zalo_err('Liên kết không còn ở trạng thái chờ xác nhận'); END IF;
            SELECT l.channel INTO v FROM web.zalo_links l WHERE l.id = xid;
            UPDATE web.zalo_links SET status = 'revoked', revoked_at = now(), revoked_by = p_uid WHERE tenant_id = tid AND channel = v AND status = 'active';
            UPDATE web.zalo_links SET status = 'active', approved_by = p_uid WHERE zalo_links.id = xid;
            UPDATE web.zalo_conversations cc SET tenant_id = tid FROM web.zalo_links l WHERE l.id = xid AND cc.channel = l.channel AND cc.zalo_uid = l.zalo_uid;
        ELSIF a = 'link_revoke' THEN
            UPDATE web.zalo_links SET status = 'revoked', revoked_at = now(), revoked_by = p_uid WHERE zalo_links.id = xid AND status <> 'revoked' RETURNING tenant_id, channel INTO tid, v;
            UPDATE web.zalo_conversations cc SET tenant_id = NULL WHERE cc.tenant_id = tid AND cc.channel = v
               AND NOT EXISTS (SELECT 1 FROM web.zalo_links l WHERE l.tenant_id = tid AND l.channel = v AND l.status = 'active');
        ELSE
            IF coalesce((req->>'notify')::boolean, false) AND EXISTS (SELECT 1 FROM web.zalo_links WHERE zalo_links.id = xid AND opt_out_by = 'tenant') THEN
                PERFORM web._zalo_err('Khách đã tự tắt thông báo. Chỉ khách bật lại được bằng cách nhắn #AG BAT.');
            END IF;
            IF coalesce((req->>'notify')::boolean, false) AND EXISTS (SELECT 1 FROM web.zalo_links WHERE zalo_links.id = xid AND opt_out_by = 'blocked') THEN
                PERFORM web._zalo_err('Khách đã chặn bot Telegram. Thông báo tự bật lại khi khách mở lại bot.');
            END IF;
            UPDATE web.zalo_links SET notify = (req->>'notify')::boolean, opt_out_at = CASE WHEN (req->>'notify')::boolean THEN NULL ELSE now() END,
                   opt_out_by = CASE WHEN (req->>'notify')::boolean THEN NULL ELSE 'staff' END WHERE zalo_links.id = xid RETURNING tenant_id INTO tid;
        END IF;
        INSERT INTO public.audit_logs (user_id, table_name, record_id, action, new_values) VALUES (p_uid, 'zalo_links', coalesce(tid, xid), CASE WHEN a = 'link_revoke' THEN 'delete' ELSE 'update' END, req - 'action');
        RETURN '{}';

    ELSIF a = 'jobs' THEN
        PERFORM web._zalo_need(p_uid, 'view');
        RETURN jsonb_build_object(
            'rows', coalesce((SELECT jsonb_agg(x ORDER BY x.scheduled_at DESC, x.id DESC) FROM (
                SELECT j.id, j.kind, j.channel, j.status, j.scheduled_at, j.sent_at, j.delivered_at, j.attempts, j.error_code, j.error, j.cost, j.dev,
                       CASE WHEN j.channel = 'zbs_phone' THEN web.zalo_mask(j.recipient) WHEN j.channel = 'tg' THEN CASE WHEN j.recipient = '' THEN '—' ELSE 'Telegram đã liên kết' END
                            ELSE 'Zalo đã liên kết' END AS recipient,
                       j.tenant_id, tt.name AS tenant_name, web.zalo_mask(tt.phone) AS tenant_phone, j.invoice_id, i.code AS invoice_code, CASE WHEN web.can(p_uid, 'invoices', 'view') THEN i.total - i.paid END AS remain,
                       coalesce(b.name, '') AS building, coalesce(rr.code, '') AS room, coalesce(tp.label, j.kind) AS label,
                       CASE WHEN j.channel = 'zbs_uid' THEN coalesce(tp.price_uid, (st->>'price_uid')::numeric) WHEN j.channel = 'zbs_phone' THEN coalesce(tp.price_sdt, (st->>'price_phone')::numeric) ELSE 0 END AS est_cost,
                       -- Nội dung để nhân viên báo trực tiếp cho khách chưa liên kết Telegram
                       CASE WHEN j.status = 'skipped' THEN web.tg_render(j)->>'text' END AS preview
                  FROM web.zalo_jobs j LEFT JOIN public.tenants tt ON tt.id = j.tenant_id LEFT JOIN public.invoices i ON i.id = j.invoice_id
                  LEFT JOIN public.contracts k ON k.id = j.contract_id LEFT JOIN public.issues s ON s.id = j.issue_id
                  LEFT JOIN public.rooms rr ON rr.id = coalesce(i.room_id, k.room_id, s.room_id) LEFT JOIN public.buildings b ON b.id = rr.building_id
                  LEFT JOIN web.zalo_templates tp ON tp.purpose = coalesce(j.data->>'purpose', j.kind)
                 WHERE j.kind <> 'reply' AND (coalesce(req->>'status', 'all') = 'all' OR j.status = req->>'status' OR (req->>'status' = 'approved' AND j.status = 'sending'))
                 LIMIT 1000) x), '[]'),
            'counts', (SELECT jsonb_object_agg(x.s, x.n) FROM (SELECT CASE WHEN status = 'sending' THEN 'approved' ELSE status END s, count(*) n FROM web.zalo_jobs WHERE kind <> 'reply' GROUP BY 1) x));

    ELSIF a IN ('jobs_approve','jobs_cancel','jobs_retry','jobs_manual') THEN
        PERFORM web._zalo_need(p_uid, CASE a WHEN 'jobs_cancel' THEN 'delete' ELSE 'edit' END);
        ids := ARRAY(SELECT jsonb_array_elements_text(coalesce(req->'ids', '[]'))::bigint);
        IF a = 'jobs_approve' THEN
            UPDATE web.zalo_jobs SET status = 'approved', approved_by = p_uid, approved_at = now(), scheduled_at = greatest(scheduled_at, now()) WHERE zalo_jobs.id = ANY(ids) AND status = 'draft';
        ELSIF a = 'jobs_retry' THEN
            -- Telegram "chưa liên kết": thử lại sau khi khách đã liên kết (worker lấy lại người nhận theo liên kết hiện tại)
            IF EXISTS (SELECT 1 FROM web.zalo_jobs WHERE zalo_jobs.id = ANY(ids) AND (channel = 'tg') <> (act = 'telegram') AND kind NOT IN ('reply','test')) THEN
                PERFORM web._zalo_err('Có thông báo thuộc kênh đang tắt. Chỉ gửi lại được thông báo của kênh đang hoạt động.');
            END IF;
            UPDATE web.zalo_jobs SET status = 'approved', approved_by = p_uid, approved_at = now(), next_try_at = NULL, attempts = 0, error = NULL, error_code = NULL
             WHERE zalo_jobs.id = ANY(ids) AND status IN ('failed','skipped') AND kind <> 'reply';
        ELSIF a = 'jobs_manual' THEN
            UPDATE web.zalo_jobs SET status = 'cancelled', error_code = 'MANUAL', error = 'Nhân viên đã báo trực tiếp cho khách'
             WHERE zalo_jobs.id = ANY(ids) AND status IN ('skipped','failed');
        ELSE
            UPDATE web.zalo_jobs SET status = 'cancelled', error = 'Huỷ bởi nhân viên' WHERE zalo_jobs.id = ANY(ids) AND status IN ('draft','approved','failed','skipped');
        END IF;
        GET DIAGNOSTICS n = ROW_COUNT;
        INSERT INTO public.audit_logs (user_id, table_name, record_id, action, new_values) VALUES (p_uid, 'zalo_jobs', 0, 'update', jsonb_build_object('action', a, 'ids', req->'ids', 'count', n));
        RETURN jsonb_build_object('count', n);

    ELSIF a = 'plan_now' THEN
        PERFORM web._zalo_need(p_uid, 'edit');
        IF NOT coalesce((st->>'enabled')::boolean, false) THEN PERFORM web._zalo_err('Thông báo tự động đang tắt. Quản trị bật ở trang Cài đặt Zalo trước.'); END IF;
        RETURN jsonb_build_object('created', web.zalo_w_schedule());

    -- ----- Chỉ quản trị -----
    ELSIF a = 'settings_set' THEN
        PERFORM web._zalo_need(p_uid, 'admin');
        r := (req->'settings') - 'enabled_at';
        IF r ? 'quick_replies' AND jsonb_typeof(r->'quick_replies') <> 'array' THEN PERFORM web._zalo_err('Danh sách trả lời nhanh không hợp lệ'); END IF;
        IF (r->>'send_from')::int NOT BETWEEN 7 AND 21 OR (r->>'send_to')::int NOT BETWEEN 8 AND 22 OR (r->>'send_from')::int >= (r->>'send_to')::int THEN
            PERFORM web._zalo_err('Giờ gửi phải trong khoảng 7:00 – 22:00 (Zalo chặn tin ban đêm)');
        END IF;
        IF (r->>'budget_month')::numeric < 0 THEN PERFORM web._zalo_err('Ngân sách không hợp lệ'); END IF;
        IF r ? 'active_channel' AND r->>'active_channel' NOT IN ('zalo','telegram') THEN PERFORM web._zalo_err('Kênh không hợp lệ'); END IF;
        IF r->>'active_channel' = 'telegram' AND act <> 'telegram' AND NOT coalesce((p_cfg->>'tg_configured')::boolean, false) THEN
            PERFORM web._zalo_err('Chưa nhập bot token Telegram trong server\config.local.json (mục "telegram").');
        END IF;
        IF coalesce((r->>'enabled')::boolean, false) AND NOT coalesce((st->>'enabled')::boolean, false) THEN r := r || jsonb_build_object('enabled_at', now()); END IF;
        n := 0;
        IF r ? 'active_channel' AND r->>'active_channel' <> act THEN
            -- Đổi kênh: thông báo đang chờ của kênh cũ bị huỷ (không để tin cũ tự gửi khi đổi lại sau nhiều ngày).
            -- Hội thoại và liên kết khách của kênh cũ được giữ nguyên.
            UPDATE web.zalo_jobs SET status = 'cancelled', error_code = 'CHANNEL', error = 'Huỷ do đổi kênh CSKH sang ' || CASE r->>'active_channel' WHEN 'telegram' THEN 'Telegram' ELSE 'Zalo' END
             WHERE status IN ('draft','approved','skipped') AND kind NOT IN ('reply','test') AND (channel = 'tg') = (act = 'telegram');
            GET DIAGNOSTICS n = ROW_COUNT;
            -- Thông báo của kỳ hiện tại sẽ được lập lại cho kênh mới (mã chống trùng của các lệnh vừa huỷ được giải phóng)
            UPDATE web.zalo_jobs SET dedup_key = dedup_key || ':ch' || id WHERE status = 'cancelled' AND error_code = 'CHANNEL' AND dedup_key NOT LIKE '%:ch%';
        END IF;
        INSERT INTO web.zalo_kv (k, v) VALUES ('settings', r) ON CONFLICT (k) DO UPDATE SET v = web.zalo_kv.v || excluded.v, at = now();
        INSERT INTO public.audit_logs (user_id, table_name, record_id, action, new_values) VALUES (p_uid, 'zalo_settings', 0, 'update', r || jsonb_build_object('cancelled_jobs', n));
        RETURN web.zalo_settings() || jsonb_build_object('cancelled_jobs', n);

    ELSIF a = 'tg_template_set' THEN
        PERFORM web._zalo_need(p_uid, 'admin');
        v := coalesce(req->>'tg_text', '');
        IF length(v) > 4000 THEN PERFORM web._zalo_err('Nội dung quá dài (tối đa 4.000 ký tự, Telegram giới hạn 4.096 sau khi điền số liệu)'); END IF;
        SELECT string_agg(DISTINCT '{' || mm[1] || '}', ', ') INTO bad FROM regexp_matches(v, '\{([^}]*)\}', 'g') mm
         WHERE mm[1] <> ALL (ARRAY['customer_name','invoice_code','billing_month','total_amount','paid_amount','amount_due','due_date','room_code','building_name','bank_info','contract_code','end_date','issue_code','issue_title']);
        IF bad IS NOT NULL THEN PERFORM web._zalo_err('Biến không có trong danh sách: ' || bad); END IF;
        UPDATE web.zalo_templates SET tg_text = nullif(btrim(v), '') WHERE purpose = req->>'purpose';
        IF NOT FOUND THEN PERFORM web._zalo_err('Không có loại thông báo này'); END IF;
        INSERT INTO public.audit_logs (user_id, table_name, record_id, action, new_values) VALUES (p_uid, 'zalo_templates', 0, 'update', jsonb_build_object('purpose', req->>'purpose', 'tg_text', v));
        RETURN '{}';

    ELSIF a = 'tg_test_send' THEN   -- gửi thử nội dung Telegram tới một hội thoại Telegram (thường là của chính quản trị)
        PERFORM web._zalo_need(p_uid, 'admin');
        SELECT * INTO c FROM web.zalo_conversations WHERE zalo_conversations.id = (req->>'conversation_id')::bigint AND channel = 'telegram';
        IF c.id IS NULL THEN PERFORM web._zalo_err('Chọn một hội thoại Telegram (mở bot và nhắn /start trước)'); END IF;
        IF NOT EXISTS (SELECT 1 FROM web.zalo_templates WHERE purpose = req->>'purpose' AND coalesce(tg_text, '') <> '') THEN PERFORM web._zalo_err('Loại thông báo này chưa có nội dung Telegram'); END IF;
        INSERT INTO web.zalo_jobs (kind, dedup_key, channel, recipient, data, status, created_by, approved_by, approved_at)
        VALUES ('test', 'test:' || gen_random_uuid(), 'tg', c.zalo_uid, jsonb_build_object('purpose', req->>'purpose', 'vars', coalesce(req->'vars', '{}')), 'approved', p_uid, p_uid, now())
        RETURNING zalo_jobs.id INTO xid;
        RETURN jsonb_build_object('job_id', xid);

    ELSIF a = 'template_set' THEN
        PERFORM web._zalo_need(p_uid, 'admin');
        IF jsonb_typeof(req->'params') IS DISTINCT FROM 'object' THEN PERFORM web._zalo_err('Bảng tham số không hợp lệ'); END IF;
        UPDATE web.zalo_templates SET template_id = nullif(btrim(req->>'template_id'), ''), params = req->'params', uid_ok = coalesce((req->>'uid_ok')::boolean, false),
               status = CASE WHEN template_id IS DISTINCT FROM nullif(btrim(req->>'template_id'), '') THEN 'UNKNOWN' ELSE status END
         WHERE purpose = req->>'purpose';
        INSERT INTO web.zalo_kv (k, v) VALUES ('tpl_check', '{}') ON CONFLICT (k) DO UPDATE SET at = now();
        RETURN '{}';

    ELSIF a = 'template_check' THEN
        PERFORM web._zalo_need(p_uid, 'admin');
        INSERT INTO web.zalo_kv (k, v) VALUES ('tpl_check', '{}') ON CONFLICT (k) DO UPDATE SET at = now();
        RETURN '{}';

    ELSIF a = 'rule_set' THEN
        PERFORM web._zalo_need(p_uid, 'admin');
        UPDATE web.zalo_rules SET enabled = coalesce((req->>'enabled')::boolean, enabled), approval = coalesce((req->>'approval')::boolean, approval),
               offset_days = coalesce((req->>'offset_days')::int, offset_days), min_gap_days = greatest(coalesce((req->>'min_gap_days')::int, min_gap_days), 0),
               max_times = least(greatest(coalesce((req->>'max_times')::int, max_times), 1), 5)
         WHERE purpose = req->>'purpose';
        RETURN '{}';

    ELSIF a = 'oauth_start' THEN
        PERFORM web._zalo_need(p_uid, 'admin');
        IF NOT coalesce((p_cfg->>'configured')::boolean, false) THEN PERFORM web._zalo_err('Chưa nhập App ID và khoá bí mật trong server\config.local.json (mục "zalo")'); END IF;
        v := (SELECT string_agg(substr('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', 1 + get_byte(b, i) % 62, 1), '')
                FROM (SELECT web.gen_random_bytes(43) b) x, generate_series(0, 42) i);
        r := jsonb_build_object('state', encode(web.gen_random_bytes(16), 'hex'));
        INSERT INTO web.zalo_oauth_state (state, verifier_enc, created_by) VALUES (r->>'state', web.pgp_sym_encrypt(v, p_key), p_uid);
        RETURN jsonb_build_object('url', (p_cfg->>'auth_url') || '?app_id=' || web._urlenc(p_cfg->>'app_id') || '&redirect_uri=' || web._urlenc(p_cfg->>'redirect_uri')
            || '&code_challenge=' || translate(rtrim(encode(web.digest(v, 'sha256'), 'base64'), '='), '+/', '-_') || '&state=' || (r->>'state'));

    ELSIF a = 'disconnect' THEN
        PERFORM web._zalo_need(p_uid, 'admin');
        UPDATE web.zalo_account SET access_enc = NULL, refresh_enc = NULL, status = 'disconnected', updated_at = now(), last_error = 'Ngắt kết nối bởi quản trị';
        INSERT INTO public.audit_logs (user_id, table_name, record_id, action) VALUES (p_uid, 'zalo_account', 0, 'delete');
        RETURN '{}';

    ELSIF a = 'test_send' THEN   -- gửi thử chế độ development: Zalo chỉ cho gửi tới quản trị viên ứng dụng/OA, không tính phí
        PERFORM web._zalo_need(p_uid, 'admin');
        v := web.zalo_phone(req->>'phone');
        IF v IS NULL THEN PERFORM web._zalo_err('Số điện thoại không hợp lệ'); END IF;
        IF NOT EXISTS (SELECT 1 FROM web.zalo_templates WHERE purpose = req->>'purpose' AND template_id IS NOT NULL) THEN PERFORM web._zalo_err('Mẫu này chưa có mã mẫu (template_id)'); END IF;
        INSERT INTO web.zalo_jobs (kind, dedup_key, channel, recipient, data, dev, status, created_by, approved_by, approved_at, tenant_id)
        VALUES ('test', 'test:' || gen_random_uuid(), 'zbs_phone', v, jsonb_build_object('purpose', req->>'purpose', 'vars', coalesce(req->'vars', '{}')), true, 'approved', p_uid, p_uid, now(), NULL)
        RETURNING zalo_jobs.id INTO xid;
        RETURN jsonb_build_object('job_id', xid);

    ELSIF a = 'logs' THEN
        PERFORM web._zalo_need(p_uid, 'admin');
        RETURN jsonb_build_object(
            'api', coalesce((SELECT jsonb_agg(x ORDER BY x.id DESC) FROM (SELECT id, at, endpoint, http, error, message, ms, job_id FROM web.zalo_api_log ORDER BY id DESC LIMIT 200) x), '[]'),
            'events', coalesce((SELECT jsonb_agg(x ORDER BY x.id DESC) FROM (SELECT id, event_name, received_at, processed_at, error FROM web.zalo_events ORDER BY id DESC LIMIT 100) x), '[]'));

    ELSIF a = 'job_status' THEN
        PERFORM web._zalo_need(p_uid, 'view');
        RETURN (SELECT jsonb_build_object('status', status, 'error_code', error_code, 'error', error, 'sent_at', sent_at, 'delivered_at', delivered_at) FROM web.zalo_jobs WHERE zalo_jobs.id = (req->>'id')::bigint);
    END IF;
    RAISE EXCEPTION 'unknown action %', a USING ERRCODE = 'AG400';
END $$;

COMMIT;
