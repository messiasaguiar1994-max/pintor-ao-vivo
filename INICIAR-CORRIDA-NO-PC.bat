@echo off
chcp 65001 >nul
title Corrida da Live - servidor no PC
cd /d "%~dp0servidor"
where node >nul 2>nul || (echo. & echo  Falta o Node.js. Instale em https://nodejs.org ^(botao LTS^) e abra este arquivo de novo. & pause & exit /b)
if not exist node_modules (echo  Instalando ^(so na primeira vez, pode demorar uns minutos^)... & call npm install --omit=dev)
set IP=
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do if not defined IP set IP=%%a
set IP=%IP: =%
echo.
echo  ============ CORRIDA DA LIVE rodando no seu PC ============
echo.
echo  Link para o LIVE Studio (troque SEU_USUARIO):
echo     http://localhost:3000/corrida?u=SEU_USUARIO^&leve=1^&adm=1
echo.
echo  Controle remoto no celular (celular no mesmo Wi-Fi do PC):
echo     http://%IP%:3000/controle
echo.
echo  Deixe esta janela ABERTA durante toda a live.
echo  ===========================================================
echo.
node server.js
pause
