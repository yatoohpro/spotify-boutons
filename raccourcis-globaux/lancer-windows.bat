@echo off
cd /d "%~dp0"
python -m pip install --quiet pynput
python spotify_raccourcis.py
pause
