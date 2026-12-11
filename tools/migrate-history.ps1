<#
  Bo sung du lieu Excel nhieu thang (file *_verify.xlsx + Bill_*.xlsx) vao PostgreSQL dang dung.
    1. powershell -ExecutionPolicy Bypass -File tools\export-master-data.ps1 -History -Source "<thu muc excel>"
    2. powershell -ExecutionPolicy Bypass -File tools\migrate-history.ps1            (chi xem thu, khong ghi)
       powershell -ExecutionPolicy Bypass -File tools\migrate-history.ps1 -Apply

  - Chi THEM toa, phong, khach cu, hop dong, chi so, hoa don con thieu; khong xoa, khong ghi de (xem tools\history-merge.js).
  - Chay lai nhieu lan khong nhan doi du lieu.
  - -Paid: Excel khong co so da thu dung duoc. unknown = chua thu; settled = cac thang truoc coi nhu da thu du.
  - -ResetPaid: dua so "da thu" chep lai dang co trong database ve 0 (bo qua hoa don da sua tay).
  - Sao luu truoc, ghi trong 1 transaction, doi chieu so dong va tong tien; lech thi huy toan bo.
  File nay chi dung ky tu ASCII (PowerShell 5.1).
#>
param([string]$Config, [string]$Raw, [string]$BackupDir, [ValidateSet('unknown', 'settled')][string]$Paid = 'unknown', [switch]$ResetPaid, [switch]$Apply)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (-not $Config) { $Config = Join-Path $root 'server\config.local.json' }
if (-not $BackupDir) { $BackupDir = [IO.Path]::GetFullPath((Join-Path $root '..\aghouse_backup')) }
if (-not $Raw) { $Raw = Join-Path $BackupDir 'master-raw-history.js' }
if (-not (Test-Path $Raw)) { throw "Chua co $Raw - chay tools\export-master-data.ps1 -History truoc" }
$cfg = Get-Content $Config -Raw | ConvertFrom-Json
$conn = @('-h', $cfg.host, '-p', $cfg.port, '-U', $cfg.user, '-d', $cfg.database, '-w')
$env:PGPASSWORD = $cfg.password; $env:PGCLIENTENCODING = 'UTF8'; $env:PGOPTIONS = '-c TimeZone=Asia/Ho_Chi_Minh -c client_min_messages=warning'
$utf8 = New-Object Text.UTF8Encoding($false); $OutputEncoding = $utf8
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('aghis_' + [Guid]::NewGuid().ToString('N')); New-Item -ItemType Directory $tmp | Out-Null

function Invoke-Psql([string]$sql) {
  [IO.File]::WriteAllText("$tmp\q.sql", $sql, $utf8)
  $out = & $cfg.psql @conn -X -q -A -t -v ON_ERROR_STOP=1 -f "$tmp\q.sql"
  if ($LASTEXITCODE -ne 0) { throw 'Loi PostgreSQL (xem dong ERROR o tren). Database khong thay doi.' }
  return $out
}
try {
  # 1. Doc trang thai hien tai (kem rev de phat hien co nguoi sua giua chung)
  $st = (Invoke-Psql "WITH s AS MATERIALIZED (SELECT web.state()::text t) SELECT md5(t) || '|' || translate(encode(convert_to(t,'UTF8'),'base64'), E'\n', '') FROM s;") -split '\|'
  [IO.File]::WriteAllText("$tmp\state.js", "window.STATE=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob('$($st[1])'),c=>c.charCodeAt(0))));")

  # 2. Ghep trong Chrome/Edge an
  $browser = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $browser) { throw 'Can Chrome hoac Edge' }
  $u = { param($p) ([Uri](Get-Item -LiteralPath $p).FullName).AbsoluteUri }
  $html = "<!DOCTYPE html><meta charset=utf-8><body><script src='$(& $u $Raw)'></script><script src='$(& $u "$root\assets\master-import.js")'></script><script src='$(& $u "$PSScriptRoot\history-merge.js")'></script><script src='state.js'></script><script>" +
    "let o; try { o = HistoryMerge.run(AG_MASTER_RAW, STATE, { paid: '$Paid', resetPaid: $(([string][bool]$ResetPaid).ToLower()) }); } catch (e) { o = { error: String(e.stack || e) }; }" +
    "const p = document.createElement('pre'); p.textContent = 'AGJSON' + btoa(JSON.stringify(o).replace(/[^\x00-\x7f]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))) + 'AGEND'; document.body.appendChild(p);</script>"
  [IO.File]::WriteAllText("$tmp\x.html", $html, $utf8)
  $bp = Start-Process $browser -PassThru -RedirectStandardOutput "$tmp\out.txt" -RedirectStandardError "$tmp\err.txt" -ArgumentList '--headless=new', '--disable-gpu', '--no-first-run', '--allow-file-access-from-files', "`"--user-data-dir=$tmp\p`"", '--virtual-time-budget=20000', '--dump-dom', ([Uri]"$tmp\x.html").AbsoluteUri
  if (-not $bp.WaitForExit(90000)) { $bp.Kill(); throw 'Trinh duyet khong phan hoi' }
  $dom = ''; for ($i = 0; $i -lt 40 -and $dom -notmatch 'AGEND'; $i++) { Start-Sleep -Milliseconds 500; $dom = [string](Get-Content "$tmp\out.txt" -Raw) }
  if ($dom -notmatch 'AGJSON([A-Za-z0-9+/=]+)AGEND') { throw 'Khong ghep duoc du lieu' }
  $json = [Text.Encoding]::ASCII.GetString([Convert]::FromBase64String($Matches[1]))
  if ($json.StartsWith('{"error"')) { throw $json }
  $r = $json | ConvertFrom-Json; $s = $r.summary
  $csv = Join-Path $BackupDir 'bao-cao-migrate-history.csv'
  [IO.File]::WriteAllText($csv, "Muc,Toa,Phong,Muc kiem tra,Noi dung`r`n" + (($r.issues | ForEach-Object { ($_ | ForEach-Object { '"' + ([string]$_).Replace('"', '""') + '"' }) -join ',' }) -join "`r`n"), (New-Object Text.UTF8Encoding($true)))
  Write-Host ("Se them: {0} phong, {1} khach, {2} hop dong, {3} chi so, {4} hoa don ({5:N0} d, da thu {6:N0} d)" -f $s.rooms, $s.tenants, $s.contracts, $s.readings, $s.invoices, [decimal]$s.total, [decimal]$s.paid)
  Write-Host ("Da co san: {0} hoa don khop, {1} khac. Dua da thu ve dung: {2} hoa don. Can xem lai: {3} muc -> {4}" -f $s.matched, $s.differ, [int]$s.reset, @($r.issues).Count, $csv)
  if (-not @($r.ops).Count) { Write-Host 'Khong co gi moi de ghi.' -ForegroundColor Green; return }
  if (-not $Apply) { Write-Host 'Moi la xem thu, chua ghi. Them -Apply de ghi.' -ForegroundColor Yellow; return }

  # 3. Sao luu
  $bak = Join-Path $BackupDir ("$($cfg.database)_" + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.dump')
  & (Join-Path (Split-Path $cfg.psql) 'pg_dump.exe') @conn -Fc -f $bak
  if ($LASTEXITCODE -ne 0 -or (Get-Item $bak).Length -lt 1000) { throw 'Sao luu that bai - dung lai, chua thay doi gi' }
  Write-Host "Da sao luu: $bak"

  # 4. Ghi + doi chieu trong 1 transaction
  $lit = "'" + $json.Replace("'", "''") + "'::jsonb"; $key = "'" + ([string]$cfg.cccd_key).Replace("'", "''") + "'"
  $res = Invoke-Psql @"
BEGIN;
SELECT pg_advisory_xact_lock(7234002);
CREATE TEMP TABLE mig ON COMMIT DROP AS SELECT $lit AS j;
DO `$x`$
DECLARE uid BIGINT; own BIGINT; got TEXT; want TEXT; res JSONB;
BEGIN
  SELECT u.id INTO uid FROM users u JOIN roles r ON r.id = u.role_id WHERE r.slug = 'admin' AND u.is_active AND u.deleted_at IS NULL ORDER BY u.id LIMIT 1;
  SELECT min(id) INTO own FROM owners WHERE deleted_at IS NULL;
  SELECT web.commit(uid, jsonb_build_object('rev', '$($st[0])', 'ops', replace((j->'ops')::text, '"__OWNER__"', own::text)::jsonb), $key) INTO res FROM mig;
  UPDATE rooms r SET current_contract_id = c.id FROM contracts c WHERE c.room_id = r.id AND c.status = 'active' AND r.current_contract_id IS NULL AND r.status = 'occupied';
  UPDATE web.extras SET data = data || jsonb_build_object('items', coalesce((SELECT jsonb_agg(i) FROM jsonb_array_elements(data->'items') i WHERE i->>'source' IS DISTINCT FROM 'history'), '[]')
    || (SELECT coalesce(jsonb_agg(jsonb_build_object('level', i->0, 'building', i->1, 'room', i->2, 'field', i->3, 'message', i->4, 'value', '', 'source', 'history')), '[]') FROM mig, jsonb_array_elements(j->'issues') i))
   WHERE table_name = 'import_report' AND record_id = 0;
  SELECT concat_ws('|', jsonb_array_length(s->'buildings'), jsonb_array_length(s->'rooms'), jsonb_array_length(s->'tenants'), jsonb_array_length(s->'contracts'), jsonb_array_length(s->'vehicles'), jsonb_array_length(s->'utility_readings'), jsonb_array_length(s->'invoices'),
    (SELECT sum(total) FROM invoices WHERE deleted_at IS NULL), (SELECT sum(paid) FROM invoices WHERE deleted_at IS NULL)) INTO got FROM (SELECT web.state()::jsonb s) q;
  SELECT j->>'expect' INTO want FROM mig;
  IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'doi chieu lech: database % / excel %', got, want; END IF;
END `$x`$;
SELECT j->>'expect' FROM mig;
COMMIT;
"@
  $res = ($res | Where-Object { $_ -match '\|' } | Select-Object -Last 1) -split '\|'
  Write-Host 'Da ghi xong, khop voi Excel. Database hien co:' -ForegroundColor Green
  $names = 'Toa nha', 'Phong', 'Khach thue', 'Hop dong', 'Xe', 'Chi so dien nuoc', 'Hoa don', 'Tong hoa don', 'Tong da thu'
  for ($i = 0; $i -lt $names.Count; $i++) { Write-Host ('  {0,-18}{1,16:N0}' -f $names[$i], [decimal]$res[$i]) }
} finally {
  $env:PGPASSWORD = $null; $env:PGOPTIONS = $null
  Start-Sleep -Milliseconds 500; Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
