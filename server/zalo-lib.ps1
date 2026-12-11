<#
  AG^House - thu vien dung chung cho module Zalo (server.ps1, zalo-worker.ps1, zalo-mock.ps1).
  File chi dung ky tu ASCII (PowerShell 5.1 doc file khong BOM theo ANSI).

  Cau hinh nam trong server\config.local.json, muc "zalo" (git-ignore, KHONG commit):
    mode          "mock" (Zalo gia lap tren may, mac dinh) | "live" (Zalo that)
    app_id        App ID tren developers.zalo.me          (tuong duong ZALO_APP_ID)
    app_secret    Khoa bi mat cua ung dung                (ZALO_APP_SECRET)
    oa_secret_key Khoa bi mat OA dung kiem tra chu ky webhook (ZALO_WEBHOOK_SECRET)
    public_url    Dia chi HTTPS cong khai tro ve worker, vd https://zalo.ten-mien.vn (ZALO_REDIRECT_URI = public_url + /zalo/oauth/callback)
    worker_port   Cong worker nghe tren localhost (mac dinh 8090)
    mock_port     Cong Zalo gia lap (mac dinh 8091)
    token_key     Khoa ma hoa token trong CSDL, tu sinh lan dau (ZALO_ENCRYPTION_KEY). Mat khoa = phai ket noi lai OA.
#>

function Get-ZaloConfig($cfg) {
  $z = $cfg.zalo
  if (-not $z) { return $null }
  $mode = if ($z.mode -eq 'live') { 'live' } else { 'mock' }
  $mock = $mode -eq 'mock'
  $mp = if ($z.mock_port) { [int]$z.mock_port } else { 8091 }
  $wp = if ($z.worker_port) { [int]$z.worker_port } else { 8090 }
  $pub = if ($z.public_url) { ([string]$z.public_url).TrimEnd('/') } else { "http://localhost:$wp" }
  $m = "http://localhost:$mp"
  $r = @{
    mode = $mode; mock = $mock; worker_port = $wp; mock_port = $mp; public_url = $pub
    app_id        = $(if ($mock -and -not $z.app_id) { '1000000000000000001' } else { [string]$z.app_id })
    app_secret    = $(if ($mock -and -not $z.app_secret) { 'mock-app-secret' } else { [string]$z.app_secret })
    oa_secret_key = $(if ($mock -and -not $z.oa_secret_key) { 'mock-oa-secret' } else { [string]$z.oa_secret_key })
    token_key     = [string]$z.token_key
    redirect_uri  = "$pub/zalo/oauth/callback"
    auth_url      = $(if ($mock) { "$m/v4/oa/permission" } elseif ($z.auth_url) { [string]$z.auth_url } else { 'https://oauth.zaloapp.com/v4/oa/permission' })
    oauth_base    = $(if ($mock) { $m } else { 'https://oauth.zaloapp.com' })
    openapi_base  = $(if ($mock) { $m } else { 'https://openapi.zalo.me' })
    business_base = $(if ($mock) { $m } else { 'https://business.openapi.zalo.me' })
    mock_admin_phone = $(if ($z.mock_admin_phone) { [string]$z.mock_admin_phone } else { '84900000000' })
  }
  $r.configured = [bool]($r.app_id -and $r.app_secret -and $r.oa_secret_key -and $r.token_key)
  return $r
}

# Telegram Bot API (kenh CSKH thu hai). Muc "telegram" trong config.local.json (git-ignore, KHONG commit):
#   mode       "mock" (bot gia lap tren may, mac dinh) | "live" (api.telegram.org)
#   bot_token  Token BotFather cap, dang <so>:<chuoi>. Chi worker doc; khong bao gio gui ra trinh duyet hay ghi log.
#   mock_port  Cong bot gia lap (mac dinh 8094)
#   enabled    false = khong chay phan Telegram trong worker
function Get-TelegramConfig($cfg) {
  $t = $cfg.telegram
  $mode = if ($t -and $t.mode -eq 'live') { 'live' } else { 'mock' }
  $mp = if ($t -and $t.mock_port) { [int]$t.mock_port } else { 8094 }
  $tok = if ($t -and $t.bot_token) { [string]$t.bot_token } elseif ($mode -eq 'mock') { '7000000001:mock-bot-token' } else { '' }
  $r = @{
    mode = $mode; mock = ($mode -eq 'mock'); mock_port = $mp; bot_token = $tok
    api_base = $(if ($mode -eq 'mock') { "http://localhost:$mp" } else { 'https://api.telegram.org' })
    enabled = -not ($t -and $t.enabled -eq $false)
  }
  $r.configured = [bool]($r.enabled -and $tok -match '^\d+:[A-Za-z0-9_-]+$')
  return $r
}

# Goi mot phuong thuc Bot API (POST JSON). Tra @{ http; ms; neterr; body; json }. Token nam trong URL nen khong bao gio ghi URL ra log.
function Invoke-TgApi($tg, [string]$method, $params, [int]$timeoutMs = 15000) {
  $body = if ($params) { $params | ConvertTo-Json -Compress -Depth 8 } else { '{}' }
  $res = Invoke-ZaloHttp 'POST' ($tg.api_base + '/bot' + $tg.bot_token + '/' + $method) @{} $body 'application/json' $timeoutMs
  $j = $null
  if ($res.body) { try { $j = ConvertFrom-Json $res.body } catch {} }
  $ne = $res.neterr; if ($ne -and $tg.bot_token) { $ne = $ne.Replace($tg.bot_token, '***') }
  return @{ http = $res.http; ms = $res.ms; neterr = $ne; body = $res.body; json = $j }
}

# Thong tin khong bi mat gui cho web.zalo() (khong co app_secret, oa_secret_key, token_key, bot_token)
function Get-ZaloPublicCfg($z, $tg) {
  $o = @{ mode = $z.mode; app_id = $z.app_id; redirect_uri = $z.redirect_uri; auth_url = $z.auth_url; configured = $z.configured }
  if ($tg) { $o.tg_mode = $tg.mode; $o.tg_configured = $tg.configured }
  return ($o | ConvertTo-Json -Compress)
}

# Them muc "zalo" vao config lan dau (mode mock, sinh token_key). Tra ve $true neu da sua file.
function Add-ZaloConfigDefaults($cfg, [string]$path, $utf8) {
  $changed = $false
  if (-not $cfg.zalo) {
    $cfg | Add-Member -NotePropertyName zalo -NotePropertyValue ([pscustomobject]@{ mode = 'mock'; app_id = ''; app_secret = ''; oa_secret_key = ''; public_url = ''; worker_port = 8090; mock_port = 8091; token_key = '' })
    $changed = $true
  }
  if (-not $cfg.zalo.token_key) {
    $b = New-Object byte[] 32; $rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $rng.GetBytes($b); $rng.Dispose()
    if ($cfg.zalo.PSObject.Properties['token_key']) { $cfg.zalo.token_key = -join ($b | ForEach-Object { $_.ToString('x2') }) }
    else { $cfg.zalo | Add-Member -NotePropertyName token_key -NotePropertyValue (-join ($b | ForEach-Object { $_.ToString('x2') })) }
    $changed = $true
  }
  if ($changed) { [IO.File]::WriteAllText($path, ($cfg | ConvertTo-Json -Depth 6), $utf8) }
  return $changed
}

# sha256 hex (chu thuong) cua chuoi UTF-8
function Get-Sha256Hex([string]$s) {
  $h = [Security.Cryptography.SHA256]::Create()
  try { return -join ($h.ComputeHash([Text.Encoding]::UTF8.GetBytes($s)) | ForEach-Object { $_.ToString('x2') }) } finally { $h.Dispose() }
}

# Chu ky webhook theo tai lieu Zalo: mac = sha256(appId + data + timeStamp + OAsecretKey), data = than request (JSON)
function Get-ZaloSignature([string]$appId, [string]$body, [string]$timestamp, [string]$oaSecret) {
  return Get-Sha256Hex ($appId + $body + $timestamp + $oaSecret)
}

# So sanh chuoi thoi gian khong doi (tranh do chu ky theo thoi gian phan hoi)
function Test-SameText([string]$a, [string]$b) {
  if ($null -eq $a -or $null -eq $b -or $a.Length -ne $b.Length) { return $false }
  $d = 0; for ($i = 0; $i -lt $a.Length; $i++) { $d = $d -bor ([int][char]$a[$i] -bxor [int][char]$b[$i]) }
  return $d -eq 0
}

# Goi HTTP, tra ve @{ http; body; ms; neterr }. Khong nem loi khi HTTP 4xx/5xx.
function Invoke-ZaloHttp([string]$method, [string]$url, [hashtable]$headers, [string]$body, [string]$contentType, [int]$timeoutMs = 15000) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $res = $null
  try {
    $req = [Net.HttpWebRequest]::Create($url)
    $req.Method = $method; $req.Timeout = $timeoutMs; $req.ReadWriteTimeout = $timeoutMs; $req.UserAgent = 'AGHouse-CSKH/1.0'
    if ($headers) { foreach ($k in $headers.Keys) { $req.Headers[$k] = [string]$headers[$k] } }
    if ($body) {
      $bytes = [Text.Encoding]::UTF8.GetBytes($body)
      $req.ContentType = $contentType; $req.ContentLength = $bytes.Length
      $st = $req.GetRequestStream(); $st.Write($bytes, 0, $bytes.Length); $st.Close()
    }
    try { $res = $req.GetResponse() } catch [Net.WebException] { if ($_.Exception.Response) { $res = $_.Exception.Response } else { throw } }
    $sr = New-Object IO.StreamReader($res.GetResponseStream(), [Text.Encoding]::UTF8)
    $txt = $sr.ReadToEnd(); $sr.Dispose()
    return @{ http = [int]$res.StatusCode; body = $txt; ms = [int]$sw.ElapsedMilliseconds; neterr = $null }
  } catch {
    $m = $_.Exception.Message
    if ($_.Exception.InnerException) { $m = $_.Exception.InnerException.Message }
    return @{ http = 0; body = ''; ms = [int]$sw.ElapsedMilliseconds; neterr = $m }
  } finally { if ($res) { $res.Close() } }
}

# x-www-form-urlencoded
function ConvertTo-FormBody([hashtable]$h) {
  return (($h.Keys | ForEach-Object { [Uri]::EscapeDataString($_) + '=' + [Uri]::EscapeDataString([string]$h[$_]) }) -join '&')
}
