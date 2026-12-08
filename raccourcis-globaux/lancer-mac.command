#!/bin/bash
cd "$(dirname "$0")"
python3 -m pip install --quiet --user pynput
python3 spotify_raccourcis.py
