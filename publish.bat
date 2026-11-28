@echo off
cd /d "%~dp0"
title Публикация портала УМК

echo === 1. Сборка ===
python tools/build.py
if errorlevel 1 goto err

echo.
echo === 2. Проверка ===
python tools/verify.py
if errorlevel 1 goto err

echo.
echo === 3. Публикация ===
git add -A
git diff --cached --quiet
if errorlevel 1 (
    git commit -m "Обновление каталога УМК"
) else (
    echo Изменений нет - коммит не нужен.
)
git push
if errorlevel 1 goto err

echo.
echo ============================================
echo  Готово. Сайт обновится примерно через минуту:
echo  https://egorbagriy-design.github.io/umk-portal/
echo ============================================
pause
exit /b 0

:err
echo.
echo ОШИБКА: публикация отменена. Разберитесь с сообщением выше.
pause
exit /b 1
