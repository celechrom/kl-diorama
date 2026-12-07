#!/usr/bin/env python3
"""Dioramai: cut the Malaysian field recordings into the engine's sample files.

Input: a folder with the original Radio Aporee MP3s (see public/audio/CREDITS.md for links).
Each cut is level-matched (EBU R128 integrated loudness) to the file it replaces, so the
mixer gains in src/audio stay valid. New keys (no old file) use the target LUFS given here.

Usage: python3 scripts/make-kl-audio.py <source-folder>
"""
import json, os, subprocess, sys

SRC = sys.argv[1] if len(sys.argv) > 1 else '/mnt/user-data/uploads/Downloads'
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'audio')

# key: (source file, start s, duration s, channels, extra filter, target LUFS if new key)
CUTS = {
    'rain_storm':        ('20250107HeavyRainOverGeorgeTown.mp3', 180.0, 26.0, 2, 'highpass=f=50', None),
    'reg_park_birds':    ('ambang2.mp3', 45.0, 24.0, 2, 'highpass=f=90', None),
    'reg_night_cafe':    ('ambang.mp3', 60.0, 24.0, 2, 'highpass=f=70', None),
    'reg_park_dusk':     ('SenjaHutanRekreasiASJ19Nov2017.mp3', 205.0, 24.0, 2, 'highpass=f=90', -17.0),
    'train_station_amb': ('dronelog22022013ipohbusterminal.mp3', 30.0, 22.0, 2, 'highpass=f=80', None),
    'thunder_1':         ('MelakaASJPeringgit16Nov2017.mp3', None, 8.0, 1, 'highpass=f=25', None),
    'thunder_2':         ('MelakaASJPeringgit16Nov2017.mp3', None, 8.0, 1, 'highpass=f=25', None),
    'azan_kl':           ('dronelog21022013tanaratahmu.mp3', 14.0, 70.0, 1, 'highpass=f=240,lowpass=f=6000', -26.0),
}
# Melaka thunder: onset windows (s) that contain one roll each (from the waveform); the cut starts 0.6 s before the peak.
THUNDER_WIN = {'thunder_1': (118.0, 132.0), 'thunder_2': (238.0, 250.0)}

def lufs(path):
    r = subprocess.run(['ffmpeg', '-v', 'info', '-i', path, '-af', 'ebur128', '-f', 'null', '-'], capture_output=True, text=True).stderr
    i = r.rfind('I:')
    return float(r[i + 2:].split('LUFS')[0])

def peak_time(path, a, b):
    import numpy as np
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(a), '-t', str(b - a), '-i', path, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], capture_output=True).stdout
    x = np.abs(np.frombuffer(raw, np.int16).astype(np.float32))
    k = 400; env = np.convolve(x, np.ones(k) / k, 'same')
    return a + int(env.argmax()) / 8000.0

def cut(key, spec):
    src, ss, dur, ch, filt, target = spec
    path = os.path.join(SRC, src)
    if ss is None:
        ss = max(0.0, peak_time(path, *THUNDER_WIN[key]) - 0.6)
    old = os.path.join(OUT, key + '.mp3')
    tgt = target if target is not None else lufs(old)
    tmp = f'/tmp/{key}.wav'
    fade = 0.05 if key.startswith('thunder') else 0.4
    af = f'{filt},afade=t=in:d={fade},afade=t=out:st={dur - (2.5 if key.startswith("thunder") else fade)}:d={2.5 if key.startswith("thunder") else fade}'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', f'{ss:.2f}', '-t', str(dur), '-i', path, '-ac', str(ch), '-ar', '44100', '-af', af, tmp], check=True)
    g = min(14.0, tgt - lufs(tmp))  # cap the boost: the quiet Klang beds would bring up mic hiss
    br = '64k' if key == 'azan_kl' else ('96k' if ch == 1 else '112k')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', tmp, '-af', f'volume={g:.2f}dB,alimiter=limit=0.95', '-c:a', 'libmp3lame', '-b:a', br, old], check=True)
    return {'key': key, 'src': src, 'start': round(ss, 2), 'dur': dur, 'gain_db': round(g, 1), 'lufs': round(tgt, 1)}

if __name__ == '__main__':
    print(json.dumps([cut(k, v) for k, v in CUTS.items()], indent=1))
