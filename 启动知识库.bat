@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo.
echo ============================================
echo   MDTool - 本地 AI 技术知识库一键启动
echo ============================================
echo.

if not exist "node_modules" (
  echo [1/3] 首次运行，正在安装依赖 ^(npmmirror^)...
  call npm install --registry=https://registry.npmmirror.com --legacy-peer-deps --no-audit --no-fund
  if errorlevel 1 (
    echo 依赖安装失败，请确认已安装 Node.js 20+。
    pause
    exit /b 1
  )
)

if not exist "dist\cli\index.js" (
  echo [2/3] 正在构建本地工作台...
  call npm run build
  if errorlevel 1 (
    echo 构建失败，请检查错误信息。
    pause
    exit /b 1
  )
)

if not exist "%USERPROFILE%\.mdtool\config.json" (
  echo [3/3] 首次初始化知识库并安装跨三端 /wiki Skill...
  node dist\cli\index.js init
)

node dist\cli\index.js serve --open
if errorlevel 1 (
  echo.
  echo 服务启动失败，请查看上方错误信息。
  pause
)
