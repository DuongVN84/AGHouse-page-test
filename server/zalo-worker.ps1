<#
  AG^House - worker CSKH (Zalo OA + Telegram Bot): webhook Zalo, ket noi OA (OAuth v4 + PKCE), gui tin theo hang doi,
  lap lich thong bao, lam moi token, nhan tin Telegram bang getUpdates (long polling, khong can HTTPS cong khai).
  Chay rieng voi website (start-zalo.cmd). Website van chay binh thuong khi worker tat hoac Zalo loi:
  website chi ghi lenh vao web.zalo_jobs, worker gui sau.

  Luong chinh : HttpListener tren http://localhost:<worker_port>/ (chi 3 duong dan duoi day). Tra loi webhook ngay (< 2 giay theo yeu cau Zalo).
                Cloudflare Tunnel (hoac proxy HTTPS) tro public_url ve day, dat httpHostHeader = localhost:<worker_port>.
                  POST /zalo/webhook          su kien tu Zalo (kiem tra chu ky X-ZEvent-Signature)
                  GET  /zalo/oauth/callback   Zalo tra authorization code sau khi admin OA bam "Cho phep"
                  GET  /zalo/health           kiem tra tunnel
  Luong phu   : (runspace) moi 3 giay: xu ly su kien -> lap lich -> lam moi token -> gui tin Zalo -> kiem tra mau tin -> gui tin Telegram.
  Luong Telegram: (runspace) getMe, getUpdates?timeout=25 lien tuc; update ghi vao web.zalo_events roi moi xac nhan (offset).

  Chay: powershell -ExecutionPolicy Bypass -File server\zalo-worker.ps1 [-Config <file>] [-NoMock]
  File chi dung ky tu ASCII.
#>
param([string]$Config = (Join-Path $PSScriptRoot 'config.local.json'), [switch]$NoMock)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding($false)
. (Join-Path $PSScriptRoot 'zalo-lib.ps1')
if (-not (Test-Path $Config)) { Write-Host "Chua co $Config. Chay start-database.cmd truoc." -ForegroundColor Red; exit 1 }
$cfg = [IO.File]::ReadAllText($Config, $utf8) | ConvertFrom-Json
if (Add-ZaloConfigDefaults $cfg $Config $utf8) { $cfg = [IO.File]::ReadAllText($Config, $utf8) | ConvertFrom-Json }
if ($cfg.zalo.enabled -eq $false) { Write-Host 'Module Zalo dang tat (zalo.enabled = false trong config.local.json).' -ForegroundColor Yellow; exit 0 }
$z = Get-ZaloConfig $cfg
$tg = Get-TelegramConfig $cfg
$zaloReady = [bool]$z.configured
if (-not $zaloReady) { Write-Host 'Zalo: chua nhap app_id, app_secret, oa_secret_key trong muc "zalo" cua config.local.json (che do live) - bo qua phan Zalo.' -ForegroundColor Yellow }
if ($tg.enabled -and -not $tg.configured) { Write-Host 'Telegram: chua nhap bot_token hop le trong muc "telegram" cua config.local.json (che do live) - bo qua phan Telegram.' -ForegroundColor Yellow }
if (-not $zaloReady -and -not $tg.configured) { Write-Host 'Khong co kenh nao san sang. Xem docs/zalo-huong-dan-su-dung.md va docs/telegram-integration.md.' -ForegroundColor Red; exit 1 }

# ---------- SQL (giong server.ps1) ----------
$sqlFns = {
  function Invoke-ZSql([string]$sql) {
    $si = New-Object Diagnostics.ProcessStartInfo $cfg.psql
    $si.Arguments = "-w -X -q -A -t -v ON_ERROR_STOP=1 -h $($cfg.host) -p $($cfg.port) -U $($cfg.user) -d $($cfg.database) -f -"
    $si.UseShellExecute = $false; $si.CreateNoWindow = $true
    $si.RedirectStandardInput = $true; $si.RedirectStandardOutput = $true; $si.RedirectStandardError = $true
    $si.StandardOutputEncoding = $utf8; $si.StandardErrorEncoding = $utf8
    $si.EnvironmentVariables['PGPASSWORD'] = [string]$cfg.password
    $si.EnvironmentVariables['PGCLIENTENCODING'] = 'UTF8'
    $si.EnvironmentVariables['PGCONNECT_TIMEOUT'] = '5'
    $si.EnvironmentVariables['PGOPTIONS'] = '-c TimeZone=Asia/Ho_Chi_Minh -c standard_conforming_strings=on'
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $p = [Diagnostics.Process]::Start($si)
    $out = $p.StandardOutput.ReadToEndAsync(); $err = $p.StandardError.ReadToEndAsync()
    $b = $utf8.GetBytes($sql); $p.StandardInput.BaseStream.Write($b, 0, $b.Length); $p.StandardInput.Close()
    if (-not $p.WaitForExit(60000)) {   # khong de 1 lenh SQL treo ca vong gui
      try { $p.Kill() } catch {}
      $p.Dispose()
      [Console]::WriteLine('  ! psql qua 60 giay, da dung: ' + $sql.Substring(0, [Math]::Min(80, $sql.Length)))
      return @{ ok = $false; out = ''; message = 'psql timeout' }
    }
    $p.WaitForExit()
    $r = @{ ok = ($p.ExitCode -eq 0); out = $out.Result.Trim(); message = '' }
    if ($sw.ElapsedMilliseconds -gt 10000) { [Console]::WriteLine('  ! psql cham ' + [int]($sw.ElapsedMilliseconds / 1000) + 's: ' + $sql.Substring(0, [Math]::Min(80, $sql.Length))) }
    if (-not $r.ok) { $r.message = ($err.Result -split "`n" | Where-Object { $_ -match 'ERROR' } | Select-Object -First 1) }
    $p.Dispose()
    return $r
  }
  function Q([string]$s) { if ($null -eq $s) { return 'NULL' }; return "'" + $s.Replace("`0", '').Replace("'", "''") + "'" }
}
. $sqlFns

# ---------- Luong phu: gui tin, token, lap lich ----------
$loop = {
  param($cfg, $z, $libPath, $sqlFnsText, $tg, $zaloReady)
  $ErrorActionPreference = 'Continue'
  $utf8 = New-Object Text.UTF8Encoding($false)
  . $libPath
  . ([scriptblock]::Create($sqlFnsText))
  function Write-Host { param([Parameter(Position = 0)]$Object, $ForegroundColor) [Console]::WriteLine([string]$Object) }   # runspace khong co man hinh rieng
  $K = Q $z.token_key
  $lastSchedule = [DateTime]::MinValue; $lastTpl = [DateTime]::MinValue; $lastTplReq = ''
  $stats = @{ sent = 0; failed = 0; started = (Get-Date).ToString('o') }

  # ConvertFrom-Json (PS 5.1) tra ca mang thanh 1 doi tuong; gan vao bien roi return de tach tung phan tu
  function Get-Json([string]$s) { if (-not $s) { return $null }; try { $o = ConvertFrom-Json $s; return $o } catch { return $null } }
  function Get-Token {
    $r = Invoke-ZSql "SELECT web.zalo_w_token($K);"
    if (-not $r.ok) { return $null }
    return Get-Json $r.out
  }
  function Update-Token($t) {
    if (-not $t -or -not $t.refresh_token) { return }
    $lk = Invoke-ZSql 'SELECT web.zalo_w_lock_refresh();'
    if ($lk.out -ne 't') { return }
    $res = Invoke-ZaloHttp 'POST' "$($z.oauth_base)/v4/oa/access_token" @{ secret_key = $z.app_secret } (ConvertTo-FormBody @{ refresh_token = $t.refresh_token; app_id = $z.app_id; grant_type = 'refresh_token' }) 'application/x-www-form-urlencoded'
    $j = Get-Json $res.body
    if ($j -and $j.access_token -and $j.refresh_token) {
      $ex = [int]$j.expires_in; if ($ex -le 0) { $ex = 90000 }
      Invoke-ZSql ("SELECT web.zalo_w_token_save(NULL, " + (Q $j.access_token) + ', ' + (Q $j.refresh_token) + ", $ex, $K, NULL);") | Out-Null
      Invoke-ZSql ("INSERT INTO web.zalo_api_log (endpoint, http, error, ms) VALUES ('/v4/oa/access_token refresh', $($res.http), '0', $($res.ms));") | Out-Null
      Write-Host "  token: da lam moi" -ForegroundColor DarkGray
    } elseif ($res.neterr -or $res.http -ge 500) {
      Invoke-ZSql "UPDATE web.zalo_account SET refresh_lock_until = now() + interval '1 minute';" | Out-Null   # loi mang: thu lai sau
    } else {
      $msg = 'Zalo tu choi lam moi token, can ket noi lai OA. ' + $(if ($j) { [string]$j.error + ' ' + [string]$j.message + [string]$j.error_name } else { "HTTP $($res.http)" })
      Invoke-ZSql ("SELECT web.zalo_w_token_fail(" + (Q $msg) + ', true);') | Out-Null
      Write-Host "  token: $msg" -ForegroundColor Yellow
    }
  }
  function Send-Job($job, [string]$access) {
    $h = @{ access_token = $access }
    if ($job.channel -eq 'cs') {
      $ep = '/v3.0/oa/message/cs'
      $body = @{ recipient = @{ user_id = $job.to }; message = @{ text = $job.text } } | ConvertTo-Json -Compress -Depth 5
      $res = Invoke-ZaloHttp 'POST' "$($z.openapi_base)$ep" $h $body 'application/json'
    } elseif ($job.channel -eq 'zbs_uid') {
      $ep = '/v3.0/oa/message/template'
      $body = @{ user_id = $job.to; template_id = $job.template_id; template_data = $job.template_data } | ConvertTo-Json -Compress -Depth 5
      $res = Invoke-ZaloHttp 'POST' "$($z.openapi_base)$ep" $h $body 'application/json'
    } else {
      $ep = '/message/template'
      $o = [ordered]@{ phone = $job.to; template_id = $job.template_id; template_data = $job.template_data; tracking_id = $job.tracking_id }
      if ($job.dev) { $o.mode = 'development' }
      $body = $o | ConvertTo-Json -Compress -Depth 5
      $res = Invoke-ZaloHttp 'POST' "$($z.business_base)$ep" $h $body 'application/json'
    }
    $j = Get-Json $res.body
    $r = @{ endpoint = $ep; http = $res.http; ms = $res.ms }
    if ($res.neterr) { $r.ok = $false; $r.error = 'NET'; $r.message = $res.neterr }
    elseif ($j -and $null -ne $j.error -and [int]$j.error -eq 0 -and $res.http -lt 300) {
      $r.ok = $true; $r.error = '0'
      $r.msg_id = if ($j.data.msg_id) { [string]$j.data.msg_id } else { [string]$j.data.message_id }
    } else {
      $r.ok = $false
      $r.error = if ($j -and $null -ne $j.error) { [string]$j.error } else { "HTTP$($res.http)" }
      $r.message = if ($j) { [string]$j.message } else { 'HTTP ' + $res.http }
    }
    $sql = "SELECT web.zalo_w_result($([long]$job.id), " + (Q ($r | ConvertTo-Json -Compress)) + '::jsonb);'
    $o = Invoke-ZSql $sql
    if (-not $o.ok) {
      # Tin da toi Zalo nhung chua ghi duoc ket qua (vd may vua thuc day sau khi ngu, ket noi CSDL bi cat).
      # Moi lenh psql la 1 giao dich nen ghi lai an toan; khong ghi duoc thi tin o 'sending' -> 10 phut sau thanh UNKNOWN, khong gui trung.
      Start-Sleep -Seconds 2
      $o = Invoke-ZSql $sql
      if (-not $o.ok) { Write-Host "  ! khong ghi duoc ket qua tin $($job.id): $($o.message)" -ForegroundColor Yellow }
    }
    return $o.out
  }
  # Telegram sendMessage. Gui van ban thuong (khong parse_mode) de khong phai thoat ky tu dac biet.
  function Send-TgJob($job) {
    $p = [ordered]@{ chat_id = [long]$job.chat_id; text = [string]$job.text }
    if ($job.reply_markup) { $p.reply_markup = $job.reply_markup }
    $res = Invoke-TgApi $tg 'sendMessage' $p
    $r = @{ endpoint = 'sendMessage'; http = $res.http; ms = $res.ms }
    if ($res.neterr) { $r.ok = $false; $r.error = 'NET'; $r.message = $res.neterr }
    elseif ($res.json -and $res.json.ok -eq $true) { $r.ok = $true; $r.msg_id = [string]$res.json.result.message_id }
    else {
      $r.ok = $false
      $r.error = if ($res.json -and $res.json.error_code) { [string]$res.json.error_code } else { "HTTP$($res.http)" }
      $r.message = if ($res.json) { [string]$res.json.description } else { 'HTTP ' + $res.http }
      if ($res.json -and $res.json.parameters -and $res.json.parameters.retry_after) { $r.retry_after = [int]$res.json.parameters.retry_after }
    }
    $sql = "SELECT web.tg_w_result($([long]$job.id), " + (Q ($r | ConvertTo-Json -Compress)) + '::jsonb);'
    $o = Invoke-ZSql $sql
    if (-not $o.ok) { Start-Sleep -Seconds 2; $o = Invoke-ZSql $sql; if (-not $o.ok) { Write-Host "  ! khong ghi duoc ket qua tin Telegram $($job.id): $($o.message)" } }
    return $o.out
  }
  function Update-Templates([string]$access) {
    $r = Invoke-ZSql "SELECT coalesce(jsonb_agg(jsonb_build_object('purpose', purpose, 'id', template_id)), '[]') FROM web.zalo_templates WHERE template_id IS NOT NULL;"
    foreach ($t in @(Get-Json $r.out)) {
      if (-not $t) { continue }
      $res = Invoke-ZaloHttp 'GET' ("$($z.business_base)/template/info/v2?template_id=" + [Uri]::EscapeDataString($t.id)) @{ access_token = $access } $null $null
      $j = Get-Json $res.body
      $d = if ($j -and [int]$j.error -eq 0) { @{ status = [string]$j.data.status; reason = [string]$j.data.reason; price_sdt = $j.data.price_sdt; price_uid = $j.data.price_uid } }
           else { @{ status = 'UNKNOWN'; reason = $(if ($j) { [string]$j.error + ' ' + [string]$j.message } else { "Khong goi duoc Zalo: $($res.neterr)" }) } }
      Invoke-ZSql ("SELECT web.zalo_w_template(" + (Q $t.purpose) + ', ' + (Q ($d | ConvertTo-Json -Compress)) + '::jsonb);') | Out-Null
      Invoke-ZSql ("INSERT INTO web.zalo_api_log (endpoint, http, error, ms) VALUES ('/template/info/v2', $($res.http), " + (Q $(if ($j) { [string]$j.error } else { 'NET' })) + ", $($res.ms));") | Out-Null
    }
  }

  while ($true) {
    $loopSw = [Diagnostics.Stopwatch]::StartNew()
    try {
      Invoke-ZSql ("SELECT web.zalo_w_beat(" + (Q (@{ mode = $z.mode; tg_mode = $tg.mode; zalo = $zaloReady; telegram = $tg.configured; sent = $stats.sent; failed = $stats.failed; started = $stats.started; public_url = $z.public_url } | ConvertTo-Json -Compress)) + '::jsonb);') | Out-Null
      Invoke-ZSql 'SELECT web.zalo_w_process();' | Out-Null
      if (((Get-Date) - $lastSchedule).TotalSeconds -ge 60) {
        $r = Invoke-ZSql 'SELECT web.zalo_w_schedule();'; $lastSchedule = Get-Date
        if ($r.ok -and [int]$r.out -gt 0) { Write-Host "  lap lich: $($r.out) thong bao moi" -ForegroundColor DarkGray }
      }
      # Telegram: tin tra loi + thong bao (Telegram khong tinh phi; ~30 tin/giay toan bot, ~1 tin/giay moi chat)
      if ($tg.configured) {
        $r = Invoke-ZSql 'SELECT web.tg_w_claim(20);'
        $batch = @(@(Get-Json $r.out) | Where-Object { $_ })
        $done = 0
        try {
          foreach ($job in $batch) {
            $res = Send-TgJob $job
            $done++
            if ($res -eq 'sent') { $stats.sent++ } elseif ($res -eq 'failed' -or $res -eq 'blocked') { $stats.failed++ }
            if ($res -eq 'token') { break }
            Start-Sleep -Milliseconds 50
          }
        } finally {
          if ($done -lt $batch.Count) {
            $ids = ($batch[$done..($batch.Count - 1)] | ForEach-Object { [long]$_.id }) -join ','
            Invoke-ZSql "SELECT web.zalo_w_release(ARRAY[$ids]::bigint[]);" | Out-Null
          }
        }
      }
      if (-not $zaloReady) { throw 'skip-zalo' }
      $t = Get-Token
      if ($t -and $t.needs_refresh) { Update-Token $t; $t = Get-Token }
      if ($t -and $t.status -eq 'connected' -and $t.access_token) {
        $r = Invoke-ZSql 'SELECT web.zalo_w_claim(20);'
        $batch = @(@(Get-Json $r.out) | Where-Object { $_ })
        $done = 0
        try {
          foreach ($job in $batch) {
            $res = Send-Job $job $t.access_token
            $done++
            if ($res -eq 'sent') { $stats.sent++ } elseif ($res -eq 'failed') { $stats.failed++ }
            if ($res -eq 'token') { break }
            Start-Sleep -Milliseconds 60
          }
        } finally {
          # Tin da nhan nhung chua gui (dung giua luot) -> tra lai hang doi, khong de ket o 'sending'
          if ($done -lt $batch.Count) {
            $ids = ($batch[$done..($batch.Count - 1)] | ForEach-Object { [long]$_.id }) -join ','
            Invoke-ZSql "SELECT web.zalo_w_release(ARRAY[$ids]::bigint[]);" | Out-Null
          }
        }
        $req = (Invoke-ZSql "SELECT coalesce((SELECT at::text FROM web.zalo_kv WHERE k = 'tpl_check'), '');").out
        if ($req -ne $lastTplReq -or ((Get-Date) - $lastTpl).TotalHours -ge 12) { Update-Templates $t.access_token; $lastTpl = Get-Date; $lastTplReq = $req }
      }
    } catch { if ($_.Exception.Message -ne 'skip-zalo') { Write-Host "  ! $($_.Exception.Message)" -ForegroundColor Yellow } }
    if ($loopSw.Elapsed.TotalSeconds -gt 120) { Write-Host ("  ! vong lap cham " + [int]$loopSw.Elapsed.TotalSeconds + " giay") }
    Start-Sleep -Seconds 3
  }
}

# ---------- Luong nhan tin Telegram (getUpdates, long polling) ----------
# Chay ca khi Telegram khong phai kenh hoat dong: tin khach nhan van duoc luu (hoi thoai chi doc), khong mat sau 24 gio.
$poll = {
  param($cfg, $tg, $libPath, $sqlFnsText)
  $ErrorActionPreference = 'Continue'
  $utf8 = New-Object Text.UTF8Encoding($false)
  . $libPath
  . ([scriptblock]::Create($sqlFnsText))
  function Write-Host { param([Parameter(Position = 0)]$Object, $ForegroundColor) [Console]::WriteLine([string]$Object) }
  $bot = $null; $lastMe = [DateTime]::MinValue; $hookChecked = $false
  while ($true) {
    try {
      if (-not $bot -or ((Get-Date) - $lastMe).TotalMinutes -ge 60) {
        $me = Invoke-TgApi $tg 'getMe' $null
        if ($me.json -and $me.json.ok -eq $true) {
          $bot = [string]$me.json.result.id; $lastMe = Get-Date
          $info = @{ id = $bot; username = [string]$me.json.result.username; first_name = [string]$me.json.result.first_name; mode = $tg.mode }
          Invoke-ZSql ("SELECT web.tg_w_bot(" + (Q ($info | ConvertTo-Json -Compress)) + '::jsonb);') | Out-Null
          Invoke-ZSql ("SELECT web.tg_w_updates(" + (Q $bot) + ", '{""result"": []}'::jsonb);") | Out-Null   # trang thai "dang nhan" hien ngay, khong doi het luot poll dau
          Write-Host "  Telegram: bot @$($info.username)"
        } else {
          $why = if ($me.neterr) { 'Khong ket noi duoc Telegram: ' + $me.neterr } elseif ($me.json) { "Telegram tu choi bot token ($($me.json.error_code) $($me.json.description))" } else { "HTTP $($me.http)" }
          if ($me.http -eq 401 -or $me.http -eq 404) { Invoke-ZSql ("SELECT web.tg_w_alert('TG_TOKEN', " + (Q ($why + '. Kiem tra telegram.bot_token trong config.local.json.')) + ');') | Out-Null }
          Write-Host "  ! $why"
          Start-Sleep -Seconds 30; continue
        }
      }
      if (-not $hookChecked) {
        # getUpdates khong chay khi bot dang dat webhook (tai lieu Bot API) -> go webhook, giu nguyen update dang cho
        $wh = Invoke-TgApi $tg 'getWebhookInfo' $null
        if ($wh.json -and $wh.json.ok -eq $true -and $wh.json.result.url) {
          Invoke-TgApi $tg 'deleteWebhook' @{ drop_pending_updates = $false } | Out-Null
          Write-Host '  Telegram: da go webhook cu de dung getUpdates'
        }
        $hookChecked = $true
      }
      $off = [long](Invoke-ZSql ("SELECT web.tg_w_offset(" + (Q $bot) + ');')).out
      $p = [ordered]@{ timeout = 25; limit = 100; allowed_updates = @('message', 'my_chat_member') }
      if ($off -gt 0) { $p.offset = $off }
      $res = Invoke-TgApi $tg 'getUpdates' $p 40000
      if ($res.json -and $res.json.ok -eq $true) {
        $r = Invoke-ZSql ("SELECT web.tg_w_updates(" + (Q $bot) + ', ' + (Q $res.body) + '::jsonb);')
        if (-not $r.ok) { Write-Host "  ! Telegram: khong ghi duoc CSDL $($r.message)"; Start-Sleep -Seconds 5 }   # offset chua tang -> lan sau nhan lai
        elseif ([int]$r.out -gt 0) { Invoke-ZSql 'SELECT web.zalo_w_process();' | Out-Null }
      } elseif ($res.http -eq 409) {
        Invoke-ZSql "SELECT web.tg_w_alert('TG_CONFLICT', 'Co chuong trinh khac dang nhan tin cua bot (getUpdates/webhook). Chi chay mot worker cho moi bot.');" | Out-Null
        $hookChecked = $false; Start-Sleep -Seconds 15
      } elseif ($res.http -eq 401 -or $res.http -eq 404) { $bot = $null; Start-Sleep -Seconds 30 }
      else { Start-Sleep -Seconds 5 }   # loi mang / Telegram ban
    } catch { Write-Host "  ! Telegram: $($_.Exception.Message)"; Start-Sleep -Seconds 5 }
  }
}

# ---------- Zalo / Telegram gia lap (che do mock) ----------
$mockProcs = @()
function Start-Mock([int]$port, [string]$file) {
  $busy = $false; try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', $port); $busy = $true; $c.Close() } catch {}
  if ($busy) { return $null }
  $p = Start-Process powershell -WindowStyle Hidden -PassThru -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $PSScriptRoot $file)`" -Config `"$Config`""
  Start-Sleep -Seconds 2
  return $p
}
if ($z.mock -and $zaloReady -and -not $NoMock) { $mockProcs += Start-Mock $z.mock_port 'zalo-mock.ps1' }
if ($tg.mock -and $tg.configured -and -not $NoMock) { $mockProcs += Start-Mock $tg.mock_port 'telegram-mock.ps1' }

$rs = [runspacefactory]::CreateRunspace(); $rs.Open()
$ps = [powershell]::Create(); $ps.Runspace = $rs
[void]$ps.AddScript($loop).AddArgument($cfg).AddArgument($z).AddArgument((Join-Path $PSScriptRoot 'zalo-lib.ps1')).AddArgument($sqlFns.ToString()).AddArgument($tg).AddArgument($zaloReady)
$bg = $ps.BeginInvoke()
$bg2 = $null
if ($tg.configured) {
  $rs2 = [runspacefactory]::CreateRunspace(); $rs2.Open()
  $ps2 = [powershell]::Create(); $ps2.Runspace = $rs2
  [void]$ps2.AddScript($poll).AddArgument($cfg).AddArgument($tg).AddArgument((Join-Path $PSScriptRoot 'zalo-lib.ps1')).AddArgument($sqlFns.ToString())
  $bg2 = $ps2.BeginInvoke()
}

function Send-Text($ctx, [int]$status, [string]$type, [string]$text) {
  $b = $utf8.GetBytes($text); $res = $ctx.Response
  $res.StatusCode = $status; $res.ContentType = $type; $res.Headers['Cache-Control'] = 'no-store'; $res.Headers['X-Content-Type-Options'] = 'nosniff'
  $res.ContentLength64 = $b.Length; $res.OutputStream.Write($b, 0, $b.Length); $res.Close()
}
function Send-Page($ctx, [int]$status, [string]$title, [string]$msg) {
  $t = [Net.WebUtility]::HtmlEncode($title); $m = [Net.WebUtility]::HtmlEncode($msg)
  Send-Text $ctx $status 'text/html; charset=utf-8' "<!DOCTYPE html><html lang=`"vi`"><meta charset=`"utf-8`"><title>$t</title><body style=`"font:16px Segoe UI,sans-serif;max-width:560px;margin:60px auto;padding:0 20px`"><h2>$t</h2><p>$m</p><p>Quay lai trang Cai dat Zalo tren website va bam Tai lai.</p></body></html>"
}

function Receive-Webhook($ctx) {
  $req = $ctx.Request
  if ($req.ContentLength64 -gt 1MB) { Send-Text $ctx 413 'text/plain' 'too large'; return }
  $sr = New-Object IO.StreamReader($req.InputStream, $utf8); $body = $sr.ReadToEnd(); $sr.Dispose()
  try { $j = $body | ConvertFrom-Json } catch { Send-Text $ctx 400 'text/plain' 'bad json'; return }
  $sig = [string]$req.Headers['X-ZEvent-Signature']
  $sig = ($sig -replace '^\s*mac\s*=\s*', '').Trim().ToLower()
  $app = if ($j.app_id) { [string]$j.app_id } else { $z.app_id }
  $want = Get-ZaloSignature $app $body ([string]$j.timestamp) $z.oa_secret_key
  if ($app -ne $z.app_id -or -not (Test-SameText $sig $want)) {
    Write-Host "  webhook: sai chu ky hoac sai app_id, bo qua ($($j.event_name))" -ForegroundColor Yellow
    Send-Text $ctx 401 'text/plain' 'bad signature'; return
  }
  # Chong phat lai: su kien qua cu (> 3 gio, Zalo chi gui lai trong khoang 1 gio) bi bo qua; trung lap da chan bang hash trong CSDL
  if ([string]$j.timestamp -match '^\d{13}$') {
    $age = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - [long]$j.timestamp
    if ($age -gt 3 * 3600 * 1000) { Send-Text $ctx 200 'application/json' '{"ok":1,"ignored":"old"}'; return }
  }
  $r = Invoke-ZSql ("SELECT web.zalo_w_event(" + (Q $body) + ');')
  if (-not $r.ok) { Write-Host "  webhook: khong ghi duoc CSDL $($r.message)" -ForegroundColor Yellow; Send-Text $ctx 503 'text/plain' 'db'; return }
  Send-Text $ctx 200 'application/json' '{"ok":1}'
}

function Receive-OAuth($ctx) {
  $q = $ctx.Request.QueryString
  $code = [string]$q['code']; $oa = [string]$q['oa_id']; $state = [string]$q['state']
  if (-not $code -or $code.Length -gt 2000) { Send-Page $ctx 400 'Khong ket noi duoc' 'Zalo khong tra ve ma uy quyen (code).'; return }
  $r = Invoke-ZSql ("SELECT web.zalo_w_oauth_verifier(" + (Q $state) + ', ' + (Q $z.token_key) + ');')
  $v = if ($r.ok -and $r.out) { $r.out | ConvertFrom-Json } else { $null }
  if (-not $v) { Send-Page $ctx 400 'Yeu cau da het han' 'Yeu cau ket noi khong con hieu luc (qua 10 phut hoac da dung). Bam Ket noi OA lai tren website.'; return }
  $res = Invoke-ZaloHttp 'POST' "$($z.oauth_base)/v4/oa/access_token" @{ secret_key = $z.app_secret } (ConvertTo-FormBody @{ code = $code; app_id = $z.app_id; grant_type = 'authorization_code'; code_verifier = $v.verifier }) 'application/x-www-form-urlencoded'
  $j = $null; try { $j = $res.body | ConvertFrom-Json } catch {}
  Invoke-ZSql ("INSERT INTO web.zalo_api_log (endpoint, http, error, ms) VALUES ('/v4/oa/access_token code', $($res.http), " + (Q $(if ($j.access_token) { '0' } elseif ($j) { [string]$j.error } else { 'NET' })) + ", $($res.ms));") | Out-Null
  if (-not $j -or -not $j.access_token) {
    $why = if ($res.neterr) { $res.neterr } elseif ($j) { [string]$j.error + ' ' + [string]$j.message + [string]$j.error_name } else { "HTTP $($res.http)" }
    Send-Page $ctx 502 'Zalo tu choi cap token' $why; return
  }
  $ex = [int]$j.expires_in; if ($ex -le 0) { $ex = 90000 }
  $uid = if ($v.uid) { [long]$v.uid } else { 'NULL' }
  $r = Invoke-ZSql ("SELECT web.zalo_w_token_save(" + (Q $(if ($oa) { $oa } else { 'unknown' })) + ', ' + (Q $j.access_token) + ', ' + (Q $j.refresh_token) + ", $ex, " + (Q $z.token_key) + ", $uid);")
  if (-not $r.ok) { Send-Page $ctx 500 'Loi luu token' $r.message; return }
  Write-Host '  OA: da ket noi' -ForegroundColor Green
  Send-Page $ctx 200 'Da ket noi Zalo OA' 'Website da nhan quyen truy cap. Token duoc ma hoa trong CSDL, khong hien tren trinh duyet.'
}

$listener = New-Object Net.HttpListener
$listener.Prefixes.Add("http://localhost:$($z.worker_port)/")
try { $listener.Start() } catch { Write-Host "Cong $($z.worker_port) dang ban (worker da chay roi?). $($_.Exception.Message)" -ForegroundColor Red; exit 1 }
if ($zaloReady) {
  Write-Host "Zalo worker: che do $($z.mode.ToUpper()), nghe http://localhost:$($z.worker_port)/zalo/webhook" -ForegroundColor Green
  Write-Host "Dia chi cong khai (dang ky tren Zalo): $($z.public_url)/zalo/webhook  va  $($z.redirect_uri)" -ForegroundColor Green
  if ($z.mock) { Write-Host "Zalo GIA LAP: http://localhost:$($z.mock_port)/ (khong gui tin that)" -ForegroundColor Cyan }
}
if ($tg.configured) {
  Write-Host "Telegram: che do $($tg.mode.ToUpper()), nhan tin bang getUpdates (khong can dia chi cong khai)" -ForegroundColor Green
  if ($tg.mock) { Write-Host "Telegram GIA LAP: http://localhost:$($tg.mock_port)/ (khong gui tin that)" -ForegroundColor Cyan }
}
# Giu may khong tu ngu khi worker dang chay: may ngu thi khong nhan webhook, Zalo chi gui lai ~2 gio roi tat webhook.
# Chi chan ngu do khong thao tac; gap nap / bam nut nguon van ngu. Tat bang "keep_awake": false trong muc zalo.
if ($cfg.zalo.keep_awake -ne $false) {
  try {
    Add-Type -Namespace AGHouse -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags);'
    [void][AGHouse.Power]::SetThreadExecutionState([uint32]2147483649)   # ES_CONTINUOUS | ES_SYSTEM_REQUIRED
    Write-Host "Giu may khong tu ngu trong khi worker chay (keep_awake)." -ForegroundColor DarkGray
  } catch { Write-Host "  ! khong dat duoc keep_awake: $($_.Exception.Message)" -ForegroundColor Yellow }
}
try {
  while ($listener.IsListening) {
    $task = $listener.GetContextAsync()
    while (-not $task.Wait(300)) {
      if ($bg.IsCompleted) { Write-Host 'Luong gui tin da dung:' -ForegroundColor Red; $ps.Streams.Error | Select-Object -First 3 | ForEach-Object { Write-Host $_ }; throw 'loop stopped' }
      if ($bg2 -and $bg2.IsCompleted) { Write-Host 'Luong nhan tin Telegram da dung:' -ForegroundColor Red; $ps2.Streams.Error | Select-Object -First 3 | ForEach-Object { Write-Host $_ }; throw 'poll stopped' }
    }
    $ctx = $task.Result
    try {
      $p = $ctx.Request.Url.AbsolutePath; $m = $ctx.Request.HttpMethod
      if (-not $zaloReady -and $p -like '/zalo/*' -and $p -ne '/zalo/health') { Send-Text $ctx 503 'text/plain' 'zalo not configured' }
      elseif ($m -eq 'POST' -and $p -eq '/zalo/webhook') { Receive-Webhook $ctx }
      elseif ($m -eq 'GET' -and $p -eq '/zalo/oauth/callback') { Receive-OAuth $ctx }
      elseif ($m -eq 'GET' -and $p -eq '/zalo/health') { Send-Text $ctx 200 'text/plain' 'ok' }
      else { Send-Text $ctx 404 'text/plain' '404' }
    } catch {
      Write-Host "  ! $($_.Exception.Message)" -ForegroundColor Yellow
      try { $ctx.Response.StatusCode = 500; $ctx.Response.Close() } catch {}
    }
  }
} finally {
  $listener.Close(); try { $ps.Stop(); $ps.Dispose(); $rs.Close() } catch {}
  if ($bg2) { try { $ps2.Stop(); $ps2.Dispose(); $rs2.Close() } catch {} }
  foreach ($mp in $mockProcs) { if ($mp) { try { Stop-Process -Id $mp.Id -Force } catch {} } }
}
