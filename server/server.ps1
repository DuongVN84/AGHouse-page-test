<#
  AG^House - May chu noi website voi PostgreSQL (chi nghe tren localhost).
  Khong can cai them gi: PowerShell 5.1 + psql.exe cua PostgreSQL.

  Chay:  start-database.cmd   (hoac: powershell -ExecutionPolicy Bypass -File server\server.ps1)
  Cau hinh: server\config.local.json (tu tao lan dau, KHONG commit - co mat khau DB va khoa ma hoa CCCD)

  Chi phuc vu index.html, login.html, /pages va /assets. Khi phuc vu HTML, chen server\client.js
  de website doc/ghi PostgreSQL thay cho localStorage. Ban tren GitHub Pages khong bi anh huong.
  File chi dung ky tu ASCII (PowerShell 5.1 doc file khong BOM theo ANSI).
#>
param([string]$Config = (Join-Path $PSScriptRoot 'config.local.json'), [switch]$NoBrowser, [switch]$SetPassword)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')).TrimEnd('\')
$utf8 = New-Object Text.UTF8Encoding($false)

function New-Secret([int]$n) {
  $b = New-Object byte[] $n; $rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $rng.GetBytes($b); $rng.Dispose()
  return -join ($b | ForEach-Object { $_.ToString('x2') })
}
if (-not (Test-Path $Config)) {
  $c = Get-Content (Join-Path $PSScriptRoot 'config.example.json') -Raw | ConvertFrom-Json
  $sec = Read-Host "Mat khau PostgreSQL cua user '$($c.user)'" -AsSecureString
  $c.password = (New-Object Net.NetworkCredential('', $sec)).Password
  $c.cccd_key = New-Secret 32
  [IO.File]::WriteAllText($Config, ($c | ConvertTo-Json), $utf8)
}
$cfg = [IO.File]::ReadAllText($Config, $utf8) | ConvertFrom-Json
$psql = $cfg.psql
if (-not (Test-Path $psql)) { throw "Khong thay psql.exe: $psql (sua trong $Config)" }

# Chay SQL qua stdin cua psql. Tra ve @{ ok; out; state; message; detail; constraint }
function Invoke-Sql([string]$sql, [string]$file) {
  $si = New-Object Diagnostics.ProcessStartInfo $psql
  $si.Arguments = "-w -X -q -A -t -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -h $($cfg.host) -p $($cfg.port) -U $($cfg.user) -d $($cfg.database) -f " + $(if ($file) { '"' + $file + '"' } else { '-' })
  $si.UseShellExecute = $false; $si.CreateNoWindow = $true
  $si.RedirectStandardInput = $true; $si.RedirectStandardOutput = $true; $si.RedirectStandardError = $true
  $si.StandardOutputEncoding = $utf8; $si.StandardErrorEncoding = $utf8
  $si.EnvironmentVariables['PGPASSWORD'] = [string]$cfg.password
  $si.EnvironmentVariables['PGCLIENTENCODING'] = 'UTF8'
  $si.EnvironmentVariables['PGCONNECT_TIMEOUT'] = '5'
  $si.EnvironmentVariables['PGOPTIONS'] = '-c TimeZone=Asia/Ho_Chi_Minh -c standard_conforming_strings=on'
  $p = [Diagnostics.Process]::Start($si)
  $out = $p.StandardOutput.ReadToEndAsync(); $err = $p.StandardError.ReadToEndAsync()
  try { if ($sql) { $b = $utf8.GetBytes($sql); $p.StandardInput.BaseStream.Write($b, 0, $b.Length); $p.StandardInput.BaseStream.Flush() } } catch {}
  try { $p.StandardInput.Close() } catch {}
  $p.WaitForExit()
  $r = @{ ok = ($p.ExitCode -eq 0); out = $out.Result.Trim(); state = ''; message = ''; detail = ''; constraint = '' }
  if (-not $r.ok) {
    $e = $err.Result
    if ($e -match '(?m)ERROR:\s+(\w{5}):\s+(.*?)\r?$') { $r.state = $Matches[1]; $r.message = $Matches[2] } else { $r.state = 'NODB'; $r.message = $e.Trim() }
    if ($e -match '(?m)^DETAIL:\s+(.*?)\r?$') { $r.detail = $Matches[1] }
    if ($e -match '(?m)^CONSTRAINT NAME:\s+(.*?)\r?$') { $r.constraint = $Matches[1] }
  }
  $p.Dispose()
  return $r
}

# Phien psql giu mo suot thoi gian chay (moi lenh API ~1 ms thay vi ~500 ms tao tien trinh psql moi).
# Tat bang "persistent_sql": false trong config.local.json -> quay lai cach cu (moi lenh 1 tien trinh).
# Chi dung cho lenh 1 cau SELECT; file schema van chay qua Invoke-Sql o tren (can ON_ERROR_STOP).
Add-Type -Language CSharp -TypeDefinition @'
using System; using System.Diagnostics; using System.Text; using System.Threading; using System.Collections.Concurrent;
public class AgPsqlSession {
  Process p; BlockingCollection<string> err; long seq; readonly ProcessStartInfo si; readonly string nonce;
  public AgPsqlSession(ProcessStartInfo info) { si = info; nonce = Guid.NewGuid().ToString("N").Substring(0, 12); }
  public bool Alive { get { return p != null && !p.HasExited; } }
  void Start() {
    Stop(); err = new BlockingCollection<string>();
    p = Process.Start(si); var q = err; var e = p.StandardError;
    var t = new Thread(() => { try { string l; while ((l = e.ReadLine()) != null) q.Add(l); } catch {} try { q.Add(null); } catch {} });
    t.IsBackground = true; t.Start();
  }
  public void Stop() { try { if (p != null && !p.HasExited) { p.StandardInput.Close(); if (!p.WaitForExit(2000)) p.Kill(); } } catch {} p = null; }
  // Tra ve { out, err, dead }: dead = "1" khi psql chet giua chung (ket qua lenh khong xac dinh)
  public string[] Query(string sql) {
    if (!Alive) Start();
    string m = "__AG_END_" + nonce + "_" + (++seq) + "__";
    var o = new StringBuilder(); var x = new StringBuilder();
    try {
      byte[] b = new UTF8Encoding(false).GetBytes(sql + "\n\\warn " + m + "\n\\echo " + m + "\n");
      p.StandardInput.BaseStream.Write(b, 0, b.Length); p.StandardInput.BaseStream.Flush();
      string l; bool done = false;
      while ((l = p.StandardOutput.ReadLine()) != null) { if (l == m) { done = true; break; } o.AppendLine(l); }
      while (done) { if (!err.TryTake(out l, 30000) || l == null) { done = false; break; } if (l == m) break; x.AppendLine(l); }
      if (!done) { while (err.TryTake(out l, 200) && l != null) x.AppendLine(l); Stop(); return new string[] { o.ToString(), x.ToString(), "1" }; }
    } catch (Exception ex) { Stop(); return new string[] { o.ToString(), x.ToString() + ex.Message, "1" }; }
    return new string[] { o.ToString(), x.ToString(), "" };
  }
}
'@
$pgSession = $null
if ($cfg.persistent_sql -ne $false) {
  $si = New-Object Diagnostics.ProcessStartInfo $psql
  $si.Arguments = "-w -X -q -A -t -v VERBOSITY=verbose -h $($cfg.host) -p $($cfg.port) -U $($cfg.user) -d $($cfg.database)"
  $si.UseShellExecute = $false; $si.CreateNoWindow = $true
  $si.RedirectStandardInput = $true; $si.RedirectStandardOutput = $true; $si.RedirectStandardError = $true
  $si.StandardOutputEncoding = $utf8; $si.StandardErrorEncoding = $utf8
  $si.EnvironmentVariables['PGPASSWORD'] = [string]$cfg.password
  $si.EnvironmentVariables['PGCLIENTENCODING'] = 'UTF8'
  $si.EnvironmentVariables['PGCONNECT_TIMEOUT'] = '5'
  $si.EnvironmentVariables['PGOPTIONS'] = '-c TimeZone=Asia/Ho_Chi_Minh -c standard_conforming_strings=on'
  $pgSession = New-Object AgPsqlSession $si
}
# Lenh API (1 cau SQL). $retry: chi cho lenh doc - chay lai 1 lan neu ket noi vua rot (vd PostgreSQL khoi dong lai).
function Invoke-Q([string]$sql, [switch]$retry) {
  if (-not $pgSession) { return Invoke-Sql $sql }
  $a = $pgSession.Query($sql)
  if ($a[2] -and $retry) { $a = $pgSession.Query($sql) }
  $e = $a[1]
  $r = @{ ok = $true; out = $a[0].Trim(); state = ''; message = ''; detail = ''; constraint = '' }
  if ($a[2] -or $e -match '(?m)(^|: )(ERROR|FATAL|PANIC):') {
    $r.ok = $false; $r.out = ''
    if ($e -match '(?m)ERROR:\s+(\w{5}):\s+(.*?)\r?$') { $r.state = $Matches[1]; $r.message = $Matches[2] } else { $r.state = 'NODB'; $r.message = $e.Trim() }
    if ($e -match '(?m)^DETAIL:\s+(.*?)\r?$') { $r.detail = $Matches[1] }
    if ($e -match '(?m)^CONSTRAINT NAME:\s+(.*?)\r?$') { $r.constraint = $Matches[1] }
  }
  return $r
}
# Chuoi -> literal SQL an toan (standard_conforming_strings = on: chi can nhan doi dau nhay)
function Quote-Sql([string]$s) { return "'" + $s.Replace("`0", '').Replace("'", "''") + "'" }

$r = Invoke-Sql '' (Join-Path $PSScriptRoot 'schema.sql')
if (-not $r.ok) { Write-Host "KHONG KET NOI DUOC PostgreSQL $($cfg.user)@$($cfg.host):$($cfg.port)/$($cfg.database)" -ForegroundColor Red; Write-Host "$($r.state) $($r.message)"; exit 1 }

# Module Zalo (docs/zalo-integration.md). Loi o day khong duoc lam dung website: chi tat muc Zalo.
$zalo = $null
if ($cfg.zalo -and $cfg.zalo.enabled -eq $false) { Write-Host "Module Zalo dang tat (zalo.enabled = false trong config.local.json)" -ForegroundColor DarkGray }
else { try {
  . (Join-Path $PSScriptRoot 'zalo-lib.ps1')
  if (Add-ZaloConfigDefaults $cfg $Config $utf8) { $cfg = [IO.File]::ReadAllText($Config, $utf8) | ConvertFrom-Json }
  $r = Invoke-Sql '' (Join-Path $PSScriptRoot 'zalo-schema.sql')
  if ($r.ok) { $zalo = Get-ZaloConfig $cfg; $zaloPub = Get-ZaloPublicCfg $zalo (Get-TelegramConfig $cfg) }
  else { Write-Host "Module Zalo tam tat: zalo-schema.sql loi ($($r.state) $($r.message))" -ForegroundColor Yellow }
} catch { Write-Host "Module Zalo tam tat: $($_.Exception.Message)" -ForegroundColor Yellow } }

if ($SetPassword) {
  $email = Read-Host 'Email tai khoan (vd admin@aghouse.vn)'
  $a = (New-Object Net.NetworkCredential('', (Read-Host 'Mat khau moi (it nhat 8 ky tu)' -AsSecureString))).Password
  $b = (New-Object Net.NetworkCredential('', (Read-Host 'Nhap lai' -AsSecureString))).Password
  if ($a -cne $b) { Write-Host 'Hai lan nhap khong giong nhau.' -ForegroundColor Red; exit 1 }
  if ($a.Length -lt 8) { Write-Host 'Mat khau qua ngan.' -ForegroundColor Red; exit 1 }
  $r = Invoke-Sql ("UPDATE public.users SET password_hash = web.hash_password(" + (Quote-Sql $a) + ") WHERE lower(email) = lower(" + (Quote-Sql $email) + ") AND deleted_at IS NULL RETURNING email;")
  if ($r.ok -and $r.out) { Write-Host "Da dat mat khau cho $($r.out)" -ForegroundColor Green; exit 0 }
  Write-Host "Khong tim thay tai khoan $email. $($r.message)" -ForegroundColor Red; exit 1
}

$sessions = @{}     # token -> @{ uid; expires }
$ttl = [TimeSpan]::FromHours(8)
$mime = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8'; '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.ico' = 'image/x-icon' }
$origin = "http://localhost:$($cfg.web_port)"
# Trien khai tren ten mien (sau reverse proxy HTTPS): "public_origin": "https://quanly.ten-mien.vn".
# May chu van chi nghe tren localhost; proxy phai dat Host = localhost:<web_port>.
$publicOrigin = if ($cfg.public_origin) { ([string]$cfg.public_origin).TrimEnd('/') } else { '' }
$allowedOrigins = @($origin) + @($publicOrigin | Where-Object { $_ })
$cookieFlags = 'Path=/; HttpOnly; SameSite=Strict' + $(if ($publicOrigin -like 'https://*') { '; Secure' } else { '' })
# Chong do mat khau: dem lan sai theo email va theo IP trong 15 phut (khong Start-Sleep - may chu don luong)
$failWin = [TimeSpan]::FromMinutes(15); $failMaxEmail = 5; $failMaxIp = 20
$fails = @{}        # 'e:<email>' / 'i:<ip>' -> List[DateTime]
function Get-ClientIp($req) {
  $ip = [string]$req.RemoteEndPoint.Address
  # Chi tin X-Forwarded-For khi yeu cau den tu proxy tren chinh may nay
  if ($publicOrigin -and $req.IsLocal -and $req.Headers['X-Forwarded-For']) { $ip = ($req.Headers['X-Forwarded-For'] -split ',')[-1].Trim() }
  return $ip
}
function Get-FailCount([string]$k) {
  $l = $fails[$k]; if (-not $l) { return 0 }
  $cut = [DateTime]::UtcNow - $failWin; [void]$l.RemoveAll([Predicate[DateTime]] { param($t) $t -lt $cut })
  if ($l.Count -eq 0) { $fails.Remove($k) }
  return $l.Count
}
function Add-Fail([string]$k) {
  if (-not $fails[$k]) { $fails[$k] = New-Object 'Collections.Generic.List[DateTime]' }
  $fails[$k].Add([DateTime]::UtcNow)
}
function Clear-Expired {
  $now = [DateTime]::UtcNow
  @($sessions.Keys) | Where-Object { $sessions[$_].expires -lt $now } | ForEach-Object { $sessions.Remove($_) }
  @($fails.Keys) | ForEach-Object { [void](Get-FailCount $_) }
}

function Send-Bytes($ctx, [int]$status, [string]$type, [byte[]]$bytes, [string]$cache = 'no-store') {
  $res = $ctx.Response
  $res.StatusCode = $status; $res.ContentType = $type
  $res.Headers['Cache-Control'] = $cache; $res.Headers['X-Content-Type-Options'] = 'nosniff'; $res.Headers['X-Frame-Options'] = 'SAMEORIGIN'
  $res.ContentLength64 = $bytes.Length
  if ($ctx.Request.HttpMethod -ne 'HEAD') { $res.OutputStream.Write($bytes, 0, $bytes.Length) }
  $res.Close()
}
function Send-Json($ctx, [int]$status, [string]$json) { Send-Bytes $ctx $status 'application/json; charset=utf-8' ($utf8.GetBytes($json)) }
function Send-Error($ctx, [int]$status, $r) {
  Send-Json $ctx $status (@{ error = @{ code = $r.state; message = $r.message; detail = $r.detail; constraint = $r.constraint } } | ConvertTo-Json -Compress)
}
function Send-SqlResult($ctx, $r) {
  if ($r.ok) { Send-Json $ctx 200 $r.out; return }
  $map = @{ AG401 = 401; AG403 = 403; AG409 = 409; NODB = 503 }
  $st = $map[$r.state]; if (-not $st) { $st = 422 }
  if ($st -ge 422) { Write-Host ("  ! {0} {1}" -f $r.state, $r.message) -ForegroundColor Yellow }
  Send-Error $ctx $st $r
}

function Invoke-Api($ctx, [string]$path) {
  $req = $ctx.Request
  $ck = $req.Cookies['ag_session']; $token = if ($ck) { $ck.Value } else { '' }
  $s = if ($token) { $sessions[$token] } else { $null }
  if ($s -and $s.expires -lt [DateTime]::UtcNow) { $sessions.Remove($token); $s = $null }
  $body = ''
  if ($req.HttpMethod -eq 'POST') {
    # Chan trang web khac gui lenh thay nguoi dung
    if ($req.Headers['X-AG-Client'] -ne '1' -or ($req.Headers['Origin'] -and $allowedOrigins -notcontains $req.Headers['Origin'])) { Send-Error $ctx 403 @{ state = 'ORIGIN' }; return }
    if ($req.ContentLength64 -gt 10MB) { Send-Error $ctx 413 @{ state = 'TOO_LARGE' }; return }
    $sr = New-Object IO.StreamReader($req.InputStream, $utf8); $body = $sr.ReadToEnd(); $sr.Dispose()
  }
  $route = "$($req.HttpMethod) $path"
  if ($route -eq 'POST /api/login') {
    $em = ''; try { $em = ([string](ConvertFrom-Json $body).email).Trim().ToLower() } catch {}
    $ke = "e:$em"; $ki = 'i:' + (Get-ClientIp $req)
    if ((Get-FailCount $ke) -ge $failMaxEmail -or (Get-FailCount $ki) -ge $failMaxIp) {
      Write-Host ("  ! dang nhap bi khoa tam: {0} / {1}" -f $em, $ki) -ForegroundColor Yellow
      Send-Error $ctx 429 @{ state = 'LOCKED' }; return
    }
    $r = Invoke-Q ('SELECT web.login(' + (Quote-Sql $body) + '::jsonb);')
    if (-not $r.ok) { Send-SqlResult $ctx $r; return }
    if (-not $r.out) { Add-Fail $ke; Add-Fail $ki; Send-Error $ctx 401 @{ state = 'INVALID' }; return }
    $fails.Remove($ke); Clear-Expired
    $t = New-Secret 32
    $sessions[$t] = @{ uid = [long]$r.out; expires = [DateTime]::UtcNow + $ttl }
    $ctx.Response.Headers.Add('Set-Cookie', "ag_session=$t; $cookieFlags")
    Send-SqlResult $ctx (Invoke-Q "SELECT web.snapshot($([long]$r.out));" -retry); return
  }
  if ($route -eq 'POST /api/logout') {
    if ($token) { $sessions.Remove($token) }
    $ctx.Response.Headers.Add('Set-Cookie', "ag_session=; $cookieFlags; Max-Age=0")
    Send-Json $ctx 200 '{}'; return
  }
  if (-not $s) { Send-Error $ctx 401 @{ state = 'AG401' }; return }
  $s.expires = [DateTime]::UtcNow + $ttl
  if ($route -eq 'GET /api/state') { Send-SqlResult $ctx (Invoke-Q "SELECT web.snapshot($($s.uid));" -retry); return }
  if ($route -eq 'GET /api/secret') {
    $kind = [string]$req.QueryString['kind']; $id = [string]$req.QueryString['id']
    if ($kind -notmatch '^(tenant|doc|owner|receipt)$' -or $id -notmatch '^\d{1,18}$') { Send-Error $ctx 400 @{ state = 'AG400' }; return }
    Send-SqlResult $ctx (Invoke-Q -retry ("SELECT web.secret($($s.uid), '$kind', $id, " + (Quote-Sql $cfg.cccd_key) + ');')); return
  }
  if ($route -eq 'POST /api/changes') {
    Send-SqlResult $ctx (Invoke-Q ("SELECT web.commit($($s.uid), " + (Quote-Sql $body) + '::jsonb, ' + (Quote-Sql $cfg.cccd_key) + ');')); return
  }
  if ($route -eq 'POST /api/zalo') {
    if (-not $zalo) { Send-Error $ctx 503 @{ state = 'ZALO_OFF'; message = 'Module Zalo chua san sang, xem cua so may chu' }; return }
    Send-SqlResult $ctx (Invoke-Q ("SELECT web.zalo($($s.uid), " + (Quote-Sql $body) + '::jsonb, ' + (Quote-Sql $zalo.token_key) + ', ' + (Quote-Sql $zaloPub) + '::jsonb);')); return
  }
  Send-Error $ctx 404 @{ state = 'NOT_FOUND' }
}

function Invoke-Static($ctx, [string]$path) {
  if ($path -eq '/') { $path = '/index.html' }
  if ($path -eq '/server/client.js') { Send-Bytes $ctx 200 $mime['.js'] ([IO.File]::ReadAllBytes((Join-Path $PSScriptRoot 'client.js'))); return }
  # Du lieu Excel khong dung khi da co PostgreSQL - khong phat ra ngoai
  if ($path -eq '/assets/master-raw.js') { Send-Bytes $ctx 200 $mime['.js'] ($utf8.GetBytes('/* PostgreSQL mode */')); return }
  $full = [IO.Path]::GetFullPath((Join-Path $root $path.TrimStart('/').Replace('/', '\')))
  $rel = if ($full.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase)) { $full.Substring($root.Length + 1) } else { '' }
  $type = $mime[[IO.Path]::GetExtension($full).ToLower()]
  if ($rel -notmatch '^(index\.html|login\.html|pages\\[\w-]+\.html|assets\\[\w\\.-]+)$' -or -not $type -or -not [IO.File]::Exists($full)) {
    Send-Bytes $ctx 404 'text/plain; charset=utf-8' ($utf8.GetBytes('404')); return
  }
  if (-not $full.EndsWith('.html')) {
    # JS/CSS/anh: trinh duyet giu ban sao, hoi lai moi lan (no-cache); file khong doi -> 304, khong gui lai noi dung
    $lm = [IO.File]::GetLastWriteTimeUtc($full).ToString('R'); $ims = $ctx.Request.Headers['If-Modified-Since']
    $ctx.Response.Headers['Last-Modified'] = $lm
    if ($ims -eq $lm) { Send-Bytes $ctx 304 $type (New-Object byte[] 0) 'no-cache'; return }
    Send-Bytes $ctx 200 $type ([IO.File]::ReadAllBytes($full)) 'no-cache'; return
  }
  $bytes = [IO.File]::ReadAllBytes($full)
  if ($full.EndsWith('.html')) {
    $html = $utf8.GetString($bytes); $i = $html.IndexOf('</head>')
    $bytes = $utf8.GetBytes($html.Insert($i, '<script src="/server/client.js"></script>'))
  }
  Send-Bytes $ctx 200 $type $bytes
}

$listener = New-Object Net.HttpListener
$listener.Prefixes.Add("$origin/")
try { $listener.Start() } catch { Write-Host "Cong $($cfg.web_port) dang ban (may chu da chay roi?). $($_.Exception.Message)" -ForegroundColor Red; exit 1 }
Write-Host "PostgreSQL: $($cfg.user)@$($cfg.host):$($cfg.port)/$($cfg.database)" -ForegroundColor Green
Write-Host "Website   : $origin/   (giu cua so nay mo; Ctrl+C de dung)" -ForegroundColor Green
if (-not $NoBrowser) { Start-Process "$origin/" }
try {
  while ($listener.IsListening) {
    $task = $listener.GetContextAsync()
    while (-not $task.Wait(300)) {}      # cho phep Ctrl+C
    $ctx = $task.Result
    try {
      $path = $ctx.Request.Url.AbsolutePath
      if ($path.StartsWith('/api/')) { Invoke-Api $ctx $path } else { Invoke-Static $ctx ([Uri]::UnescapeDataString($path)) }
    } catch {
      Write-Host "  ! $($_.Exception.Message)" -ForegroundColor Yellow
      try { $ctx.Response.StatusCode = 500; $ctx.Response.Close() } catch {}
    }
  }
} finally { $listener.Close(); if ($pgSession) { $pgSession.Stop() } }
