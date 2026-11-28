@echo off
cd /d "%~dp0"
title Правка каталога УМК

echo Запускаю портал с панелью правки...
echo.
echo   Откройте:  http://localhost:8080/
echo   Пароль:    см. файл admin.password
echo.
echo   Кнопка Правка - в правом верхнем углу.
echo   Закройте это окно, когда закончите.
echo.

start "" http://localhost:8080/
python tools/serve.py full 8080
pause
