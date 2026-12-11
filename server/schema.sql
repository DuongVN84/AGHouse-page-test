-- ============================================================
-- AG^House.vn — lớp kết nối website ↔ PostgreSQL (schema "web")
-- Chạy bởi server/server.ps1 mỗi lần khởi động (chạy lại nhiều lần OK).
-- KHÔNG đổi cấu trúc 26 bảng trong schema public. Gỡ bỏ: DROP SCHEMA web CASCADE;
--   web.snapshot(uid)         toàn bộ dữ liệu theo đúng dạng website dùng + mã phiên bản (rev)
--   web.commit(uid, req, key) ghi các thay đổi trong 1 transaction (kiểm tra rev + phân quyền + audit)
--   web.login(req)            kiểm tra mật khẩu bcrypt
-- ============================================================
\set ON_ERROR_STOP on
SET client_min_messages = warning;
BEGIN;
SELECT pg_advisory_xact_lock(7234001);
CREATE SCHEMA IF NOT EXISTS web;
CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA web;

-- Trường website cần nhưng 26 bảng chưa có cột (kết quả kiểm tra hoá đơn, tên người xử lý sự cố)
CREATE TABLE IF NOT EXISTS web.extras (
    table_name TEXT   NOT NULL,
    record_id  BIGINT NOT NULL,
    data       JSONB  NOT NULL DEFAULT '{}',
    PRIMARY KEY (table_name, record_id)
);

-- Contract drafts and deposit contracts (kept apart from public.contracts, which is billed monthly)
CREATE TABLE IF NOT EXISTS web.contract_docs (
    id             BIGSERIAL PRIMARY KEY,
    kind           TEXT NOT NULL CHECK (kind IN ('draft','deposit')),
    status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','converted','cancelled')),
    code           TEXT NOT NULL DEFAULT '',
    data           JSONB NOT NULL DEFAULT '{}',
    cccd_encrypted BYTEA,
    created_by     BIGINT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Receipt photo of an income/expense entry (JPEG). Kept out of the snapshot; read one at a time through web.secret('receipt').
CREATE TABLE IF NOT EXISTS web.finance_photos (
    entry_id   BIGINT PRIMARY KEY REFERENCES public.finance_entries(id) ON DELETE CASCADE,
    data       BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Business analytics inputs (targets, building profile, budget, marketing, survey, market data, action plan, scenario).
-- KPIs are never stored: assets/analytics.js computes them from invoices, contracts and finance_entries.
CREATE TABLE IF NOT EXISTS web.bi_records (
    id          BIGSERIAL PRIMARY KEY,
    kind        TEXT NOT NULL CHECK (kind IN ('config','profile','budget','marketing','survey','market','action','scenario')),
    building_id BIGINT REFERENCES public.buildings(id) ON DELETE CASCADE,
    data        JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(data) = 'object' AND length(data::text) < 40000),
    created_by  BIGINT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.permissions (module, action, name, description)
SELECT 'analytics', a, initcap(a) || ' analytics', 'Quyền ' || a || ' trên analytics' FROM unnest(ARRAY['view','create','edit','delete','export']) a ON CONFLICT (module, action) DO NOTHING;

-- Own permissions of one user ('module:action'). A row here replaces the permissions of the user's role.
CREATE TABLE IF NOT EXISTS web.user_permissions (
    user_id BIGINT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    perms   TEXT[] NOT NULL DEFAULT '{}'
);

CREATE OR REPLACE FUNCTION web.can(p_uid BIGINT, p_module TEXT, p_action TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM public.users u JOIN public.roles r ON r.id = u.role_id LEFT JOIN web.user_permissions x ON x.user_id = u.id
        WHERE u.id = p_uid AND u.is_active AND u.deleted_at IS NULL AND CASE
            WHEN r.slug = 'admin' THEN TRUE
            WHEN x.user_id IS NOT NULL THEN p_module || ':' || p_action = ANY(x.perms)
            ELSE EXISTS (SELECT 1 FROM public.role_permissions rp JOIN public.permissions p ON p.id = rp.permission_id
                          WHERE rp.role_id = r.id AND p.module = p_module AND p.action = p_action) END)
$$;

CREATE OR REPLACE FUNCTION web.rows(q TEXT) RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE j JSONB;
BEGIN
    EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id), ''[]'') FROM (%s) x', q) INTO j;
    RETURN j;
END $$;

-- ---------- Đọc ----------
CREATE OR REPLACE FUNCTION web.state() RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE s JSONB := '{}';
BEGIN
    s := jsonb_build_object(
    'users', web.rows('SELECT u.id, u.name, u.email, u.phone, u.role_id, u.is_active, u.last_login_at, x.perms FROM public.users u LEFT JOIN web.user_permissions x ON x.user_id = u.id WHERE u.deleted_at IS NULL'),
    'roles', web.rows($q$SELECT r.id, r.name, r.slug, r.description, r.is_system, r.scope_type, r.level,
            (SELECT coalesce(jsonb_agg(p.module || ':' || p.action ORDER BY p.id), '[]')
               FROM public.role_permissions rp JOIN public.permissions p ON p.id = rp.permission_id WHERE rp.role_id = r.id) AS perms
            FROM public.roles r$q$),
    'permissions', web.rows('SELECT id, module, action, name FROM public.permissions'),
    'owners', web.rows($q$SELECT o.id, o.name, o.phone, o.email, o.address, o.bank_name, o.bank_holder,
            o.cccd_encrypted IS NOT NULL AS has_cccd, ex.data->>'cccd_date' AS cccd_date, ex.data->>'cccd_place' AS cccd_place
            FROM public.owners o LEFT JOIN web.extras ex ON ex.table_name = 'owners' AND ex.record_id = o.id WHERE o.deleted_at IS NULL$q$),
    'contract_docs', web.rows('SELECT id, kind, status, code, data, created_at FROM web.contract_docs'),
    'buildings', web.rows($q$SELECT b.id, b.code, b.name, concat_ws(', ', b.address, nullif(b.ward,''), nullif(b.district,'')) AS address,
            b.owner_id, b.floors, b.room_numbering, b.default_area, b.default_price, b.status, b.created_at,
            p.elec_price, p.water_mode,
            CASE WHEN p.water_mode = 'meter' THEN p.water_price_per_m3 ELSE p.water_price_per_person END AS water_price,
            p.service_fee_default AS service_fee, b.config->'vehicle_fee' AS vehicle_fee,
            b.config->'payment_day' AS payment_day, coalesce(b.config->>'bank_info','') AS bank_info, b.config->'receipt' AS receipt
            FROM public.buildings b LEFT JOIN LATERAL (
                SELECT * FROM public.utility_prices u WHERE u.building_id = b.id AND u.effective_from <= current_date
                   AND (u.effective_to IS NULL OR u.effective_to >= current_date) ORDER BY u.effective_from DESC LIMIT 1) p ON TRUE
            WHERE b.deleted_at IS NULL$q$),
    -- Phí dịch vụ / phí xe riêng của phòng nằm ở web.extras (null = theo toà)
    'rooms', web.rows($q$SELECT r.id, r.building_id, r.code, r.floor, r.type, r.area, r.base_price, r.status, r.current_contract_id, r.max_tenants, r.created_at,
            ex.data->'service_fee' AS service_fee, ex.data->'vehicle_fee' AS vehicle_fee
            FROM public.rooms r LEFT JOIN web.extras ex ON ex.table_name = 'rooms' AND ex.record_id = r.id WHERE r.deleted_at IS NULL$q$),
    'tenants', web.rows($q$SELECT t.id, t.name, t.phone, t.email, t.gender, t.dob, t.hometown, t.current_address, t.is_foreigner, t.passport_no, t.visa_type, t.visa_expire, t.emergency_contact, t.emergency_phone,
            c.tenant_id IS NOT NULL AS has_cccd, c.issued_date AS cccd_date, c.issued_place AS cccd_place, t.created_at
            FROM public.tenants t LEFT JOIN public.tenant_cccds c ON c.tenant_id = t.id WHERE t.deleted_at IS NULL$q$),
    -- "ending_soon" do website tự tính theo ngày → coi là active
    'contracts', web.rows($q$SELECT c.id, c.code, c.room_id, c.tenant_id, c.owner_id,
            CASE WHEN ex.data ? 'start_raw' THEN ex.data->>'start_raw' ELSE c.start_date::text END AS start_date,
            CASE WHEN ex.data ? 'start_raw' THEN ex.data->>'end_raw' ELSE c.end_date::text END AS end_date, c.duration_months, c.rent, c.deposit, c.payment_day,
            c.num_tenants, c.service_fee, CASE c.status WHEN 'ending_soon' THEN 'active' ELSE c.status END AS status,
            c.signed_at::date AS signed_date, c.note, x.handover_date, x.furniture, x.cleaning_fee, x.initial_elec, x.initial_water, c.created_at
            FROM public.contracts c LEFT JOIN web.extras ex ON ex.table_name = 'contracts' AND ex.record_id = c.id
            LEFT JOIN LATERAL jsonb_to_record(ex.data) AS x(handover_date text, furniture text, cleaning_fee numeric, initial_elec numeric, initial_water numeric) ON TRUE
            WHERE c.deleted_at IS NULL$q$),
    'vehicles', web.rows($q$SELECT id, tenant_id, contract_id, vehicle_type, plate_number, brand, color, monthly_fee, active_from,
            CASE WHEN active_to < current_date THEN 'inactive' ELSE 'active' END AS status, created_at FROM public.vehicles$q$)
    );
    s := s || jsonb_build_object(
    'tamtru_records', web.rows('SELECT id, tenant_id, contract_id, status, submitted_by, submission_method, note, submitted_at, confirmed_at, expires_at, created_at FROM public.tamtru_records'),
    -- DB: subtotal_service gồm cả gửi xe; chi tiết nằm ở invoice_items
    'invoices', web.rows($q$SELECT i.id, i.code, i.type, i.contract_id, i.room_id, i.tenant_id, i.building_id, i.month, i.year,
            i.subtotal_rent, i.subtotal_elec, i.subtotal_water, i.subtotal_service - v.amt AS subtotal_service, v.amt AS subtotal_vehicle,
            i.subtotal_other, i.discount, i.total, i.paid, i.status, i.due_date, i.created_at,
            v.qty AS vehicle_count, CASE WHEN v.qty > 0 THEN round(v.amt / v.qty) END AS vehicle_unit,
            e.quantity AS elec_used, e.unit_price AS elec_price, w.quantity AS num_persons, o.description AS other_note,
            x.reviewed_at, x.reviewed_by, x.reviewed_by_id, x.review_result, x.review_note, x.review_total, x.image_file, x.image_saved_at, x.sent_at,
            x.edited_at, x.edited_by, x.edit_log
            FROM public.invoices i
            CROSS JOIN LATERAL (SELECT coalesce(sum(amount),0) AS amt, coalesce(sum(quantity),0)::int AS qty
                                  FROM public.invoice_items WHERE invoice_id = i.id AND item_type = 'vehicle') v
            LEFT JOIN LATERAL (SELECT quantity, unit_price FROM public.invoice_items WHERE invoice_id = i.id AND item_type = 'elec' AND unit = 'kWh' ORDER BY id LIMIT 1) e ON TRUE
            LEFT JOIN LATERAL (SELECT quantity::int AS quantity FROM public.invoice_items WHERE invoice_id = i.id AND item_type = 'water' AND unit = 'người' ORDER BY id LIMIT 1) w ON TRUE
            LEFT JOIN LATERAL (SELECT description FROM public.invoice_items WHERE invoice_id = i.id AND item_type = 'other' ORDER BY id LIMIT 1) o ON TRUE
            LEFT JOIN web.extras ex ON ex.table_name = 'invoices' AND ex.record_id = i.id
            LEFT JOIN LATERAL jsonb_to_record(ex.data) AS x(reviewed_at text, reviewed_by text, reviewed_by_id bigint, review_result text,
                 review_note text, review_total numeric, image_file text, image_saved_at text, sent_at text,
                 edited_at text, edited_by text, edit_log jsonb) ON TRUE
            WHERE i.deleted_at IS NULL$q$),
    'utility_readings', web.rows('SELECT id, room_id, month, year, elec_start, elec_end, water_start, water_end, num_persons FROM public.utility_readings'),
    'issues', web.rows($q$SELECT i.id, i.code, i.building_id, i.room_id, i.title, i.description, i.priority,
            CASE WHEN i.status IN ('assigned','doing') THEN 'in_progress' ELSE i.status END AS status,
            coalesce(ex.data->>'assignee', u.name, '') AS assignee, i.cost, i.created_at
            FROM public.issues i LEFT JOIN public.users u ON u.id = i.assigned_to
            LEFT JOIN web.extras ex ON ex.table_name = 'issues' AND ex.record_id = i.id WHERE i.deleted_at IS NULL$q$),
    'finance_entries', web.rows($q$SELECT f.id, f.entry_type AS type, f.building_id, f.category, f.amount, f.occurred_date AS date,
            CASE f.payment_method WHEN 'bank' THEN 'transfer' ELSE f.payment_method END AS method, f.description AS title,
            coalesce(ex.data->>'note', '') AS note, coalesce(ex.data->>'payer', '') AS payer, coalesce(ex.data->>'period', to_char(f.occurred_date, 'YYYY-MM')) AS period,
            EXISTS (SELECT 1 FROM web.finance_photos p WHERE p.entry_id = f.id) AS has_photo, u.name AS recorded_by, f.created_at
            FROM public.finance_entries f LEFT JOIN public.users u ON u.id = f.recorded_by
            LEFT JOIN web.extras ex ON ex.table_name = 'finance_entries' AND ex.record_id = f.id WHERE f.deleted_at IS NULL$q$),
    'bi_records', web.rows('SELECT id, kind, building_id, data, created_at FROM web.bi_records'),
    'settings', (SELECT jsonb_build_object('brand_name','AG^House.vn','default_elec_price',3500,'water_mode','per_person',
            'default_water_price_person',100000,'default_water_price_m3',18000,'invoice_due_day',5,'reminder_days','7, 14, 30',
            'late_fee_pct',0,'require_2fa_admin',false,'session_timeout_min',30,'bank_linked',false)
         || coalesce(jsonb_object_agg(CASE key WHEN 'invoice_due_days' THEN 'invoice_due_day' ELSE key END,
              CASE WHEN key = 'reminder_days' THEN to_jsonb(replace(btrim(value,'[] '), ',', ', '))
                   WHEN type IN ('integer','boolean','json') AND value <> '' THEN value::jsonb ELSE to_jsonb(value) END), '{}')
         FROM public.settings),
    'import_report', (SELECT data FROM web.extras WHERE table_name = 'import_report' AND record_id = 0)
    );
    RETURN s;
END $$;

-- What a user receives. A collection is sent only if the user can view at least one module that needs it
-- (invoices need vehicles and readings to compute the fees, so those lists are wider than the module's own name).
CREATE OR REPLACE FUNCTION web.snapshot(p_uid BIGINT) RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE s JSONB; h TEXT; v JSONB; k TEXT; mods TEXT[];
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_uid AND is_active AND deleted_at IS NULL) THEN
        RAISE EXCEPTION 'login required' USING ERRCODE = 'AG401';
    END IF;
    s := web.state(); h := md5(s::text);   -- rev is always of the full state, as web.commit() checks it
    FOR k, mods IN SELECT * FROM (VALUES
        ('bi_records',       ARRAY['analytics']),
        ('finance_entries',  ARRAY['finance','analytics']),
        ('issues',           ARRAY['issues']),
        ('contract_docs',    ARRAY['contracts','finance']),
        ('utility_readings', ARRAY['utilities','invoices','finance','analytics']),
        ('invoices',         ARRAY['invoices','finance','tenants','dashboard','analytics']),
        ('vehicles',         ARRAY['vehicles','invoices','tenants','contracts']),
        ('tamtru_records',   ARRAY['tamtru','tenants','contracts','dashboard']),
        ('tenants',          ARRAY['tenants','contracts','tamtru','invoices','vehicles','buildings','dashboard']),
        ('contracts',        ARRAY['tenants','contracts','tamtru','invoices','vehicles','buildings','dashboard','finance','analytics']),
        ('import_report',    ARRAY['settings'])) x(a, b) LOOP
        IF NOT EXISTS (SELECT 1 FROM unnest(mods) m WHERE web.can(p_uid, m, 'view')) THEN
            s := s || jsonb_build_object(k, CASE WHEN k = 'import_report' THEN NULL ELSE '[]'::jsonb END);
        END IF;
    END LOOP;
    IF NOT web.can(p_uid, 'permissions', 'view') THEN
        SELECT jsonb_agg(u) INTO v FROM jsonb_array_elements(s->'users') u WHERE (u->>'id')::bigint = p_uid;
        s := s || jsonb_build_object('users', v);
    END IF;
    RETURN jsonb_build_object('user_id', p_uid, 'rev', h, 'state', s);
END $$;

-- ---------- Đăng nhập ----------
CREATE OR REPLACE FUNCTION web.hash_password(p TEXT) RETURNS TEXT LANGUAGE sql AS
$$ SELECT regexp_replace(web.crypt(p, web.gen_salt('bf', 12)), '^\$2a\$', '$2y$') $$;

-- A password typed straight into users.password_hash (DBeaver) is plain text: replace it with its hash.
-- Values that start with "$" (any hash) or are shorter than 8 characters (e.g. "!" to block login) are left alone.
CREATE OR REPLACE FUNCTION web.hash_plain_passwords() RETURNS VOID LANGUAGE sql AS
$$ UPDATE public.users SET password_hash = web.hash_password(password_hash) WHERE password_hash !~ '^\$' AND length(password_hash) >= 8 $$;
DO $$ BEGIN PERFORM web.hash_plain_passwords(); END $$;

CREATE OR REPLACE FUNCTION web.login(req JSONB) RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE u public.users; h TEXT;
BEGIN
    PERFORM web.hash_plain_passwords();
    SELECT * INTO u FROM public.users WHERE lower(email) = lower(req->>'email') AND is_active AND deleted_at IS NULL;
    IF u.id IS NULL OR coalesce(req->>'password','') = '' THEN RETURN NULL; END IF;
    h := regexp_replace(u.password_hash, '^\$2y\$', '$2a$');   -- Laravel ghi $2y$, pgcrypto đọc $2a$ (cùng thuật toán)
    IF h !~ '^\$2[abx]\$' OR web.crypt(req->>'password', h) <> h THEN RETURN NULL; END IF;
    UPDATE public.users SET last_login_at = now() WHERE id = u.id;
    INSERT INTO public.audit_logs (user_id, table_name, record_id, action) VALUES (u.id, 'users', u.id, 'login');
    RETURN u.id;
END $$;

-- Decrypts ID numbers / bank accounts one record at a time, only for roles allowed to edit contracts
CREATE OR REPLACE FUNCTION web.secret(p_uid BIGINT, p_kind TEXT, p_id BIGINT, p_key TEXT) RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
BEGIN
    IF p_kind = 'receipt' THEN
        RETURN coalesce((SELECT jsonb_build_object('photo', 'data:image/jpeg;base64,' || replace(encode(p.data, 'base64'), E'\n', ''))
            FROM web.finance_photos p JOIN public.finance_entries f ON f.id = p.entry_id WHERE f.id = p_id AND f.deleted_at IS NULL AND web.can(p_uid, 'finance', 'view')), '{}');
    END IF;
    IF NOT web.can(p_uid, 'contracts', 'edit') THEN RETURN '{}'; END IF;
    RETURN coalesce(CASE p_kind
        WHEN 'tenant' THEN (SELECT jsonb_build_object('cccd', web.pgp_sym_decrypt(cccd_encrypted, p_key)) FROM public.tenant_cccds WHERE tenant_id = p_id)
        WHEN 'doc'    THEN (SELECT jsonb_build_object('cccd', web.pgp_sym_decrypt(cccd_encrypted, p_key)) FROM web.contract_docs WHERE id = p_id AND cccd_encrypted IS NOT NULL)
        WHEN 'owner'  THEN (SELECT jsonb_build_object('cccd', coalesce(web.pgp_sym_decrypt(cccd_encrypted, p_key), ''), 'bank_account', coalesce(web.pgp_sym_decrypt(bank_account_encrypted, p_key), '')) FROM public.owners WHERE id = p_id)
    END, '{}');
END $$;

-- ---------- Ghi ----------
CREATE OR REPLACE FUNCTION web._insert(tbl TEXT, p_id BIGINT, d JSONB, cols TEXT[]) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE c TEXT[] := ARRAY(SELECT x FROM unnest(cols) x WHERE d ? x AND jsonb_typeof(d->x) <> 'null');
BEGIN
    EXECUTE format('INSERT INTO public.%I (id, %s) SELECT $1, %s FROM jsonb_populate_record(NULL::public.%I, $2) r', tbl,
        (SELECT string_agg(quote_ident(x), ', ') FROM unnest(c) x), (SELECT string_agg('r.' || quote_ident(x), ', ') FROM unnest(c) x), tbl) USING p_id, d;
END $$;

CREATE OR REPLACE FUNCTION web._update(tbl TEXT, p_id BIGINT, d JSONB, cols TEXT[]) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE c TEXT[] := ARRAY(SELECT x FROM unnest(cols) x WHERE d ? x);
BEGIN
    IF cardinality(c) = 0 THEN RETURN; END IF;
    EXECUTE format('UPDATE public.%I t SET (%s) = (SELECT %s FROM jsonb_populate_record(t, $2) r) WHERE t.id = $1', tbl,
        (SELECT string_agg(quote_ident(x), ', ') FROM unnest(c) x), (SELECT string_agg('r.' || quote_ident(x), ', ') FROM unnest(c) x)) USING p_id, d;
END $$;

CREATE OR REPLACE FUNCTION web._extras(tbl TEXT, p_id BIGINT, d JSONB, keys TEXT[]) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE x JSONB := (SELECT jsonb_object_agg(key, value) FROM jsonb_each(d) WHERE key = ANY(keys));
BEGIN
    IF x IS NULL THEN RETURN; END IF;
    INSERT INTO web.extras VALUES (tbl, p_id, x)
    ON CONFLICT (table_name, record_id) DO UPDATE SET data = web.extras.data || excluded.data;
END $$;

CREATE OR REPLACE FUNCTION web._price(p_building BIGINT, d JSONB) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE o public.utility_prices; m TEXT; p NUMERIC;
BEGIN
    IF NOT d ?| ARRAY['elec_price','water_mode','water_price','service_fee'] THEN RETURN; END IF;
    SELECT * INTO o FROM public.utility_prices WHERE building_id = p_building AND effective_from <= current_date
       AND (effective_to IS NULL OR effective_to >= current_date) ORDER BY effective_from DESC LIMIT 1;
    m := coalesce(d->>'water_mode', o.water_mode, 'person');
    p := CASE WHEN d ? 'water_price' THEN (d->>'water_price')::numeric
              WHEN m = 'meter' THEN o.water_price_per_m3 ELSE o.water_price_per_person END;
    -- Giữ lịch sử giá: đóng giá cũ, mở giá mới từ hôm nay
    UPDATE public.utility_prices SET effective_to = current_date - 1
     WHERE building_id = p_building AND effective_from < current_date AND (effective_to IS NULL OR effective_to >= current_date);
    INSERT INTO public.utility_prices (building_id, elec_price, water_mode, water_price_per_person, water_price_per_m3, service_fee_default, effective_from)
    VALUES (p_building, CASE WHEN d ? 'elec_price' THEN (d->>'elec_price')::numeric ELSE coalesce(o.elec_price, 3500) END, m,
            CASE WHEN m = 'person' THEN p ELSE o.water_price_per_person END, CASE WHEN m = 'meter' THEN p ELSE o.water_price_per_m3 END,
            CASE WHEN d ? 'service_fee' THEN (d->>'service_fee')::numeric ELSE coalesce(o.service_fee_default, 0) END, current_date)
    ON CONFLICT (building_id, effective_from) DO UPDATE SET elec_price = excluded.elec_price, water_mode = excluded.water_mode,
        water_price_per_person = excluded.water_price_per_person, water_price_per_m3 = excluded.water_price_per_m3,
        service_fee_default = excluded.service_fee_default, effective_to = NULL;
END $$;

-- Dòng chi tiết của hoá đơn (invoice_items) từ dữ liệu website. Dùng khi tạo hoá đơn và khi sửa hoá đơn.
CREATE OR REPLACE FUNCTION web._invoice_items(p_id BIGINT, d JSONB) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO public.invoice_items (invoice_id, item_type, description, quantity, unit, unit_price, amount)
    SELECT p_id, t, ds, q, u, CASE WHEN q <> 0 THEN round(a / q, 2) WHEN t = 'elec' THEN coalesce((d->>'elec_price')::numeric, 0) ELSE 0 END, coalesce(a, 0) FROM (VALUES
        ('rent', 'Tiền phòng tháng ' || (d->>'month') || '/' || (d->>'year'), 1::numeric, 'tháng', (d->>'subtotal_rent')::numeric),
        ('elec', 'Tiền điện', coalesce((d->>'elec_used')::numeric, 0), 'kWh', (d->>'subtotal_elec')::numeric),
        ('water', 'Tiền nước', CASE WHEN (d->>'water_used')::numeric > 0 THEN (d->>'water_used')::numeric ELSE coalesce((d->>'num_persons')::numeric, 1) END,
                  CASE WHEN (d->>'water_used')::numeric > 0 THEN 'm³' ELSE 'người' END, (d->>'subtotal_water')::numeric),
        ('service', 'Phí dịch vụ', 1, 'tháng', (d->>'subtotal_service')::numeric),
        ('vehicle', 'Phí gửi xe', greatest(coalesce((d->>'vehicle_count')::numeric, 1), CASE WHEN d->'imported' = 'true' THEN 0 ELSE 1 END), 'xe', (d->>'subtotal_vehicle')::numeric),
        ('other', coalesce(nullif(d->>'other_note',''), CASE WHEN d->'imported' = 'true' THEN '' ELSE 'Khác' END), 1, '', (d->>'subtotal_other')::numeric)
    ) x(t, ds, q, u, a) WHERE coalesce(a, 0) <> 0 OR (d->'imported' = 'true' AND CASE t WHEN 'water' THEN q > 0 WHEN 'elec' THEN d->>'elec_used' IS NOT NULL WHEN 'other' THEN ds <> '' END);
END $$;

-- Sửa hoá đơn: website chỉ gửi các khoản đã đổi. Ghép với dữ liệu đang có (cùng cách đọc như web.state),
-- cập nhật các cột tiền của public.invoices (subtotal_service gồm cả gửi xe) và tạo lại dòng chi tiết.
CREATE OR REPLACE FUNCTION web._invoice_amounts(p_id BIGINT, d JSONB) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE cur JSONB; mg JSONB;
BEGIN
    IF NOT d ?| ARRAY['subtotal_rent','subtotal_elec','subtotal_water','subtotal_service','subtotal_vehicle','subtotal_other','discount','total',
                      'elec_used','elec_price','num_persons','water_used','vehicle_count','vehicle_unit','other_note'] THEN RETURN; END IF;
    SELECT jsonb_build_object('month', i.month, 'year', i.year, 'subtotal_rent', i.subtotal_rent, 'subtotal_elec', i.subtotal_elec, 'subtotal_water', i.subtotal_water,
               'subtotal_service', i.subtotal_service - v.amt, 'subtotal_vehicle', v.amt, 'vehicle_count', v.qty, 'subtotal_other', i.subtotal_other, 'discount', i.discount,
               'total', i.total, 'elec_used', e.quantity, 'elec_price', e.unit_price, 'num_persons', w.qp, 'water_used', w.qm, 'other_note', o.description)
      INTO cur
      FROM public.invoices i
      CROSS JOIN LATERAL (SELECT coalesce(sum(amount),0) AS amt, coalesce(sum(quantity),0) AS qty FROM public.invoice_items WHERE invoice_id = i.id AND item_type = 'vehicle') v
      LEFT JOIN LATERAL (SELECT quantity, unit_price FROM public.invoice_items WHERE invoice_id = i.id AND item_type = 'elec' ORDER BY id LIMIT 1) e ON TRUE
      LEFT JOIN LATERAL (SELECT max(quantity) FILTER (WHERE unit = 'người') AS qp, max(quantity) FILTER (WHERE unit = 'm³') AS qm
                           FROM public.invoice_items WHERE invoice_id = i.id AND item_type = 'water') w ON TRUE
      LEFT JOIN LATERAL (SELECT description FROM public.invoice_items WHERE invoice_id = i.id AND item_type = 'other' ORDER BY id LIMIT 1) o ON TRUE
     WHERE i.id = p_id;
    IF cur IS NULL THEN RETURN; END IF;
    mg := cur || d;
    UPDATE public.invoices SET
        subtotal_rent    = coalesce((mg->>'subtotal_rent')::numeric, 0),
        subtotal_elec    = coalesce((mg->>'subtotal_elec')::numeric, 0),
        subtotal_water   = coalesce((mg->>'subtotal_water')::numeric, 0),
        subtotal_service = coalesce((mg->>'subtotal_service')::numeric, 0) + coalesce((mg->>'subtotal_vehicle')::numeric, 0),
        subtotal_other   = coalesce((mg->>'subtotal_other')::numeric, 0),
        discount         = coalesce((mg->>'discount')::numeric, 0),
        total            = coalesce((mg->>'total')::numeric, 0)
     WHERE id = p_id;
    DELETE FROM public.invoice_items WHERE invoice_id = p_id;
    PERFORM web._invoice_items(p_id, mg);
END $$;

-- Contracts from Excel may miss a date or have them reversed, but public.contracts requires end_date > start_date.
-- The table gets a valid placeholder; the real values stay in web.extras (start_raw, end_raw) and are what the website shows.
CREATE OR REPLACE FUNCTION web._dates(p_id BIGINT, s DATE, e DATE) RETURNS JSONB LANGUAGE plpgsql AS $$
BEGIN
    UPDATE web.extras SET data = data - 'start_raw' - 'end_raw' WHERE table_name = 'contracts' AND record_id = p_id;
    IF e > s THEN RETURN jsonb_build_object('start_date', s, 'end_date', e); END IF;
    PERFORM web._extras('contracts', p_id, jsonb_build_object('start_raw', s, 'end_raw', e), ARRAY['start_raw','end_raw']);
    s := coalesce(s, (e - interval '1 year')::date, date_trunc('month', current_date)::date);
    RETURN jsonb_build_object('start_date', s, 'end_date', CASE WHEN e > s THEN e ELSE (s + interval '1 year')::date END);
END $$;

-- req = {rev, ops:[{c: bảng, op: create|update|delete, id, data}]}; id tạm của bản ghi mới được đổi sang id thật
CREATE OR REPLACE FUNCTION web.commit(p_uid BIGINT, req JSONB, p_key TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
    ord TEXT[] := ARRAY['roles','users','owners','buildings','rooms','tenants','contracts','contract_docs','vehicles','tamtru_records','invoices','utility_readings','issues','finance_entries','bi_records','settings'];
    ids JSONB := '{}'; o RECORD; d JSONB; k TEXT; v JSONB; n BIGINT; md TEXT; act TEXT; old NUMERIC; b public.buildings; suffix TEXT; role_slug TEXT;
BEGIN
    PERFORM pg_advisory_xact_lock(7234002);
    SELECT r.slug INTO role_slug FROM public.users u JOIN public.roles r ON r.id = u.role_id WHERE u.id = p_uid AND u.is_active AND u.deleted_at IS NULL;
    IF role_slug IS NULL THEN RAISE EXCEPTION 'login required' USING ERRCODE = 'AG401'; END IF;
    -- Dữ liệu đã bị người khác (hoặc DBeaver) sửa sau khi trang đọc → website đọc lại và thử lại
    IF md5(web.state()::text) IS DISTINCT FROM req->>'rev' THEN RAISE EXCEPTION 'stale' USING ERRCODE = 'AG409'; END IF;

    FOR o IN SELECT x->>'c' AS c, x->>'op' AS op, x->>'id' AS id FROM jsonb_array_elements(req->'ops') x LOOP
        IF o.c IS NULL OR NOT o.c = ANY(ord) OR o.op NOT IN ('create','update','delete') THEN RAISE EXCEPTION 'bad op' USING ERRCODE = 'AG400'; END IF;
        md := CASE o.c WHEN 'users' THEN 'permissions' WHEN 'roles' THEN 'permissions' WHEN 'owners' THEN 'settings' WHEN 'contract_docs' THEN 'contracts' WHEN 'rooms' THEN 'buildings' WHEN 'tamtru_records' THEN 'tamtru'
                       WHEN 'utility_readings' THEN 'utilities' WHEN 'finance_entries' THEN 'finance' WHEN 'bi_records' THEN 'analytics' ELSE o.c END;
        act := CASE o.op WHEN 'update' THEN 'edit' ELSE o.op END;
        -- Accounts and permissions: admin only, otherwise a user could raise their own rights
        IF role_slug <> 'admin' AND (md = 'permissions' OR NOT web.can(p_uid, md, act)) THEN
            RAISE EXCEPTION 'forbidden' USING ERRCODE = 'AG403', DETAIL = md || ':' || act;
        END IF;
        IF o.op = 'create' THEN
            ids := ids || jsonb_build_object(o.id, nextval(pg_get_serial_sequence(CASE WHEN o.c IN ('contract_docs','bi_records') THEN 'web.' ELSE 'public.' END || o.c, 'id')));
        END IF;
    END LOOP;

    FOR o IN SELECT x->>'c' AS c, x->>'op' AS op, x->>'id' AS id, coalesce(x->'data','{}') AS data
               FROM jsonb_array_elements(req->'ops') x
              ORDER BY array_position(ARRAY['create','update','delete'], x->>'op'),
                       array_position(ord, x->>'c') * CASE WHEN x->>'op' = 'delete' THEN -1 ELSE 1 END LOOP
        d := o.data;
        FOR k, v IN SELECT key, value FROM jsonb_each(o.data) LOOP
            IF k LIKE '%\_id' AND jsonb_typeof(v) = 'string' AND ids ? (v #>> '{}') THEN d := d || jsonb_build_object(k, ids->(v #>> '{}'));
            ELSIF v = '""' AND (k LIKE '%\_id' OR k LIKE '%date' OR k IN ('dob','active_from','visa_expire','gender')) THEN d := d || jsonb_build_object(k, NULL); END IF;
        END LOOP;
        n := CASE WHEN o.c = 'settings' THEN 0 WHEN o.op = 'create' THEN (ids->>o.id)::bigint ELSE o.id::bigint END;

        IF o.c = 'settings' THEN
            FOR k, v IN SELECT key, value FROM jsonb_each(d) LOOP
                INSERT INTO public.settings (key, value, type)
                VALUES (CASE k WHEN 'invoice_due_day' THEN 'invoice_due_days' ELSE k END,
                        CASE WHEN k = 'reminder_days' THEN (SELECT '[' || coalesce(string_agg(m[1], ','), '') || ']' FROM regexp_matches(v #>> '{}', '\d+', 'g') m) ELSE v #>> '{}' END,
                        CASE WHEN k = 'reminder_days' THEN 'json' WHEN jsonb_typeof(v) = 'boolean' THEN 'boolean'
                             WHEN jsonb_typeof(v) = 'number' THEN CASE WHEN v #>> '{}' ~ '^-?\d+$' THEN 'integer' ELSE 'json' END ELSE 'string' END)
                ON CONFLICT (key) DO UPDATE SET value = excluded.value, type = excluded.type;
            END LOOP;

        ELSIF o.op = 'delete' THEN
            IF o.c IN ('buildings','rooms') THEN   -- xoá mềm, trả lại mã để dùng cho bản ghi mới
                EXECUTE format('UPDATE public.%I SET deleted_at = now(), code = left(code, 20 - length(''~'' || id)) || ''~'' || id WHERE id = $1', o.c) USING n;
            ELSIF o.c = 'finance_entries' THEN UPDATE public.finance_entries SET deleted_at = now() WHERE id = n;
            ELSIF o.c = 'bi_records' THEN SELECT to_jsonb(r) - 'id' INTO d FROM web.bi_records r WHERE id = n; DELETE FROM web.bi_records WHERE id = n;   -- the audit log keeps the deleted row
            ELSIF o.c = 'tenants' THEN
                IF EXISTS (SELECT 1 FROM public.contracts WHERE tenant_id = n) OR EXISTS (SELECT 1 FROM public.invoices WHERE tenant_id = n) THEN
                    RAISE EXCEPTION 'tenant in use' USING ERRCODE = '23503';
                END IF;
                DELETE FROM public.tenant_cccds WHERE tenant_id = n;
                UPDATE public.tenants SET deleted_at = now() WHERE id = n;
            ELSE RAISE EXCEPTION 'bad op' USING ERRCODE = 'AG400'; END IF;

        ELSIF o.c = 'roles' THEN
            IF o.op <> 'update' OR jsonb_typeof(d->'perms') IS DISTINCT FROM 'array' OR EXISTS (SELECT 1 FROM public.roles WHERE id = n AND slug = 'admin') THEN
                RAISE EXCEPTION 'bad op' USING ERRCODE = 'AG400';
            END IF;
            DELETE FROM public.role_permissions rp USING public.permissions p WHERE rp.role_id = n AND p.id = rp.permission_id AND NOT (d->'perms') ? (p.module || ':' || p.action);
            INSERT INTO public.role_permissions (role_id, permission_id) SELECT n, p.id FROM public.permissions p WHERE (d->'perms') ? (p.module || ':' || p.action) ON CONFLICT DO NOTHING;

        ELSIF o.c = 'users' THEN
            IF o.op = 'create' OR d ? 'password' THEN
                IF length(coalesce(d->>'password','')) < 8 THEN RAISE EXCEPTION 'weak password' USING ERRCODE = 'AG422'; END IF;
                d := (d - 'password') || jsonb_build_object('password_hash', web.hash_password(d->>'password'));
            END IF;
            IF o.op = 'create' THEN PERFORM web._insert('users', n, d, ARRAY['name','email','phone','password_hash','role_id','is_active']);
            ELSE PERFORM web._update('users', n, d, ARRAY['name','phone','password_hash','role_id','is_active']); END IF;
            IF d ? 'perms' THEN
                DELETE FROM web.user_permissions WHERE user_id = n;
                IF jsonb_typeof(d->'perms') = 'array' THEN INSERT INTO web.user_permissions VALUES (n, ARRAY(SELECT jsonb_array_elements_text(d->'perms'))); END IF;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM public.users u JOIN public.roles r ON r.id = u.role_id WHERE r.slug = 'admin' AND u.is_active AND u.deleted_at IS NULL) THEN
                RAISE EXCEPTION 'last admin' USING ERRCODE = 'AG423';
            END IF;
            IF d ? 'password_hash' THEN d := (d - 'password_hash') || '{"password_changed": true}'; END IF;

        ELSIF o.c = 'owners' THEN
            IF o.op <> 'update' THEN RAISE EXCEPTION 'bad op' USING ERRCODE = 'AG400'; END IF;
            PERFORM web._update('owners', n, d, ARRAY['name','phone','email','address','bank_name','bank_holder']);
            IF d ? 'cccd' THEN UPDATE public.owners SET cccd_encrypted = web.pgp_sym_encrypt(nullif(d->>'cccd',''), p_key) WHERE id = n; END IF;
            IF d ? 'bank_account' THEN UPDATE public.owners SET bank_account_encrypted = web.pgp_sym_encrypt(nullif(d->>'bank_account',''), p_key) WHERE id = n; END IF;
            PERFORM web._extras('owners', n, d, ARRAY['cccd_date','cccd_place']);
            d := d - 'cccd' - 'bank_account';

        ELSIF o.c = 'contract_docs' THEN
            IF o.op = 'create' THEN INSERT INTO web.contract_docs (id, kind, status, code, created_by) VALUES (n, d->>'kind', 'open', coalesce(d->>'code',''), p_uid); END IF;
            IF d ? 'data' THEN
                UPDATE web.contract_docs SET data = (d->'data') #- '{tenant,cccd}', cccd_encrypted = web.pgp_sym_encrypt(nullif(d #>> '{data,tenant,cccd}',''), p_key) WHERE id = n;
                d := d #- '{data,tenant,cccd}';
            END IF;
            UPDATE web.contract_docs SET status = coalesce(d->>'status', status), code = coalesce(d->>'code', code) WHERE id = n;

        ELSIF o.c = 'buildings' THEN
            IF o.op = 'update' AND d ? 'address' THEN
                SELECT * INTO b FROM public.buildings WHERE id = n;
                suffix := concat_ws(', ', nullif(b.ward,''), nullif(b.district,''));
                IF suffix <> '' THEN
                    IF right(d->>'address', length(suffix) + 2) = ', ' || suffix THEN
                        d := d || jsonb_build_object('address', left(d->>'address', -(length(suffix) + 2)));
                    ELSE UPDATE public.buildings SET ward = NULL, district = NULL WHERE id = n; END IF;
                END IF;
            END IF;
            IF o.op = 'create' THEN PERFORM web._insert('buildings', n, d, ARRAY['code','name','address','owner_id','floors','room_numbering','default_area','default_price','status']);
            ELSE PERFORM web._update('buildings', n, d, ARRAY['code','name','address','owner_id','floors','room_numbering','default_area','default_price','status']); END IF;
            IF d ?| ARRAY['payment_day','bank_info','receipt','vehicle_fee'] THEN
                UPDATE public.buildings SET config = coalesce(config,'{}') || (SELECT jsonb_object_agg(key, value) FROM jsonb_each(d) WHERE key IN ('payment_day','bank_info','receipt','vehicle_fee')) WHERE id = n;
            END IF;
            PERFORM web._price(n, d);

        ELSIF o.c = 'rooms' THEN
            IF o.op = 'create' THEN PERFORM web._insert('rooms', n, d, ARRAY['building_id','code','floor','area','base_price','status','max_tenants']);
            ELSE PERFORM web._update('rooms', n, d, ARRAY['code','floor','area','base_price','status','max_tenants','current_contract_id']); END IF;
            PERFORM web._extras('rooms', n, d, ARRAY['service_fee','vehicle_fee']);

        ELSIF o.c = 'tenants' THEN
            IF o.op = 'create' THEN PERFORM web._insert('tenants', n, d, ARRAY['name','phone','email','gender','dob','hometown','current_address','is_foreigner','passport_no','visa_type','visa_expire','emergency_contact','emergency_phone']);
            ELSE PERFORM web._update('tenants', n, d, ARRAY['name','phone','email','gender','dob','hometown','current_address','is_foreigner','passport_no','visa_type','visa_expire','emergency_contact','emergency_phone']); END IF;
            IF coalesce(d->>'cccd','') <> '' THEN   -- CCCD chỉ lưu dạng mã hoá, website không đọc lại
                INSERT INTO public.tenant_cccds (tenant_id, cccd_encrypted, cccd_hash)
                VALUES (n, web.pgp_sym_encrypt(d->>'cccd', p_key), encode(web.hmac(d->>'cccd', p_key, 'sha256'), 'hex'))
                ON CONFLICT (tenant_id) DO UPDATE SET cccd_encrypted = excluded.cccd_encrypted, cccd_hash = excluded.cccd_hash;
            END IF;
            UPDATE public.tenant_cccds SET issued_date = CASE WHEN d ? 'cccd_date' THEN (d->>'cccd_date')::date ELSE issued_date END,
                                           issued_place = CASE WHEN d ? 'cccd_place' THEN d->>'cccd_place' ELSE issued_place END
             WHERE tenant_id = n AND d ?| ARRAY['cccd_date','cccd_place'];
            d := d - 'cccd';

        ELSIF o.c = 'contracts' THEN
            IF d ? 'signed_date' THEN d := d || jsonb_build_object('signed_at', d->'signed_date'); END IF;
            PERFORM web._extras('contracts', n, d, ARRAY['handover_date','furniture','cleaning_fee','initial_elec','initial_water']);
            d := d || jsonb_build_object('created_by', p_uid);
            IF o.op = 'create' AND d->'imported' = 'true' THEN d := d || web._dates(n, (d->>'start_date')::date, (d->>'end_date')::date);
            ELSIF o.op = 'update' AND d ?| ARRAY['start_date','end_date'] THEN
                SELECT data INTO v FROM web.extras WHERE table_name = 'contracts' AND record_id = n AND data ? 'start_raw';
                IF FOUND THEN d := d || web._dates(n, (CASE WHEN d ? 'start_date' THEN d->>'start_date' ELSE v->>'start_raw' END)::date,
                                                      (CASE WHEN d ? 'end_date' THEN d->>'end_date' ELSE v->>'end_raw' END)::date); END IF;
            END IF;
            IF o.op = 'create' THEN PERFORM web._insert('contracts', n, d, ARRAY['code','room_id','tenant_id','owner_id','start_date','end_date','duration_months','rent','deposit','payment_day','num_tenants','service_fee','status','signed_at','note','created_by']);
            ELSE PERFORM web._update('contracts', n, d, ARRAY['code','start_date','end_date','duration_months','rent','deposit','payment_day','num_tenants','service_fee','status','signed_at','note']); END IF;

        ELSIF o.c = 'vehicles' THEN
            IF o.op = 'create' AND d->>'active_from' IS NULL THEN
                d := d || jsonb_build_object('active_from', coalesce((SELECT start_date FROM public.contracts WHERE id = (d->>'contract_id')::bigint), current_date));
            END IF;
            IF o.op = 'create' THEN PERFORM web._insert('vehicles', n, d, ARRAY['tenant_id','contract_id','vehicle_type','plate_number','brand','color','monthly_fee','active_from']);
            ELSE
                IF d ? 'status' THEN d := d || jsonb_build_object('active_to', CASE WHEN d->>'status' = 'inactive' THEN current_date - 1 END); END IF;
                PERFORM web._update('vehicles', n, d, ARRAY['vehicle_type','plate_number','brand','color','monthly_fee','active_from','active_to']);
            END IF;

        ELSIF o.c = 'tamtru_records' THEN
            IF o.op = 'create' THEN PERFORM web._insert('tamtru_records', n, d, ARRAY['tenant_id','contract_id','status','submitted_by','submission_method','submitted_at','confirmed_at','expires_at','note']);
            ELSE PERFORM web._update('tamtru_records', n, d, ARRAY['status','submitted_by','submission_method','submitted_at','confirmed_at','expires_at','note']); END IF;

        ELSIF o.c = 'invoices' THEN
            IF o.op = 'create' THEN
                PERFORM web._insert('invoices', n, d || jsonb_build_object('subtotal_service', coalesce((d->>'subtotal_service')::numeric,0) + coalesce((d->>'subtotal_vehicle')::numeric,0)),
                    ARRAY['code','type','contract_id','room_id','tenant_id','building_id','month','year','subtotal_rent','subtotal_elec','subtotal_water','subtotal_service','subtotal_other','discount','total','paid','status','due_date']);
                PERFORM web._invoice_items(n, d);
            ELSE
                SELECT paid INTO old FROM public.invoices WHERE id = n;
                PERFORM web._update('invoices', n, d, ARRAY['paid','status','due_date']);
                PERFORM web._invoice_amounts(n, d);   -- sửa hoá đơn: tính lại các khoản và dòng chi tiết
                IF (d->>'paid')::numeric > old THEN
                    INSERT INTO public.payments (invoice_id, amount, method, recorded_by) VALUES (n, (d->>'paid')::numeric - old, 'cash', p_uid);
                END IF;
            END IF;
            PERFORM web._extras('invoices', n, d, ARRAY['reviewed_at','reviewed_by','reviewed_by_id','review_result','review_note','review_total','image_file','image_saved_at','sent_at','edited_at','edited_by','edit_log']);

        ELSIF o.c = 'utility_readings' THEN
            d := d || jsonb_build_object('recorded_by', p_uid);
            IF o.op = 'create' THEN PERFORM web._insert('utility_readings', n, d, ARRAY['room_id','month','year','elec_start','elec_end','water_start','water_end','num_persons','recorded_by']);
            ELSE PERFORM web._update('utility_readings', n, d, ARRAY['elec_start','elec_end','water_start','water_end','num_persons','recorded_by']); END IF;

        ELSIF o.c = 'issues' THEN
            IF d->>'status' = 'in_progress' THEN d := d || '{"status":"doing"}'; END IF;
            IF o.op = 'create' THEN
                d := d || jsonb_build_object('reporter_id', p_uid, 'code', 'SC' || lpad(n::text, 4, '0'));
                PERFORM web._insert('issues', n, d, ARRAY['code','building_id','room_id','title','description','priority','status','cost','reporter_id']);
            ELSE PERFORM web._update('issues', n, d, ARRAY['building_id','room_id','title','description','priority','status','cost']); END IF;
            PERFORM web._extras('issues', n, d, ARRAY['assignee']);

        ELSIF o.c = 'bi_records' THEN
            IF o.op = 'create' THEN INSERT INTO web.bi_records (id, kind, building_id, data, created_by) VALUES (n, d->>'kind', (d->>'building_id')::bigint, coalesce(d->'data', '{}'), p_uid);
            ELSE UPDATE web.bi_records SET data = coalesce(d->'data', data), updated_at = now() WHERE id = n; END IF;

        ELSIF o.c = 'finance_entries' THEN
            k := d->>'photo'; d := d - 'photo' - 'has_photo' - 'recorded_by'; v := d;
            IF d ? 'type'   THEN v := v || jsonb_build_object('entry_type', d->'type'); END IF;
            IF d ? 'date'   THEN v := v || jsonb_build_object('occurred_date', d->'date'); END IF;
            IF d ? 'title'  THEN v := v || jsonb_build_object('description', d->'title'); END IF;
            IF d ? 'method' THEN v := v || jsonb_build_object('payment_method', CASE d->>'method' WHEN 'transfer' THEN 'bank' ELSE d->>'method' END); END IF;
            IF (d->>'amount')::numeric <= 0 THEN RAISE EXCEPTION 'amount' USING ERRCODE = '23514'; END IF;
            IF o.op = 'create' THEN PERFORM web._insert('finance_entries', n, v || jsonb_build_object('recorded_by', p_uid), ARRAY['building_id','entry_type','category','amount','occurred_date','description','payment_method','recorded_by']);
            ELSE PERFORM web._update('finance_entries', n, v, ARRAY['building_id','category','amount','occurred_date','description','payment_method']); END IF;
            PERFORM web._extras('finance_entries', n, d, ARRAY['note','payer','period']);
            IF k = 'remove' THEN DELETE FROM web.finance_photos WHERE entry_id = n;
            ELSIF k IS NOT NULL THEN
                IF k NOT LIKE 'data:image/jpeg;base64,%' OR length(k) > 3000000 THEN RAISE EXCEPTION 'bad photo' USING ERRCODE = 'AG400'; END IF;
                INSERT INTO web.finance_photos (entry_id, data) VALUES (n, decode(substr(k, 24), 'base64')) ON CONFLICT (entry_id) DO UPDATE SET data = excluded.data, created_at = now();
            END IF;
            IF k IS NOT NULL THEN d := d || jsonb_build_object('photo', CASE WHEN k = 'remove' THEN 'removed' ELSE 'saved' END); END IF;
        END IF;

        INSERT INTO public.audit_logs (user_id, table_name, record_id, action, new_values) VALUES (p_uid, o.c, n, o.op, nullif(d, '{}'));
    END LOOP;
    RETURN web.snapshot(p_uid) || jsonb_build_object('ids', ids);
END $$;

-- ---------- Sổ thu chi dễ đọc cho DBeaver: SELECT * FROM web.so_thu_chi ----------
DROP VIEW IF EXISTS web.so_thu_chi;
CREATE VIEW web.so_thu_chi AS
SELECT f.id, f.occurred_date AS ngay, coalesce(ex.data->>'period', to_char(f.occurred_date, 'YYYY-MM')) AS ky, CASE f.entry_type WHEN 'income' THEN 'Thu' ELSE 'Chi' END AS loai,
       CASE f.category WHEN 'elec' THEN 'Điện' WHEN 'water' THEN 'Nước' WHEN 'labor' THEN 'Nhân công' WHEN 'repair' THEN 'Bảo trì sửa chữa' WHEN 'supplies' THEN 'Vật tư tiêu hao' WHEN 'rent' THEN 'Thuê mặt bằng' WHEN 'marketing' THEN 'Marketing' WHEN 'interest' THEN 'Lãi vay' WHEN 'tax' THEN 'Thuế, lệ phí' WHEN 'capex' THEN 'Đầu tư tài sản' WHEN 'unusual' THEN 'Bất thường'
                       WHEN 'deposit' THEN 'Cọc không hoàn lại' WHEN 'service' THEN 'Dịch vụ thêm' WHEN 'sale' THEN 'Thanh lý đồ' WHEN 'other' THEN 'Khác' ELSE f.category END AS danh_muc,
       f.amount AS so_tien, f.description AS tieu_de, ex.data->>'note' AS noi_dung, coalesce(b.name, 'Khoản chung') AS toa_nha, ex.data->>'payer' AS nguoi_chi,
       CASE f.payment_method WHEN 'bank' THEN 'Chuyển khoản' WHEN 'cash' THEN 'Tiền mặt' ELSE f.payment_method END AS hinh_thuc, p.entry_id IS NOT NULL AS co_anh, u.name AS nguoi_ghi, f.created_at AS ghi_luc
  FROM public.finance_entries f LEFT JOIN public.buildings b ON b.id = f.building_id LEFT JOIN public.users u ON u.id = f.recorded_by
  LEFT JOIN web.extras ex ON ex.table_name = 'finance_entries' AND ex.record_id = f.id LEFT JOIN web.finance_photos p ON p.entry_id = f.id
 WHERE f.deleted_at IS NULL;
COMMIT;
