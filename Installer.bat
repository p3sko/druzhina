@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PY="
rem run each one: "where" also finds a py or python that Windows cannot start
for %%P in (python py) do if not defined PY %%P -c "import sys; sys.exit(sys.version_info < (3, 11))" >nul 2>nul && set "PY=%%P"
if not defined PY (
  echo Python 3.11 ou plus récent est absent. Installe-le depuis https://www.python.org/downloads/ puis relance ce fichier.
  pause
  exit /b 1
)
%PY% -X utf8 _outils\installer.py %*
set "CODE=%ERRORLEVEL%"
pause
exit /b %CODE%
