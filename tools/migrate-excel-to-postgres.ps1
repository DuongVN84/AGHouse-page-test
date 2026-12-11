<#
  Chuyen du lieu Excel (assets/master-raw.js) vao PostgreSQL.
    powershell -ExecutionPolicy Bypass -File tools\migrate-excel-to-postgres.ps1 [-Replace]

  - Dung chung bo loc MasterImport voi website, ghi qua web.commit() (cung duong ghi cua website).
  - Luon sao luu ca database truoc (pg_dump) vao -BackupDir (nam ngoai repo vi repo cong khai).
  - Tat ca trong 1 transaction: loi o dau thi database giu nguyen nhu cu.
  - Database da co toa nha -> dung lai, tru khi them -Replace (xoa toa, phong, khach, hop dong, hoa don... cu;
    giu nguyen tai khoan, phan quyen, chu nha). Neu du lieu cu da duoc sua qua website -> can them -Force.
  File nay chi dung ky tu ASCII (PowerShell 5.1).
#>
param([string]$Config, [string]$BackupDir, [switch]$Replace, [switch]$Force)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (-not $Config) { $Config = Join-Path $root 'server\config.local.json' }
if (-not $BackupDir) { $BackupDir = [IO.Path]::GetFullPath((Join-Path $root '..\aghouse_backup')) }
$cfg = Get-Content $Config -Raw | ConvertFrom-Json
$conn = @('-h', $cfg.host, '-p', $cfg.port, '-U', $cfg.user, '-d', $cfg.database, '-w')
$env:PGPASSWORD = $cfg.password; $env:PGCLIENTENCODING = 'UTF8'; $env:PGOPTIONS = '-c TimeZone=Asia/Ho_Chi_Minh -c client_min_messages=warning'
$OutputEncoding = New-Object Text.UTF8Encoding($false)
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('agmig_' + [Guid]::NewGuid().ToString('N')); New-Item -ItemType Directory $tmp | Out-Null

function Invoke-Psql([string]$sql) {
  $out = $sql | & $cfg.psql @conn -X -q -A -t -v ON_ERROR_STOP=1 -f -
  if ($LASTEXITCODE -ne 0) { throw 'Loi PostgreSQL (xem dong ERROR o tren). Database khong thay doi.' }
  return $out
}
try {
  # 1. Chay MasterImport trong Chrome/Edge an -> danh sach lenh ghi (JSON chi gom ky tu ASCII)
  $browser = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $browser) { throw 'Can Chrome hoac Edge de doc du lieu Excel' }
  $assets = ([Uri](Join-Path $root 'assets')).AbsoluteUri
  $html = @'
<!DOCTYPE html><meta charset="utf-8"><body><script src="__A__/master-raw.js"></script><script src="__A__/master-import.js"></script><script>
let out;
try {
  const m = MasterImport.build(AG_MASTER_RAW), ops = [];
  const P = { buildings: 'b', rooms: 'r', tenants: 't', contracts: 'c', vehicles: 'v', tamtru_records: 'tt', utility_readings: 'u', invoices: 'i' };
  const REF = { building_id: 'b', room_id: 'r', tenant_id: 't', contract_id: 'c' }; // id tam phai la chuoi, khong trung giua cac bang
  Object.keys(P).forEach(c => m[c].forEach(({ id, current_contract_id, owner_id, ...data }) => {
    Object.keys(REF).forEach(k => { if (data[k] !== undefined && data[k] !== null) data[k] = REF[k] + ':' + data[k]; });
    if (owner_id !== undefined) data.owner_id = '__OWNER__';
    ops.push({ c, op: 'create', id: P[c] + ':' + id, data });
  }));
  const mode = (k) => { const a = m.buildings.map(b => b[k]).filter(Boolean), n = (v) => a.filter(x => x === v).length; return a.sort((x, y) => n(y) - n(x))[0]; };
  ops.push({ c: 'settings', op: 'update', id: '0', data: { default_elec_price: mode('elec_price') || 3500, default_water_price_person: mode('water_price') || 100000 } });
  const sum = (a, k) => a.reduce((s, x) => s + (Number(x[k]) || 0), 0);
  out = { ops, report: m.report, exported_at: AG_MASTER_RAW.exported_at, expect: [m.buildings, m.rooms, m.tenants, m.contracts, m.vehicles, m.utility_readings, m.invoices].map(a => a.length)
    .concat(sum(m.contracts, 'rent'), sum(m.contracts, 'deposit'), sum(m.invoices, 'total'), sum(m.invoices, 'paid')).join('|') };
} catch (e) { out = { error: String(e) }; }
const pre = document.createElement('pre'); pre.textContent = 'AGJSON' + btoa(JSON.stringify(out).replace(/[^\x00-\x7f]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))) + 'AGEND'; document.body.appendChild(pre);
</script>
'@
  [IO.File]::WriteAllText("$tmp\x.html", $html.Replace('__A__', $assets))
  $bp = Start-Process $browser -PassThru -RedirectStandardOutput "$tmp\out.txt" -RedirectStandardError "$tmp\err.txt" -ArgumentList '--headless=new', '--disable-gpu', '--no-first-run', '--allow-file-access-from-files', "`"--user-data-dir=$tmp\p`"", '--virtual-time-budget=10000', '--dump-dom', ([Uri]"$tmp\x.html").AbsoluteUri
  if (-not $bp.WaitForExit(60000)) { $bp.Kill(); throw 'Trinh duyet khong phan hoi' }
  $dom = ''; for ($i = 0; $i -lt 40 -and $dom -notmatch 'AGEND'; $i++) { Start-Sleep -Milliseconds 500; $dom = [string](Get-Content "$tmp\out.txt" -Raw) } # tien trinh con con giu file
  if ($dom -notmatch 'AGJSON([A-Za-z0-9+/=]+)AGEND') { throw 'Khong doc duoc du lieu Excel (assets\master-raw.js)' }
  $json = [Text.Encoding]::ASCII.GetString([Convert]::FromBase64String($Matches[1]))
  if ($json.StartsWith('{"error"')) { throw $json }
  $lit = "'" + $json.Replace("'", "''") + "'::jsonb"; $key = "'" + ([string]$cfg.cccd_key).Replace("'", "''") + "'"

  # 2. Cap nhat schema "web", kiem tra du lieu dang co
  & $cfg.psql @conn -X -q -v ON_ERROR_STOP=1 -f (Join-Path $root 'server\schema.sql') | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Khong cap nhat duoc schema web' }
  $have = [int](Invoke-Psql 'SELECT count(*) FROM buildings;')
  if ($have -and -not $Replace) { throw "Database dang co $have toa nha. Them -Replace de thay bang du lieu Excel." }
  $edited = [int](Invoke-Psql "SELECT count(*) FROM audit_logs WHERE action <> 'login';")
  if ($have -and $edited -and -not $Force) { throw "Du lieu cu da duoc sua $edited lan qua website. Kiem tra ky, roi them -Force neu van muon thay." }

  # 3. Sao luu
  New-Item -ItemType Directory -Force $BackupDir | Out-Null
  $bak = Join-Path $BackupDir ("$($cfg.database)_" + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.dump')
  & (Join-Path (Split-Path $cfg.psql) 'pg_dump.exe') @conn -Fc -f $bak
  if ($LASTEXITCODE -ne 0 -or (Get-Item $bak).Length -lt 1000) { throw 'Sao luu that bai - dung lai, chua thay doi gi' }
  Write-Host "Da sao luu: $bak"

  # 4. Xoa cu + ghi moi + doi chieu, tat ca trong 1 transaction
  $sql = @"
BEGIN;
SELECT pg_advisory_xact_lock(7234002);
CREATE TEMP TABLE mig ON COMMIT DROP AS SELECT $lit AS j;
UPDATE rooms SET current_contract_id = NULL WHERE current_contract_id IS NOT NULL;
DELETE FROM invoices; DELETE FROM contracts; DELETE FROM tenants; DELETE FROM issues; DELETE FROM finance_entries; DELETE FROM buildings;
DELETE FROM web.contract_docs; DELETE FROM web.extras WHERE table_name <> 'owners';
DO `$x`$
DECLARE uid BIGINT; own BIGINT; got TEXT; want TEXT;
BEGIN
  SELECT u.id INTO uid FROM users u JOIN roles r ON r.id = u.role_id WHERE r.slug = 'admin' AND u.is_active AND u.deleted_at IS NULL ORDER BY u.id LIMIT 1;
  SELECT min(id) INTO own FROM owners WHERE deleted_at IS NULL;
  IF uid IS NULL OR own IS NULL THEN RAISE EXCEPTION 'can it nhat 1 tai khoan admin va 1 chu nha'; END IF;
  PERFORM web.commit(uid, jsonb_build_object('rev', md5(web.state()::text), 'ops', replace((j->'ops')::text, '"__OWNER__"', own::text)::jsonb), $key) FROM mig;
  UPDATE rooms r SET current_contract_id = c.id FROM contracts c WHERE c.room_id = r.id AND c.status = 'active';
  UPDATE buildings b SET floors = NULL FROM mig, jsonb_array_elements(j->'ops') x WHERE x->>'c' = 'buildings' AND x #>> '{data,code}' = b.code AND x #>> '{data,floors}' IS NULL;
  INSERT INTO web.extras SELECT 'import_report', 0, j->'report' FROM mig;
  SELECT concat_ws('|', (SELECT count(*) FROM buildings), (SELECT count(*) FROM rooms), (SELECT count(*) FROM tenants), (SELECT count(*) FROM contracts), (SELECT count(*) FROM vehicles),
    (SELECT count(*) FROM utility_readings), (SELECT count(*) FROM invoices), (SELECT sum(rent) FROM contracts), (SELECT sum(deposit) FROM contracts), (SELECT sum(total) FROM invoices), (SELECT sum(paid) FROM invoices)) INTO got;
  SELECT j->>'expect' INTO want FROM mig;
  IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'doi chieu lech: database % / excel %', got, want; END IF;
END `$x`$;
SELECT j->>'expect' FROM mig;
COMMIT;
"@
  $res = (Invoke-Psql $sql | Where-Object { $_ -match '\|' } | Select-Object -Last 1) -split '\|'
  Write-Host 'Da chuyen xong, khop voi Excel:' -ForegroundColor Green
  $names = 'Toa nha', 'Phong', 'Khach thue', 'Hop dong', 'Xe', 'Chi so dien nuoc', 'Hoa don', 'Tong gia thue', 'Tong tien coc', 'Tong hoa don', 'Tong da thu'
  for ($i = 0; $i -lt $names.Count; $i++) { Write-Host ('  {0,-18}{1,16:N0}' -f $names[$i], [decimal]$res[$i]) }
  Write-Host "Khoi phuc neu can: pg_restore --clean --if-exists -d $($cfg.database) `"$bak`""
} finally {
  $env:PGPASSWORD = $null; $env:PGOPTIONS = $null
  Start-Sleep -Milliseconds 500; Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
