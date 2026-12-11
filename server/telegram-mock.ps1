<#
  AG^House - Telegram Bot API GIA LAP (che do "mock"). Khong gui gi ra Internet.
  zalo-worker.ps1 tu chay file nay khi telegram.mode = "mock" (mac dinh).

  Phuong thuc Bot API gia lap (cung duong dan /bot<token>/<method>, cung dang phan hoi {ok, result | error_code, description}):
    getMe, getWebhookInfo, deleteWebhook, getUpdates (offset, limit, timeout - long polling that), sendMessage
  Duong dan dieu khien cho kiem thu:
    POST /mock/user-message {chat_id, text, first_name, chat_type}   khach nhan tin cho bot
    POST /mock/contact      {chat_id, phone, own}                    khach bam nut "Chia se so dien thoai" (own=false: gui so nguoi khac)
    POST /mock/photo        {chat_id, caption}                       khach gui anh
    POST /mock/block        {chat_id, blocked}                       khach chan / mo lai bot (my_chat_member)
    POST /mock/control      {fail: none|429|5xx|net|401, times, clear_sent, webhook_url}
    GET  /mock/sent         tin bot da gui
    GET  /mock/state        so update dang cho
  File chi dung ky tu ASCII.
#>
param([string]$Config = (Join-Path $PSScriptRoot 'config.local.json'))
$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding($false)
. (Join-Path $PSScriptRoot 'zalo-lib.ps1')
$cfg = [IO.File]::ReadAllText($Config, $utf8) | ConvertFrom-Json
$tg = Get-TelegramConfig $cfg
$BOT = [ordered]@{ id = 7000000001; is_bot = $true; first_name = 'An Gia House (gia lap)'; username = 'AGHouseMockBot' }
$updates = New-Object Collections.ArrayList   # chua duoc xac nhan bang offset
$sent = New-Object Collections.ArrayList
$chats = @{}                                  # chat_id -> @{ blocked }
$state = @{ fail = 'none'; times = 0; webhook = ''; next_update = 500000001; msg = 1000 }
$waiter = $null                               # getUpdates dang cho (long polling)

function Get-Unix { return [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() }
function Send-Json($ctx, [int]$status, $obj) {
  $b = $utf8.GetBytes(($obj | ConvertTo-Json -Compress -Depth 10)); $res = $ctx.Response
  $res.StatusCode = $status; $res.ContentType = 'application/json; charset=utf-8'; $res.ContentLength64 = $b.Length
  $res.OutputStream.Write($b, 0, $b.Length); $res.Close()
}
function Send-Err($ctx, [int]$code, [string]$desc, $params) {
  $o = [ordered]@{ ok = $false; error_code = $code; description = $desc }
  if ($params) { $o.parameters = $params }
  Send-Json $ctx $code $o
}
function Read-Json($ctx) {
  $sr = New-Object IO.StreamReader($ctx.Request.InputStream, $utf8); $t = $sr.ReadToEnd(); $sr.Dispose()
  if (-not $t) { return [pscustomobject]@{} }
  $o = ConvertFrom-Json $t; return $o
}
function Add-Update($u) {
  $u.update_id = $state.next_update; $state.next_update++
  [void]$updates.Add($u)
}
function Get-User([string]$chat, [string]$first) { return [ordered]@{ id = [long]$chat; is_bot = $false; first_name = $(if ($first) { $first } else { 'Khach' }) } }
function Add-Message([string]$chat, [string]$first, [string]$type, $extra) {
  $state.msg++
  $m = [ordered]@{ message_id = $state.msg; from = (Get-User $chat $first); chat = [ordered]@{ id = [long]$chat; type = $type; first_name = $first }; date = (Get-Unix) }
  foreach ($k in $extra.Keys) { $m[$k] = $extra[$k] }
  Add-Update ([ordered]@{ update_id = 0; message = $m })
  return $m.message_id
}
function Send-Updates($ctx, [int]$limit) {
  $list = @($updates | Select-Object -First $limit)
  Send-Json $ctx 200 ([ordered]@{ ok = $true; result = $list })
}

$listener = New-Object Net.HttpListener
$listener.Prefixes.Add("http://localhost:$($tg.mock_port)/")
$listener.Start()
Write-Host "Telegram GIA LAP: http://localhost:$($tg.mock_port)/ (bot @$($BOT.username))" -ForegroundColor Cyan
while ($listener.IsListening) {
  $task = $listener.GetContextAsync()
  while (-not $task.Wait(150)) {
    if ($waiter -and ($updates.Count -gt 0 -or (Get-Date) -ge $waiter.until)) {
      try { Send-Updates $waiter.ctx $waiter.limit } catch {}
      $waiter = $null
    }
  }
  $ctx = $task.Result
  try {
    $p = $ctx.Request.Url.AbsolutePath; $m = $ctx.Request.HttpMethod
    if ($p -match '^/bot([^/]+)/(\w+)$') {
      $token = $Matches[1]; $method = $Matches[2]
      if ($token -ne $tg.bot_token -or $state.fail -eq '401') { Send-Err $ctx 401 'Unauthorized' $null; continue }
      $j = Read-Json $ctx
      switch ($method) {
        'getMe' { Send-Json $ctx 200 ([ordered]@{ ok = $true; result = $BOT }) }
        'getWebhookInfo' { Send-Json $ctx 200 ([ordered]@{ ok = $true; result = [ordered]@{ url = $state.webhook; has_custom_certificate = $false; pending_update_count = $updates.Count } }) }
        'deleteWebhook' {
          $state.webhook = ''
          if ($j.drop_pending_updates -eq $true) { $updates.Clear() }
          Send-Json $ctx 200 ([ordered]@{ ok = $true; result = $true; description = 'Webhook was deleted' })
        }
        'getUpdates' {
          if ($state.webhook) { Send-Err $ctx 409 "Conflict: can't use getUpdates method while webhook is active; use deleteWebhook to delete the webhook first" $null; break }
          # offset: xac nhan moi update co update_id < offset (tai lieu Bot API)
          if ($j.offset) { $off = [long]$j.offset; foreach ($u in @($updates)) { if ([long]$u.update_id -lt $off) { $updates.Remove($u) } } }
          $limit = if ($j.limit) { [Math]::Min([Math]::Max([int]$j.limit, 1), 100) } else { 100 }
          $tout = if ($j.timeout) { [int]$j.timeout } else { 0 }
          if ($updates.Count -gt 0 -or $tout -le 0) { Send-Updates $ctx $limit; break }
          if ($waiter) { try { Send-Err $waiter.ctx 409 'Conflict: terminated by other getUpdates request; make sure that only one bot instance is running' $null } catch {} }
          $waiter = @{ ctx = $ctx; limit = $limit; until = (Get-Date).AddSeconds($tout) }
        }
        'sendMessage' {
          if ($state.fail -ne 'none' -and $state.times -ne 0) {
            $f = $state.fail
            if ($state.times -gt 0) { $state.times--; if ($state.times -eq 0) { $state.fail = 'none' } }
            if ($f -eq '429') { Send-Err $ctx 429 'Too Many Requests: retry after 3' @{ retry_after = 3 }; break }
            if ($f -eq '5xx') { Send-Err $ctx 502 'Bad Gateway' $null; break }
            if ($f -eq 'net') { $ctx.Response.Abort(); break }
          }
          $chat = [string]$j.chat_id; $text = [string]$j.text
          if (-not $text) { Send-Err $ctx 400 'Bad Request: message text is empty' $null; break }
          if ($text.Length -gt 4096) { Send-Err $ctx 400 'Bad Request: message is too long' $null; break }
          if (-not $chats.ContainsKey($chat)) { Send-Err $ctx 400 'Bad Request: chat not found' $null; break }
          if ($chats[$chat].blocked) { Send-Err $ctx 403 'Forbidden: bot was blocked by the user' $null; break }
          $state.msg++
          [void]$sent.Add([ordered]@{ chat_id = $chat; text = $text; reply_markup = $j.reply_markup; message_id = $state.msg })
          Send-Json $ctx 200 ([ordered]@{ ok = $true; result = [ordered]@{ message_id = $state.msg; from = $BOT; chat = [ordered]@{ id = [long]$chat; type = 'private' }; date = (Get-Unix); text = $text } })
        }
        default { Send-Err $ctx 404 'Not Found: method not found' $null }
      }
      continue
    }
    if ($m -eq 'POST' -and $p -eq '/mock/user-message') {
      $j = Read-Json $ctx; $chat = [string]$j.chat_id
      $type = if ($j.chat_type) { [string]$j.chat_type } else { 'private' }
      if ($type -eq 'private') {
        if ($chats.ContainsKey($chat) -and $chats[$chat].blocked) {   # khach nhan lai = da mo chan
          $chats[$chat].blocked = $false
          Add-Update ([ordered]@{ update_id = 0; my_chat_member = [ordered]@{ chat = [ordered]@{ id = [long]$chat; type = 'private' }; from = (Get-User $chat $j.first_name); date = (Get-Unix)
            old_chat_member = [ordered]@{ status = 'kicked'; user = $BOT }; new_chat_member = [ordered]@{ status = 'member'; user = $BOT } } })
        }
        if (-not $chats.ContainsKey($chat)) { $chats[$chat] = @{ blocked = $false } }
      }
      $id = Add-Message $chat ([string]$j.first_name) $type @{ text = [string]$j.text }
      Send-Json $ctx 200 @{ ok = $true; message_id = $id; pending = $updates.Count }; continue
    }
    if ($m -eq 'POST' -and $p -eq '/mock/contact') {
      $j = Read-Json $ctx; $chat = [string]$j.chat_id
      if (-not $chats.ContainsKey($chat)) { $chats[$chat] = @{ blocked = $false } }
      $own = -not ($j.own -eq $false)
      $c = [ordered]@{ phone_number = [string]$j.phone; first_name = $(if ($j.first_name) { [string]$j.first_name } else { 'Khach' }); user_id = $(if ($own) { [long]$chat } else { [long]$chat + 1 }) }
      $id = Add-Message $chat $c.first_name 'private' @{ contact = $c }
      Send-Json $ctx 200 @{ ok = $true; message_id = $id }; continue
    }
    if ($m -eq 'POST' -and $p -eq '/mock/photo') {
      $j = Read-Json $ctx; $chat = [string]$j.chat_id
      if (-not $chats.ContainsKey($chat)) { $chats[$chat] = @{ blocked = $false } }
      $x = @{ photo = @([ordered]@{ file_id = 'mockfile' + $state.msg; file_unique_id = 'u' + $state.msg; width = 90; height = 90 }) }
      if ($j.caption) { $x.caption = [string]$j.caption }
      $id = Add-Message $chat 'Khach' 'private' $x
      Send-Json $ctx 200 @{ ok = $true; message_id = $id }; continue
    }
    if ($m -eq 'POST' -and $p -eq '/mock/block') {
      $j = Read-Json $ctx; $chat = [string]$j.chat_id; $b = -not ($j.blocked -eq $false)
      if (-not $chats.ContainsKey($chat)) { $chats[$chat] = @{ blocked = $false } }
      $chats[$chat].blocked = $b
      Add-Update ([ordered]@{ update_id = 0; my_chat_member = [ordered]@{ chat = [ordered]@{ id = [long]$chat; type = 'private' }; from = (Get-User $chat 'Khach'); date = (Get-Unix)
        old_chat_member = [ordered]@{ status = $(if ($b) { 'member' } else { 'kicked' }); user = $BOT }; new_chat_member = [ordered]@{ status = $(if ($b) { 'kicked' } else { 'member' }); user = $BOT } } })
      Send-Json $ctx 200 @{ ok = $true; blocked = $b }; continue
    }
    if ($m -eq 'POST' -and $p -eq '/mock/control') {
      $j = Read-Json $ctx
      if ($j.fail) { $state.fail = [string]$j.fail; $state.times = $(if ($j.times) { [int]$j.times } else { -1 }) }
      if ($j.clear_sent) { $sent.Clear() }
      if ($null -ne $j.webhook_url) { $state.webhook = [string]$j.webhook_url }
      Send-Json $ctx 200 @{ ok = $true; fail = $state.fail; times = $state.times; webhook = $state.webhook }; continue
    }
    if ($m -eq 'GET' -and $p -eq '/mock/sent') { Send-Json $ctx 200 @{ count = $sent.Count; items = @($sent) }; continue }
    if ($m -eq 'GET' -and $p -eq '/mock/state') { Send-Json $ctx 200 @{ pending = $updates.Count; waiting = [bool]$waiter; chats = $chats.Count }; continue }
    Send-Json $ctx 404 @{ ok = $false; description = 'mock: khong co duong dan nay' }
  } catch {
    Write-Host "  ! $($_.Exception.Message)" -ForegroundColor Yellow
    try { $ctx.Response.StatusCode = 500; $ctx.Response.Close() } catch {}
  }
}
