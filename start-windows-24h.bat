@echo off
chcp 65001 >nul
title DLSF 24h Runner
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo [错误] 未检测到 Node.js，请先安装 Node.js 18+ LTS 后再运行。
    pause
    exit /b 1
)

for /f "delims=" %%v in ('node -v') do set NODE_VER=%%v
echo 检测到 Node.js 版本: %NODE_VER%

if not exist "node_modules" (
    echo 首次运行，正在安装依赖 ^(npm install^)...
    call npm install
    if errorlevel 1 (
        echo [错误] npm install 失败，请检查网络连接后重试。
        pause
        exit /b 1
    )
)

echo.
echo ============================================================================
echo  DLSF Windows 24 小时守护启动器
echo  1. 抢课/换课与自动重登录已在后端独立运行，开启任务后可安全关闭浏览器。
echo  2. 若要全程无浏览器运行，可传参启动：start-windows-24h.bat --no-browser --auto-start
echo  3. 请在 Windows 电源设置中关闭“睡眠/休眠”（接通电源时设为从不）。
echo  4. 若使用传统控制台窗口，请右键标题栏-属性-取消勾选“快速编辑模式”，
echo     避免鼠标误点击窗口导致进程暂停。
echo  5. 请在 runner.yml 或网页 Auth 面板保存学号和密码，不要只填 Cookie。
echo  6. 按 Ctrl+C 并确认可完全退出；后端异常退出后会在 5 秒后自动重启。
echo ============================================================================
echo.

set FIRST_RUN=1

:loop
if "%FIRST_RUN%"=="1" (
    set "DLSF_NO_BROWSER="
    set FIRST_RUN=0
) else (
    set "DLSF_NO_BROWSER=1"
)

echo [%date% %time%] 正在启动 DLSF 后端...
node --openssl-config=./openssl.cnf app.js %*
echo [%date% %time%] DLSF 进程已退出（退出码: %errorlevel%），5 秒后自动重启...
timeout /t 5 /nobreak >nul
goto loop
