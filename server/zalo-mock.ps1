<#
  AG^House - Zalo GIA LAP de kiem thu (khong ket noi Zalo that, khong gui tin that).
  Mo phong dung duong dan va dinh dang theo tai lieu developers.zalo.me (doc ngay 09/12/2026):
    GET  /v4/oa/permission          trang cap quyen (admin OA bam "Cho phep"), ?auto=1 de tu chuyen tiep
    POST /v4/oa/access_token        authorization_code (PKCE) | refresh_token (dung 1 lan); header secret_key
    POST /v3.0/oa/message/cs        tin Tu van; loi -230 neu khach khong tuong tac trong 7 ngay
    POST /v3.0/oa/message/template  ZBS qua UID
    POST /message/template          ZBS qua SDT (mode=development chi gui toi admin); sau khi gui -> webhook user_received_message
    GET  /template/info/v2          trang thai mau
  Dieu khien (chi de kiem thu):
    POST /mock/user-message {uid, text}     khach nhan tin -> webhook user_send_text (co chu ky)
    POST /mock/event {payload}              gui su kien bat ky (follow, user_submit_info...)
    POST /mock/control {fail, expire_access, revoke_refresh, age_user:{uid,days}}   fail = none|5xx|rate|night|net
    GET  /mock/sent                         tin da "gui"
  Mau tin gia lap: ma bat dau bang "9" = cho duyet (PENDING_REVIEW), con lai = da duyet (ENABLE).
  File chi dung ky tu ASCII.
#>
param([string]$Config = (Join-Path $PSScriptRoot 'config.local.json'))
$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding($false)
. (Join-Path $PSScriptRoot 'zalo-lib.ps1')
$cfg = [IO.File]::ReadAllText($Config, $utf8) | ConvertFrom-Json
$z = Get-ZaloConfig $cfg
$OA = '4000000000000000001'
$codes = @{}; $access = @{}; $refresh = @{}; $users = @{}; $sent = New-Object Collections.ArrayList
$state = @{ fail = 'none' }
$seq = 0

function New-Id([int]$n) { $b = New-Object byte[] $n; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); return -join ($b | ForEach-Object { $_.ToString('x2') }) }
function Send-Json($ctx, [int]$status, $obj) {
  $b = $utf8.GetBytes(($obj | ConvertTo-Json -Compress -Depth 8)); $res = $ctx.Response
  $res.StatusCode = $status; $res.ContentType = 'application/json; charset=utf-8'; $res.ContentLength64 = $b.Length
  $res.OutputStream.Write($b, 0, $b.Length); $res.Close()
}
function Read-Body($ctx) { $sr = New-Object IO.StreamReader($ctx.Request.InputStream, $utf8); $t = $sr.ReadToEnd(); $sr.Dispose(); return $t }
function Read-Form([string]$t) { $h = @{}; foreach ($p in $t -split '&') { if ($p) { $kv = $p -split '=', 2; $h[[Uri]::UnescapeDataString($kv[0])] = [Uri]::UnescapeDataString(($kv[1] -replace '\+', ' ')) } }; return $h }
function Get-NowMs { return [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
function Send-Webhook($payload) {
  $body = $payload | ConvertTo-Json -Compress -Depth 8
  $sig = Get-ZaloSignature $z.app_id $body ([string]$payload.timestamp) $z.oa_secret_key
  $h = @{ 'X-ZEvent-Signature' = "mac=$sig" }
  return Invoke-ZaloHttp 'POST' "http://localhost:$($z.worker_port)/zalo/webhook" $h $body 'application/json'
}
function Test-Access($ctx) {
  $t = [string]$ctx.Request.Headers['access_token']
  if (-not $t -or -not $access.ContainsKey($t) -or $access[$t] -lt (Get-Date)) { Send-Json $ctx 200 @{ error = -216; message = 'Access token is invalid' }; return $false }
  if ($state.fail -eq '5xx') { Send-Json $ctx 503 @{ error = -1; message = 'mock 503' }; return $false }
  if ($state.fail -eq 'rate') { Send-Json $ctx 200 @{ error = -32; message = 'Your application reached limit call api' }; return $false }
  if ($state.fail -eq 'night') { Send-Json $ctx 200 @{ error = -133; message = 'Not allow to send message at night from 10pm to 7am Vietnam time' }; return $false }
  if ($state.fail -eq 'net') { $ctx.Response.Abort(); return $false }
  return $true
}
function New-Tokens { $a = 'mockA' + (New-Id 16); $r = 'mockR' + (New-Id 16); $access.Clear(); $access[$a] = (Get-Date).AddSeconds(90000); $refresh[$r] = $true; return @{ access_token = $a; refresh_token = $r; expires_in = '90000' } }

$listener = New-Object Net.HttpListener
$listener.Prefixes.Add("http://localhost:$($z.mock_port)/")
$listener.Start()
Write-Host "Zalo GIA LAP: http://localhost:$($z.mock_port)/" -ForegroundColor Cyan
while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  $after = $null
  try {
    $p = $ctx.Request.Url.AbsolutePath; $m = $ctx.Request.HttpMethod; $q = $ctx.Request.QueryString
    if ($m -eq 'GET' -and $p -eq '/v4/oa/permission') {
      if ($q['app_id'] -ne $z.app_id) { Send-Json $ctx 400 @{ error = -14001; message = 'mock: app_id sai' }; continue }
      $code = 'mockC' + (New-Id 12)
      $codes[$code] = @{ challenge = [string]$q['code_challenge']; at = Get-Date }
      $to = [string]$q['redirect_uri'] + '?code=' + $code + '&oa_id=' + $OA + $(if ($q['state']) { '&state=' + [Uri]::EscapeDataString($q['state']) } else { '' })
      if ($q['auto'] -eq '1') { $ctx.Response.Redirect($to); $ctx.Response.Close(); continue }
      $html = "<!DOCTYPE html><meta charset=utf-8><body style='font:16px Segoe UI;max-width:520px;margin:60px auto'><h2>Zalo GIA LAP - Cap quyen cho ung dung</h2><p>OA: An Gia House (gia lap)</p><p>Quyen: gui tin va thong bao, quan ly tin nhan, quan ly thong tin nguoi dung, nhan su kien.</p><a href='$([Net.WebUtility]::HtmlEncode($to))' style='display:inline-block;padding:10px 18px;background:#0068FF;color:#fff;border-radius:8px;text-decoration:none'>Cho phep</a></body>"
      $b = $utf8.GetBytes($html); $ctx.Response.ContentType = 'text/html; charset=utf-8'; $ctx.Response.OutputStream.Write($b, 0, $b.Length); $ctx.Response.Close(); continue
    }
    if ($m -eq 'POST' -and $p -eq '/v4/oa/access_token') {
      $f = Read-Form (Read-Body $ctx)
      if ($ctx.Request.Headers['secret_key'] -ne $z.app_secret -or $f['app_id'] -ne $z.app_id) { Send-Json $ctx 200 @{ error = -14002; error_name = 'mock: secret_key hoac app_id sai' }; continue }
      if ($f['grant_type'] -eq 'authorization_code') {
        $c = $codes[$f['code']]; $codes.Remove($f['code'])
        if (-not $c -or ((Get-Date) - $c.at).TotalMinutes -gt 10) { Send-Json $ctx 200 @{ error = -14003; error_name = 'mock: code khong hop le hoac het han' }; continue }
        $sha = [Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::ASCII.GetBytes([string]$f['code_verifier']))
        $ch = [Convert]::ToBase64String($sha).TrimEnd('=').Replace('+', '-').Replace('/', '_')
        if ($ch -ne $c.challenge) { Send-Json $ctx 200 @{ error = -14004; error_name = 'mock: code_verifier khong khop code_challenge' }; continue }
        Send-Json $ctx 200 (New-Tokens); continue
      }
      if ($f['grant_type'] -eq 'refresh_token') {
        $r = [string]$f['refresh_token']
        if (-not $refresh.ContainsKey($r)) { Send-Json $ctx 200 @{ error = -14005; error_name = 'mock: refresh_token khong hop le' }; continue }
        $refresh.Remove($r)   # chi dung 1 lan
        Send-Json $ctx 200 (New-Tokens); continue
      }
      Send-Json $ctx 200 @{ error = -14006; error_name = 'mock: grant_type sai' }; continue
    }
    if ($m -eq 'POST' -and $p -eq '/v3.0/oa/message/cs') {
      $j = (Read-Body $ctx) | ConvertFrom-Json
      if (-not (Test-Access $ctx)) { continue }
      $u = $users[[string]$j.recipient.user_id]
      if (-not $u -or ((Get-Date) - $u.last).TotalDays -gt 7) { Send-Json $ctx 200 @{ error = -230; message = 'User has not interacted with the OA in the past 7 days' }; continue }
      $mid = New-Id 10; [void]$sent.Add(@{ kind = 'cs'; to = [string]$j.recipient.user_id; text = [string]$j.message.text; msg_id = $mid })
      Send-Json $ctx 200 @{ error = 0; message = 'Success'; data = @{ message_id = $mid; user_id = [string]$j.recipient.user_id; sent_time = [string](Get-NowMs); quota = @{ quota_type = 'reply' } } }
      continue
    }
    if ($m -eq 'POST' -and ($p -eq '/message/template' -or $p -eq '/v3.0/oa/message/template')) {
      $j = (Read-Body $ctx) | ConvertFrom-Json
      if (-not (Test-Access $ctx)) { continue }
      $tid = [string]$j.template_id
      if (-not $tid) { Send-Json $ctx 200 @{ error = -109; message = 'Template ID invalid' }; continue }
      if ($tid.StartsWith('9')) { Send-Json $ctx 200 @{ error = -131; message = 'Template not approved' }; continue }
      $mid = New-Id 10
      if ($p -eq '/message/template') {
        $ph = [string]$j.phone
        if ($ph -notmatch '^\+?84\d{9}$') { Send-Json $ctx 200 @{ error = -108; message = 'Phone number invalid' }; continue }
        if ($ph -eq '84999999999') { Send-Json $ctx 200 @{ error = -118; message = 'Zalo account not existed' }; continue }
        if ($j.mode -eq 'development' -and $ph -ne $z.mock_admin_phone) { Send-Json $ctx 200 @{ error = -127; message = 'Test template messages can only be sent to admin' }; continue }
        [void]$sent.Add(@{ kind = 'zbs_phone'; to = $ph; template_id = $tid; data = $j.template_data; tracking_id = [string]$j.tracking_id; msg_id = $mid; dev = [bool]$j.mode })
        Send-Json $ctx 200 @{ error = 0; message = 'Success'; data = @{ msg_id = $mid; sent_time = [string](Get-NowMs); quota = @{ dailyQuota = '500'; remainingQuota = '499' } } }
        $after = @{ app_id = $z.app_id; sender = @{ id = $OA }; recipient = @{ id = $ph }; event_name = 'user_received_message'; message = @{ delivery_time = [string](Get-NowMs); msg_id = $mid; tracking_id = [string]$j.tracking_id }; timestamp = [string](Get-NowMs) }
      } else {
        [void]$sent.Add(@{ kind = 'zbs_uid'; to = [string]$j.user_id; template_id = $tid; data = $j.template_data; msg_id = $mid })
        Send-Json $ctx 200 @{ error = 0; message = 'Success'; data = @{ message_id = $mid; user_id = [string]$j.user_id; quota = @{ quota_type = 'purchase_quota'; owner_type = 'OA'; owner_id = $OA } }; sent_time = [string](Get-NowMs) }
      }
      continue
    }
    if ($m -eq 'GET' -and $p -eq '/template/info/v2') {
      if (-not (Test-Access $ctx)) { continue }
      $tid = [string]$q['template_id']
      $stt = if ($tid.StartsWith('9')) { 'PENDING_REVIEW' } else { 'ENABLE' }
      Send-Json $ctx 200 @{ error = 0; message = 'Success'; data = @{ templateId = $tid; templateName = "Mau gia lap $tid"; status = $stt; reason = $(if ($stt -eq 'ENABLE') { 'Template da duoc duyet' } else { 'Template dang duoc kiem duyet' }); listParams = @(); price_sdt = '300'; price_uid = '210' } }
      continue
    }
    if ($m -eq 'POST' -and $p -eq '/mock/user-message') {
      $j = (Read-Body $ctx) | ConvertFrom-Json
      $uid = [string]$j.uid; $users[$uid] = @{ last = Get-Date }
      $seq++
      $ev = @{ app_id = $z.app_id; sender = @{ id = $uid }; user_id_by_app = 'app' + $uid; recipient = @{ id = $OA }; event_name = 'user_send_text'; message = @{ text = [string]$j.text; msg_id = 'in' + (New-Id 8) + $seq }; timestamp = [string](Get-NowMs) }
      $r = Send-Webhook $ev
      Send-Json $ctx 200 @{ ok = $true; webhook_http = $r.http; webhook_ms = $r.ms; msg_id = $ev.message.msg_id }
      continue
    }
    if ($m -eq 'POST' -and $p -eq '/mock/event') {
      $j = (Read-Body $ctx) | ConvertFrom-Json
      $ev = $j.payload
      if (-not $ev.timestamp) { $ev | Add-Member -NotePropertyName timestamp -NotePropertyValue ([string](Get-NowMs)) -Force }
      if (-not $ev.app_id) { $ev | Add-Member -NotePropertyName app_id -NotePropertyValue $z.app_id -Force }
      $body = $ev | ConvertTo-Json -Compress -Depth 8
      $sig = if ($j.bad_signature) { 'mac=' + ('0' * 64) } else { 'mac=' + (Get-ZaloSignature $z.app_id $body ([string]$ev.timestamp) $z.oa_secret_key) }
      $r = Invoke-ZaloHttp 'POST' "http://localhost:$($z.worker_port)/zalo/webhook" @{ 'X-ZEvent-Signature' = $sig; num_retry = [string]$j.num_retry } $body 'application/json'
      Send-Json $ctx 200 @{ ok = $true; webhook_http = $r.http; webhook_ms = $r.ms; body = $r.body }
      continue
    }
    if ($m -eq 'POST' -and $p -eq '/mock/control') {
      $j = (Read-Body $ctx) | ConvertFrom-Json
      if ($j.fail) { $state.fail = [string]$j.fail }
      if ($j.expire_access) { foreach ($k in @($access.Keys)) { $access[$k] = (Get-Date).AddSeconds(-1) } }
      if ($j.revoke_refresh) { $refresh.Clear() }
      if ($j.age_user) { $users[[string]$j.age_user.uid] = @{ last = (Get-Date).AddDays(-[int]$j.age_user.days) } }
      if ($j.clear_sent) { $sent.Clear() }
      Send-Json $ctx 200 @{ ok = $true; fail = $state.fail }
      continue
    }
    if ($m -eq 'GET' -and $p -eq '/mock/sent') { Send-Json $ctx 200 @{ count = $sent.Count; items = @($sent) }; continue }
    Send-Json $ctx 404 @{ error = -1; message = 'mock: khong co duong dan nay' }
  } catch {
    Write-Host "  ! $($_.Exception.Message)" -ForegroundColor Yellow
    try { $ctx.Response.StatusCode = 500; $ctx.Response.Close() } catch {}
  } finally {
    # Sau khi tra loi: bao "khach da nhan tin" ve webhook nhu Zalo that (chay ca khi nhanh tren da "continue")
    if ($after) { try { Send-Webhook $after | Out-Null } catch {} }
  }
}
