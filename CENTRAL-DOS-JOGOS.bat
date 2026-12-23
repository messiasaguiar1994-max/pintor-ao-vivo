<# : -------- parte do Windows (nao mexa) --------
@echo off
title Central dos Jogos da Live
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f='%~f0'; iex ((Get-Content -LiteralPath $f -Raw) -replace '(?s)^.*?\n#[>]','')"
pause
exit /b
#>
# =====================================================================
#  CENTRAL DOS JOGOS DA LIVE - roda os jogos no seu PC, sem o Render
#  Baixa cada jogo do seu GitHub, instala na primeira vez e abre.
#  Tudo fica em C:\JogosDaLive (as suas chaves ficam so no seu PC).
# =====================================================================
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$DONO = 'messiasaguiar1994-max'
$BASE = 'C:\JogosDaLive'
New-Item -ItemType Directory -Force -Path $BASE | Out-Null
$CFG = Join-Path $BASE 'config.json'

# nome, repositorio, pasta do servidor, arquivo, porta, link do LIVE Studio ({u} = seu @), outros links
$JOGOS = @(
  @{ n = 'Corrida Maluca (com ADM)'; repo = 'pintor-ao-vivo'; dir = 'servidor'; arq = 'server.js'; porta = 3001; link = '/corrida?u={u}&leve=1&adm=1'; extra = @('Controle do ADM no celular: /controle') },
  @{ n = 'Pintor ao Vivo'; repo = 'pintor-ao-vivo'; dir = 'servidor'; arq = 'server.js'; porta = 3001; link = '/jogo?u={u}'; extra = @() },
  @{ n = 'Pescaria'; repo = 'Tiktok-Pescaria'; dir = 'servidor'; arq = 'server.js'; porta = 3002; link = '/jogo/?u={u}'; extra = @() },
  @{ n = 'Casamento Zumbi'; repo = 'Casamento-de-Louva-a-Deus'; dir = 'servidor'; arq = 'server.js'; porta = 8787; link = '/'; extra = @() },
  @{ n = 'Adedonha'; repo = 'Adedonha-Ao-Vivo'; dir = '.'; arq = 'server.js'; porta = 3000; link = '/jogo'; extra = @('Painel (so voce ve): /painel') },
  @{ n = 'ASMR Builder'; repo = 'asnr-bUILDER'; dir = 'servidor'; arq = 'server.js'; porta = 3006; link = '/?u={u}'; extra = @() },
  @{ n = 'A Ultima Escolha'; repo = 'A-Ultima-Escolha'; dir = '.'; arq = 'server.js'; porta = 3007; link = '/'; extra = @('Painel (so voce ve): /admin') },
  @{ n = 'Tio Julius'; repo = 'Tio-Julius'; dir = '.'; arq = 'server.js'; porta = 3008; link = '/?user={u}&auto=1{voz}'; extra = @() },
  @{ n = 'Julius Batalha'; repo = 'Julius-Batalha'; dir = '.'; arq = 'server.js'; porta = 3009; link = '/?user={u}&auto=1{voz}'; extra = @() },
  @{ n = 'Luga, o Ovo Rabugento'; repo = 'luga-o-ovo-rabujento'; dir = '.'; arq = 'server.js'; porta = 3010; link = '/?user={u}&auto=1'; extra = @('Controle no celular: /controle.html') }
)

function LerCfg { if (Test-Path $CFG) { try { return Get-Content $CFG -Raw | ConvertFrom-Json } catch {} } return [pscustomobject]@{ usuario = ''; EULER_API_KEY = ''; OPENAI_API_KEY = ''; FISH_API_KEY = ''; FISH_VOICE_ID = '' } }
function SalvarCfg($c) { $c | ConvertTo-Json | Set-Content -Path $CFG -Encoding UTF8 }
function Linha { Write-Host ('-' * 64) -ForegroundColor DarkGray }

function TemNode {
  if (Get-Command node -ErrorAction SilentlyContinue) { return $true }
  Write-Host ''; Write-Host ' Falta o Node.js neste PC. Vou abrir o site: baixe a versao LTS, instale e abra a Central de novo.' -ForegroundColor Yellow
  Start-Process 'https://nodejs.org/pt'; return $false
}

function Baixar($repo, [switch]$forcar) {
  $pasta = Join-Path $BASE $repo
  if ((Test-Path $pasta) -and -not $forcar) { return $pasta }
  Write-Host " Baixando $repo do GitHub..." -ForegroundColor Cyan
  $zip = Join-Path $env:TEMP "$repo.zip"; $tmp = Join-Path $env:TEMP "jogo_$repo"
  Invoke-WebRequest -UseBasicParsing -Uri "https://codeload.github.com/$DONO/$repo/zip/refs/heads/main" -OutFile $zip
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
  Expand-Archive -Path $zip -DestinationPath $tmp -Force
  $dentro = Get-ChildItem $tmp | Select-Object -First 1
  # guarda as pecas ja instaladas (node_modules) para nao instalar tudo de novo
  $guardar = @()
  if (Test-Path $pasta) {
    Get-ChildItem $pasta -Recurse -Directory -Filter node_modules -Depth 2 -ErrorAction SilentlyContinue | ForEach-Object {
      $rel = $_.FullName.Substring($pasta.Length).TrimStart('\'); $dest = Join-Path $dentro.FullName $rel
      if (-not (Test-Path $dest)) { Move-Item $_.FullName $dest }
    }
    Remove-Item $pasta -Recurse -Force
  }
  Move-Item $dentro.FullName $pasta
  Remove-Item $zip -Force; Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
  return $pasta
}

function Instalar($dir) {
  if (Test-Path (Join-Path $dir 'node_modules')) { return }
  Write-Host ' Primeira vez: instalando as pecas do jogo (1 a 3 minutos)...' -ForegroundColor Cyan
  Push-Location $dir
  & cmd /c 'npm install --omit=dev --no-audit --no-fund'
  Pop-Location
}

function IpDoPc {
  try { (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notmatch '^(127|169\.254)\.' -and $_.PrefixOrigin -ne 'WellKnown' } | Select-Object -First 1).IPAddress } catch { '' }
}

function Abrir($j, $c) {
  if (-not (TemNode)) { return }
  if (-not $c.usuario) { $c.usuario = (Read-Host ' Qual o @ da conta do TikTok que vai fazer a live').Trim().TrimStart('@'); SalvarCfg $c }
  $pasta = Baixar $j.repo
  $dir = (Resolve-Path (Join-Path $pasta $j.dir)).Path
  Instalar $dir
  # chaves (so as que estiverem preenchidas)
  foreach ($k in 'EULER_API_KEY', 'OPENAI_API_KEY', 'FISH_API_KEY', 'FISH_VOICE_ID', 'FISH_VOICE_STREAMER') { if ($c.$k) { Set-Item -Path "env:$k" -Value $c.$k } }
  $env:PORT = "$($j.porta)"
  $titulo = "$($j.n) - NAO FECHE ESTA JANELA durante a live"
  Start-Process -FilePath 'cmd.exe' -ArgumentList "/k title $titulo & cd /d `"$dir`" & node $($j.arq)" -WorkingDirectory $dir
  $voz = ''; if ($c.FISH_VOICE_ID) { $voz = "&voz=$($c.FISH_VOICE_ID)" }
  $link = "http://localhost:$($j.porta)" + (($j.link -replace '\{u\}', $c.usuario) -replace '\{voz\}', $voz)
  $ip = IpDoPc
  Start-Sleep -Seconds 4
  Write-Host ''; Linha
  Write-Host "  $($j.n) esta rodando no seu PC!" -ForegroundColor Green
  Write-Host ''
  Write-Host '  Link para colocar no LIVE Studio (Adicionar fonte > Link):' -ForegroundColor Yellow
  Write-Host "     $link"
  foreach ($e in $j.extra) { $p = $e.Split(':')[0]; $r = $e.Substring($e.IndexOf(':') + 1).Trim(); Write-Host ''; Write-Host "  $p" -ForegroundColor Yellow; Write-Host "     no PC:      http://localhost:$($j.porta)$r"; if ($ip) { Write-Host "     no celular: http://${ip}:$($j.porta)$r   (celular no mesmo Wi-Fi)" } }
  Write-Host ''
  Write-Host '  (o link tambem foi copiado: e so colar com Ctrl+V)' -ForegroundColor DarkGray
  Linha
  try { Set-Clipboard -Value $link } catch {}
  Start-Process $link
}

function Chaves($c) {
  Write-Host ''
  Write-Host ' Chaves (ficam SO neste PC, em C:\JogosDaLive\config.json). Aperte Enter para manter como esta.' -ForegroundColor Cyan
  Write-Host ' Copie cada chave do painel do Render (Environment) ou do site de cada servico.' -ForegroundColor DarkGray
  foreach ($k in 'EULER_API_KEY', 'OPENAI_API_KEY', 'FISH_API_KEY', 'FISH_VOICE_ID', 'FISH_VOICE_STREAMER') {
    $tem = if ($c.$k) { '(ja preenchida)' } else { '(vazia)' }
    $v = Read-Host "  $k $tem"
    if ($v.Trim()) { $c.$k = $v.Trim() }
  }
  SalvarCfg $c; Write-Host ' Chaves salvas.' -ForegroundColor Green
}

$cfg = LerCfg
while ($true) {
  Write-Host ''; Linha
  Write-Host '                 CENTRAL DOS JOGOS DA LIVE  (no seu PC)' -ForegroundColor Magenta
  Linha
  Write-Host "  Conta da live: @$($cfg.usuario)"
  Write-Host ''
  for ($i = 0; $i -lt $JOGOS.Count; $i++) { Write-Host ("   {0}  {1}" -f ($i + 1), $JOGOS[$i].n) }
  Write-Host ''
  Write-Host '   A  Atualizar todos os jogos (baixar a versao mais nova)'
  Write-Host '   T  Trocar a conta do TikTok'
  Write-Host '   C  Colocar ou trocar as chaves (OpenAI, Fish, Euler)'
  Write-Host '   S  Sair'
  Linha
  $op = (Read-Host ' Digite o numero do jogo ou a letra').Trim().ToUpper()
  try {
    if ($op -eq 'S') { break }
    elseif ($op -eq 'T') { $cfg.usuario = (Read-Host ' Novo @ da conta').Trim().TrimStart('@'); SalvarCfg $cfg }
    elseif ($op -eq 'C') { Chaves $cfg }
    elseif ($op -eq 'A') { $JOGOS | ForEach-Object { $_.repo } | Select-Object -Unique | ForEach-Object { if (Test-Path (Join-Path $BASE $_)) { Baixar $_ -forcar | Out-Null } }; Write-Host ' Tudo atualizado.' -ForegroundColor Green }
    elseif ($op -match '^\d+$' -and [int]$op -ge 1 -and [int]$op -le $JOGOS.Count) { Abrir $JOGOS[[int]$op - 1] $cfg }
  } catch { Write-Host (" Deu um erro: " + $_.Exception.Message) -ForegroundColor Red; Write-Host ' Confira a internet e tente de novo.' -ForegroundColor Red }
}
