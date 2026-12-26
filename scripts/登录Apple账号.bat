@echo off
chcp 65001 >nul
title 登录 Apple Music 账号
cd /d "D:\apple-music-downloader"
if not exist "第一步-登录Apple账号.bat" (
  echo.
  echo 找不到登录脚本：D:\apple-music-downloader\第一步-登录Apple账号.bat
  echo 请确认这个目录还在（登录凭证和下载后端都在里面，不能搬走）。
  echo.
  pause
  exit /b 1
)
call "第一步-登录Apple账号.bat"
