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
    'users', web.rows('SELECT id, name, email, phone, role_id, is_active, last_login_at FROM public.users WHERE deleted_at IS NULL'),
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
            p.service_fee_default AS service_fee,
            b.config->'payment_day' AS payment_day, coalesce(b.config->>'bank_info','') AS bank_info, b.config->'receipt' AS receipt
            FROM public.buildings b LEFT JOIN LATERAL (
                SELECT * FROM public.utility_prices u WHERE u.building_id = b.id AND u.effective_from <= current_date
                   AND (u.effective_to IS NULL OR u.effective_to >= current_date) ORDER BY u.effective_from DESC LIMIT 1) p ON TRUE
            WHERE b.deleted_at IS NULL$q$),
    'rooms', web.rows('SELECT id, building_id, code, floor, type, area, base_price, status, current_contract_id, max_tenants, created_at FROM public.rooms WHERE deleted_at IS NULL'),
    'tenants', web.rows($q$SELECT t.id, t.name, t.phone, t.email, t.gender, t.dob, t.hometown, t.current_address, t.is_foreigner, t.passport_no, t.visa_type, t.visa_expire,
            c.issued_date AS cccd_date, c.issued_place AS cccd_place, t.created_at
            FROM public.tenants t LEFT JOIN public.tenant_cccds c ON c.tenant_id = t.id WHERE t.deleted_at IS NULL$q$),
    -- "ending_soon" do website tự tính theo ngày → coi là active
    'contracts', web.rows($q$SELECT c.id, c.code, c.room_id, c.tenant_id, c.owner_id, c.start_date, c.end_date, c.duration_months, c.rent, c.deposit, c.payment_day,
            c.num_tenants, c.service_fee, CASE c.status WHEN 'ending_soon' THEN 'active' ELSE c.status END AS status,
            c.signed_at::date AS signed_date, c.note, x.handover_date, x.furniture, x.cleaning_fee, x.initial_elec, x.initial_water, c.created_at
            FROM public.contracts c LEFT JOIN web.extras ex ON ex.table_name = 'contracts' AND ex.record_id = c.id
            LEFT JOIN LATERAL jsonb_to_record(ex.data) AS x(handover_date text, furniture text, cleaning_fee numeric, initial_elec numeric, initial_water numeric) ON TRUE
            WHERE c.deleted_at IS NULL$q$),
    'vehicles', web.rows($q$SELECT id, tenant_id, contract_id, vehicle_type, plate_number, brand, color, monthly_fee, active_from,
            CASE WHEN active_to < current_date THEN 'inactive' ELSE 'active' END AS status, created_at FROM public.vehicles$q$)
    );
    s := s || jsonb_build_object(
    'tamtru_records', web.rows('SELECT id, tenant_id, contract_id, status, submitted_at, confirmed_at, expires_at, created_at FROM public.tamtru_records'),
    -- DB: subtotal_service gồm cả gửi xe; chi tiết nằm ở invoice_items
    'invoices', web.rows($q$SELECT i.id, i.code, i.type, i.contract_id, i.room_id, i.tenant_id, i.building_id, i.month, i.year,
            i.subtotal_rent, i.subtotal_elec, i.subtotal_water, i.subtotal_service - v.amt AS subtotal_service, v.amt AS subtotal_vehicle,
            i.subtotal_other, i.discount, i.total, i.paid, i.status, i.due_date, i.created_at,
            v.qty AS vehicle_count, CASE WHEN v.qty > 0 THEN round(v.amt / v.qty) END AS vehicle_unit,
            e.quantity AS elec_used, e.unit_price AS elec_price, w.quantity AS num_persons, o.description AS other_note,
            x.reviewed_at, x.reviewed_by, x.reviewed_by_id, x.review_result, x.review_note, x.review_total, x.image_file, x.image_saved_at, x.sent_at
            FROM public.invoices i
            CROSS JOIN LATERAL (SELECT coalesce(sum(amount),0) AS amt, coalesce(sum(quantity),0)::int AS qty
                                  FROM public.invoice_items WHERE invoice_id = i.id AND item_type = 'vehicle') v
            LEFT JOIN LATERAL (SELECT quantity, unit_price FROM public.invoice_items WHERE invoice_id = i.id AND item_type = 'elec' AND unit = 'kWh' ORDER BY id LIMIT 1) e ON TRUE
            LEFT JOIN LATERAL (SELECT quantity::int AS quantity FROM public.invoice_items WHERE invoice_id = i.id AND item_type = 'water' AND unit = 'người' ORDER BY id LIMIT 1) w ON TRUE
            LEFT JOIN LATERAL (SELECT description FROM public.invoice_items WHERE invoice_id = i.id AND item_type = 'other' ORDER BY id LIMIT 1) o ON TRUE
            LEFT JOIN web.extras ex ON ex.table_name = 'invoices' AND ex.record_id = i.id
            LEFT JOIN LATERAL jsonb_to_record(ex.data) AS x(reviewed_at text, reviewed_by text, reviewed_by_id bigint, review_result text,
                 review_note text, review_total numeric, image_file text, image_saved_at text, sent_at text) ON TRUE
            WHERE i.deleted_at IS NULL$q$),
    'utility_readings', web.rows('SELECT id, room_id, month, year, elec_start, elec_end, water_start, water_end, num_persons FROM public.utility_readings'),
    'issues', web.rows($q$SELECT i.id, i.code, i.building_id, i.room_id, i.title, i.description, i.priority,
            CASE WHEN i.status IN ('assigned','doing') THEN 'in_progress' ELSE i.status END AS status,
            coalesce(ex.data->>'assignee', u.name, '') AS assignee, i.cost, i.created_at
            FROM public.issues i LEFT JOIN public.users u ON u.id = i.assigned_to
            LEFT JOIN web.extras ex ON ex.table_name = 'issues' AND ex.record_id = i.id WHERE i.deleted_at IS NULL$q$),
    'finance_entries', web.rows($q$SELECT id, entry_type AS type, building_id, category, amount, occurred_date AS date,
            CASE payment_method WHEN 'bank' THEN 'transfer' ELSE payment_method END AS method, description, created_at
            FROM public.finance_entries WHERE deleted_at IS NULL$q$),
    'settings', (SELECT jsonb_build_object('brand_name','AG^House.vn','default_elec_price',3500,'water_mode','per_person',
            'default_water_price_person',100000,'default_water_price_m3',18000,'invoice_due_day',5,'reminder_days','7, 14, 30',
            'late_fee_pct',0,'require_2fa_admin',false,'session_timeout_min',30,'bank_linked',false)
         || coalesce(jsonb_object_agg(CASE key WHEN 'invoice_due_days' THEN 'invoice_due_day' ELSE key END,
              CASE WHEN key = 'reminder_days' THEN to_jsonb(replace(btrim(value,'[] '), ',', ', '))
                   WHEN type IN ('integer','boolean','json') AND value <> '' THEN value::jsonb ELSE to_jsonb(value) END), '{}')
         FROM public.settings)
    );
    RETURN s;
END $$;

CREATE OR REPLACE FUNCTION web.snapshot(p_uid BIGINT) RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE s JSONB;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_uid AND is_active AND deleted_at IS NULL) THEN
        RAISE EXCEPTION 'login required' USING ERRCODE = 'AG401';
    END IF;
    s := web.state();
    RETURN jsonb_build_object('user_id', p_uid, 'rev', md5(s::text), 'state', s);
END $$;

-- ---------- Đăng nhập ----------
CREATE OR REPLACE FUNCTION web.login(req JSONB) RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE u public.users; h TEXT;
BEGIN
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
    IF NOT EXISTS (SELECT 1 FROM public.users u JOIN public.roles r ON r.id = u.role_id WHERE u.id = p_uid AND u.is_active AND u.deleted_at IS NULL
          AND (r.slug = 'admin' OR EXISTS (SELECT 1 FROM public.role_permissions rp JOIN public.permissions p ON p.id = rp.permission_id
                                            WHERE rp.role_id = r.id AND p.module = 'contracts' AND p.action = 'edit'))) THEN
        RETURN '{}';
    END IF;
    RETURN coalesce(CASE p_kind
        WHEN 'tenant' THEN (SELECT jsonb_build_object('cccd', web.pgp_sym_decrypt(cccd_encrypted, p_key)) FROM public.tenant_cccds WHERE tenant_id = p_id)
        WHEN 'doc'    THEN (SELECT jsonb_build_object('cccd', web.pgp_sym_decrypt(cccd_encrypted, p_key)) FROM web.contract_docs WHERE id = p_id AND cccd_encrypted IS NOT NULL)
        WHEN 'owner'  THEN (SELECT jsonb_build_object('cccd', coalesce(web.pgp_sym_decrypt(cccd_encrypted, p_key), ''), 'bank_account', coalesce(web.pgp_sym_decrypt(bank_account_encrypted, p_key), '')) FROM public.owners WHERE id = p_id)
    END, '{}');
END $$;

CREATE OR REPLACE FUNCTION web.hash_password(p TEXT) RETURNS TEXT LANGUAGE sql AS
$$ SELECT regexp_replace(web.crypt(p, web.gen_salt('bf', 12)), '^\$2a\$', '$2y$') $$;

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

-- req = {rev, ops:[{c: bảng, op: create|update|delete, id, data}]}; id tạm của bản ghi mới được đổi sang id thật
CREATE OR REPLACE FUNCTION web.commit(p_uid BIGINT, req JSONB, p_key TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
    ord TEXT[] := ARRAY['users','owners','buildings','rooms','tenants','contracts','contract_docs','vehicles','tamtru_records','invoices','utility_readings','issues','finance_entries','settings'];
    ids JSONB := '{}'; o RECORD; d JSONB; k TEXT; v JSONB; n BIGINT; md TEXT; act TEXT; old NUMERIC; b public.buildings; suffix TEXT; role_slug TEXT;
BEGIN
    PERFORM pg_advisory_xact_lock(7234002);
    SELECT r.slug INTO role_slug FROM public.users u JOIN public.roles r ON r.id = u.role_id WHERE u.id = p_uid AND u.is_active AND u.deleted_at IS NULL;
    IF role_slug IS NULL THEN RAISE EXCEPTION 'login required' USING ERRCODE = 'AG401'; END IF;
    -- Dữ liệu đã bị người khác (hoặc DBeaver) sửa sau khi trang đọc → website đọc lại và thử lại
    IF md5(web.state()::text) IS DISTINCT FROM req->>'rev' THEN RAISE EXCEPTION 'stale' USING ERRCODE = 'AG409'; END IF;

    FOR o IN SELECT x->>'c' AS c, x->>'op' AS op, x->>'id' AS id FROM jsonb_array_elements(req->'ops') x LOOP
        IF o.c IS NULL OR NOT o.c = ANY(ord) OR o.op NOT IN ('create','update','delete') THEN RAISE EXCEPTION 'bad op' USING ERRCODE = 'AG400'; END IF;
        md := CASE o.c WHEN 'users' THEN 'permissions' WHEN 'owners' THEN 'settings' WHEN 'contract_docs' THEN 'contracts' WHEN 'rooms' THEN 'buildings' WHEN 'tamtru_records' THEN 'tamtru'
                       WHEN 'utility_readings' THEN 'utilities' WHEN 'finance_entries' THEN 'finance' ELSE o.c END;
        act := CASE o.op WHEN 'update' THEN 'edit' ELSE o.op END;
        IF role_slug <> 'admin' AND NOT EXISTS (SELECT 1 FROM public.users u JOIN public.role_permissions rp ON rp.role_id = u.role_id
                JOIN public.permissions p ON p.id = rp.permission_id WHERE u.id = p_uid AND p.module = md AND p.action = act) THEN
            RAISE EXCEPTION 'forbidden' USING ERRCODE = 'AG403', DETAIL = md || ':' || act;
        END IF;
        IF o.op = 'create' THEN
            ids := ids || jsonb_build_object(o.id, nextval(pg_get_serial_sequence(CASE o.c WHEN 'contract_docs' THEN 'web.' ELSE 'public.' END || o.c, 'id')));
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
            ELSE RAISE EXCEPTION 'bad op' USING ERRCODE = 'AG400'; END IF;

        ELSIF o.c = 'users' THEN
            IF o.op <> 'create' THEN RAISE EXCEPTION 'bad op' USING ERRCODE = 'AG400'; END IF;
            IF length(coalesce(d->>'password','')) < 8 THEN RAISE EXCEPTION 'weak password' USING ERRCODE = 'AG422'; END IF;
            d := (d - 'password') || jsonb_build_object('password_hash', web.hash_password(d->>'password'));
            PERFORM web._insert('users', n, d, ARRAY['name','email','phone','password_hash','role_id','is_active']);
            d := d - 'password_hash';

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
            IF d ?| ARRAY['payment_day','bank_info','receipt'] THEN
                UPDATE public.buildings SET config = coalesce(config,'{}') || (SELECT jsonb_object_agg(key, value) FROM jsonb_each(d) WHERE key IN ('payment_day','bank_info','receipt')) WHERE id = n;
            END IF;
            PERFORM web._price(n, d);

        ELSIF o.c = 'rooms' THEN
            IF o.op = 'create' THEN PERFORM web._insert('rooms', n, d, ARRAY['building_id','code','floor','area','base_price','status','max_tenants']);
            ELSE PERFORM web._update('rooms', n, d, ARRAY['code','floor','area','base_price','status','max_tenants','current_contract_id']); END IF;

        ELSIF o.c = 'tenants' THEN
            IF o.op = 'create' THEN PERFORM web._insert('tenants', n, d, ARRAY['name','phone','email','gender','dob','hometown','current_address','is_foreigner','passport_no','visa_type','visa_expire']);
            ELSE PERFORM web._update('tenants', n, d, ARRAY['name','phone','email','gender','dob','hometown','current_address','is_foreigner','passport_no','visa_type','visa_expire']); END IF;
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
            IF o.op = 'create' THEN PERFORM web._insert('contracts', n, d, ARRAY['code','room_id','tenant_id','owner_id','start_date','end_date','duration_months','rent','deposit','payment_day','num_tenants','service_fee','status','signed_at','note','created_by']);
            ELSE PERFORM web._update('contracts', n, d, ARRAY['code','start_date','end_date','duration_months','rent','deposit','payment_day','num_tenants','service_fee','status','signed_at','note']); END IF;

        ELSIF o.c = 'vehicles' THEN
            IF o.op = 'create' THEN PERFORM web._insert('vehicles', n, d, ARRAY['tenant_id','contract_id','vehicle_type','plate_number','brand','color','monthly_fee','active_from']);
            ELSE PERFORM web._update('vehicles', n, d, ARRAY['vehicle_type','plate_number','brand','color','monthly_fee','active_from']); END IF;

        ELSIF o.c = 'tamtru_records' THEN
            IF o.op = 'create' THEN PERFORM web._insert('tamtru_records', n, d, ARRAY['tenant_id','contract_id','status']);
            ELSE PERFORM web._update('tamtru_records', n, d, ARRAY['status','confirmed_at']); END IF;

        ELSIF o.c = 'invoices' THEN
            IF o.op = 'create' THEN
                PERFORM web._insert('invoices', n, d || jsonb_build_object('subtotal_service', coalesce((d->>'subtotal_service')::numeric,0) + coalesce((d->>'subtotal_vehicle')::numeric,0)),
                    ARRAY['code','type','contract_id','room_id','tenant_id','building_id','month','year','subtotal_rent','subtotal_elec','subtotal_water','subtotal_service','subtotal_other','discount','total','paid','status','due_date']);
                INSERT INTO public.invoice_items (invoice_id, item_type, description, quantity, unit, unit_price, amount)
                SELECT n, t, ds, q, u, CASE WHEN q <> 0 THEN round(a / q, 2) ELSE 0 END, a FROM (VALUES
                    ('rent', 'Tiền phòng tháng ' || (d->>'month') || '/' || (d->>'year'), 1::numeric, 'tháng', (d->>'subtotal_rent')::numeric),
                    ('elec', 'Tiền điện', coalesce((d->>'elec_used')::numeric, 0), 'kWh', (d->>'subtotal_elec')::numeric),
                    ('water', 'Tiền nước', CASE WHEN (d->>'water_used')::numeric > 0 THEN (d->>'water_used')::numeric ELSE coalesce((d->>'num_persons')::numeric, 1) END,
                              CASE WHEN (d->>'water_used')::numeric > 0 THEN 'm³' ELSE 'người' END, (d->>'subtotal_water')::numeric),
                    ('service', 'Phí dịch vụ', 1, 'tháng', (d->>'subtotal_service')::numeric),
                    ('vehicle', 'Phí gửi xe', greatest(coalesce((d->>'vehicle_count')::numeric, 1), 1), 'xe', (d->>'subtotal_vehicle')::numeric),
                    ('other', coalesce(nullif(d->>'other_note',''), 'Khác'), 1, '', (d->>'subtotal_other')::numeric)
                ) x(t, ds, q, u, a) WHERE coalesce(a, 0) <> 0;
            ELSE
                SELECT paid INTO old FROM public.invoices WHERE id = n;
                PERFORM web._update('invoices', n, d, ARRAY['paid','status','due_date']);
                IF (d->>'paid')::numeric > old THEN
                    INSERT INTO public.payments (invoice_id, amount, method, recorded_by) VALUES (n, (d->>'paid')::numeric - old, 'cash', p_uid);
                END IF;
            END IF;
            PERFORM web._extras('invoices', n, d, ARRAY['reviewed_at','reviewed_by','reviewed_by_id','review_result','review_note','review_total','image_file','image_saved_at','sent_at']);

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

        ELSIF o.c = 'finance_entries' THEN
            IF o.op <> 'create' THEN RAISE EXCEPTION 'bad op' USING ERRCODE = 'AG400'; END IF;
            PERFORM web._insert('finance_entries', n, d || jsonb_build_object('entry_type', d->'type', 'occurred_date', d->'date', 'recorded_by', p_uid,
                'payment_method', CASE d->>'method' WHEN 'transfer' THEN 'bank' ELSE d->>'method' END),
                ARRAY['building_id','entry_type','category','amount','occurred_date','description','payment_method','recorded_by']);
        END IF;

        INSERT INTO public.audit_logs (user_id, table_name, record_id, action, new_values) VALUES (p_uid, o.c, n, o.op, nullif(d, '{}'));
    END LOOP;
    RETURN web.snapshot(p_uid) || jsonb_build_object('ids', ids);
END $$;
COMMIT;
