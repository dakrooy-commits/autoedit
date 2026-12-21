@echo off
setlocal
title Publicar versao do AutoEdit
cd /d "%~dp0"
set "PATH=%PATH%;%ProgramFiles%\nodejs;%ProgramFiles%\GitHub CLI"
for /f "usebackq delims=" %%v in (`node -p "require('./package.json').version"`) do set VERSAO=%%v
for /f "usebackq delims=" %%r in (`node -p "(require('./package.json').updates||{}).repo||'dakrooy-commits/autoedit'"`) do set REPO=%%r
echo Versao em package.json: %VERSAO%  (repositorio %REPO%)
echo Escreva o que mudou em NOVIDADES.md antes de continuar (vira o texto do botao Atualizar).
pause
if not exist NOVIDADES.md echo - Melhorias e correcoes.> NOVIDADES.md
if exist "dist\AutoEdit-%VERSAO%-win.zip" goto subir
call npm install
if errorlevel 1 goto erro
call npx electron-builder --win zip --x64
if errorlevel 1 goto erro
:subir
if not exist "dist\AutoEdit-%VERSAO%-win.zip" (
  echo Nao achei dist\AutoEdit-%VERSAO%-win.zip
  goto erro
)
rem o hash vai junto nas notas (o programa confere antes de instalar)
for /f "usebackq delims=" %%h in (`powershell -NoProfile -Command "(Get-FileHash -Algorithm SHA256 'dist\AutoEdit-%VERSAO%-win.zip').Hash.ToLower()"`) do set HASH=%%h
copy /y NOVIDADES.md "%TEMP%\autoedit-notas.md" >nul
echo.>> "%TEMP%\autoedit-notas.md"
echo SHA256: %HASH%>> "%TEMP%\autoedit-notas.md"
gh auth status >nul 2>nul || gh auth login --web --git-protocol https --hostname github.com
if errorlevel 1 goto erro
gh release create v%VERSAO% "dist\AutoEdit-%VERSAO%-win.zip" -R %REPO% --title "AutoEdit %VERSAO%" --notes-file "%TEMP%\autoedit-notas.md"
if errorlevel 1 goto erro
echo.
echo Publicada. Os AutoEdits abertos vao avisar em ate 6 horas (ou em Ajustes ^> Procurar atualizacao).
pause
exit /b 0
:erro
echo.
echo Algo deu errado. Veja a mensagem acima.
pause
exit /b 1
