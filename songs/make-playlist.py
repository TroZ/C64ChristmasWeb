#!/usr/bin/env python3
"""
make-playlist.py - builds the song list for the Enhanced version of the demo.

Put Christmas music in this folder (sub-folders are fine), then run:

    python3 make-playlist.py

It finds every music file below this folder, reads its title, artist and album
tags, and writes playlist.json, plus playlist.js (the same list as a script,
so the page also works when opened straight from disk).

Tags are read from MP3 (ID3v1/ID3v2), FLAC, Ogg Vorbis/Opus and M4A/AAC files.
Files without tags are listed under their file name. Needs only Python 3.
"""
import json
import os
import struct
import sys
from datetime import datetime, timezone

EXTENSIONS = {'.mp3', '.m4a', '.aac', '.mp4', '.ogg', '.oga', '.opus', '.flac', '.wav', '.webm'}


def text(data, enc):
    """Decode an ID3 text frame body (enc is the frame's encoding byte)."""
    try:
        if enc == 0:
            s = data.decode('latin-1')
        elif enc == 1:
            s = data.decode('utf-16')
        elif enc == 2:
            s = data.decode('utf-16-be')
        else:
            s = data.decode('utf-8')
    except UnicodeDecodeError:
        s = data.decode('latin-1', 'replace')
    return s.split('\x00')[0].strip()


def syncsafe(b):
    return (b[0] << 21) | (b[1] << 14) | (b[2] << 7) | b[3]


def read_id3v2(f):
    f.seek(0)
    head = f.read(10)
    if len(head) < 10 or head[:3] != b'ID3':
        return {}
    major, flags = head[3], head[5]
    size = syncsafe(head[6:10])
    body = f.read(size)
    if flags & 0x80 and major < 4:          # whole-tag unsynchronisation (v2.2/2.3)
        body = body.replace(b'\xff\x00', b'\xff')
    p = 0
    if flags & 0x40:                        # extended header
        p = syncsafe(body[0:4]) if major == 4 else struct.unpack('>I', body[0:4])[0] + 4
    names = {'TIT2': 'title', 'TPE1': 'artist', 'TALB': 'album',
             'TT2': 'title', 'TP1': 'artist', 'TAL': 'album'}
    tags = {}
    while p < len(body):
        if major == 2:
            if p + 6 > len(body) or body[p] == 0:
                break
            fid = body[p:p + 3].decode('latin-1')
            fsize = (body[p + 3] << 16) | (body[p + 4] << 8) | body[p + 5]
            p += 6
        else:
            if p + 10 > len(body) or body[p] == 0:
                break
            fid = body[p:p + 4].decode('latin-1')
            fsize = syncsafe(body[p + 4:p + 8]) if major == 4 else struct.unpack('>I', body[p + 4:p + 8])[0]
            p += 10
        data = body[p:p + fsize]
        p += fsize
        if fid in names and data and names[fid] not in tags:
            value = text(data[1:], data[0])
            if value:
                tags[names[fid]] = value
    return tags


def read_id3v1(f):
    try:
        f.seek(-128, 2)
    except OSError:
        return {}
    b = f.read(128)
    if b[:3] != b'TAG':
        return {}
    tags = {}
    for key, a, z in (('title', 3, 33), ('artist', 33, 63), ('album', 63, 93)):
        v = b[a:z].split(b'\x00')[0].decode('latin-1').strip()
        if v:
            tags[key] = v
    return tags


def vorbis_comments(b):
    """Parse a Vorbis comment block (FLAC, Ogg Vorbis, Opus)."""
    tags = {}
    try:
        n = struct.unpack('<I', b[0:4])[0]
        p = 4 + n
        count = struct.unpack('<I', b[p:p + 4])[0]
        p += 4
        for _ in range(count):
            n = struct.unpack('<I', b[p:p + 4])[0]
            p += 4
            k, _, v = b[p:p + n].decode('utf-8', 'replace').partition('=')
            p += n
            k = k.lower()
            if k in ('title', 'artist', 'album') and v and k not in tags:
                tags[k] = v.strip()
    except (struct.error, IndexError):
        pass
    return tags


def read_flac(f):
    f.seek(0)
    if f.read(4) != b'fLaC':
        return {}
    while True:
        h = f.read(4)
        if len(h) < 4:
            return {}
        last, kind, size = h[0] & 0x80, h[0] & 0x7f, int.from_bytes(h[1:4], 'big')
        if kind == 4:
            return vorbis_comments(f.read(size))
        f.seek(size, 1)
        if last:
            return {}


def read_ogg(f):
    f.seek(0)
    b = f.read(65536)
    for marker in (b'\x03vorbis', b'OpusTags'):
        i = b.find(marker)
        if i >= 0:
            return vorbis_comments(b[i + len(marker):])
    return {}


def read_mp4(f):
    names = {b'\xa9nam': 'title', b'\xa9ART': 'artist', b'aART': 'artist', b'\xa9alb': 'album'}
    tags = {}

    def walk(start, end, path):
        p = start
        while p + 8 <= end:
            f.seek(p)
            size, kind = struct.unpack('>I4s', f.read(8))
            head = 8
            if size == 1:
                size = struct.unpack('>Q', f.read(8))[0]
                head = 16
            elif size == 0:
                size = end - p
            if size < head:
                return
            if kind in (b'moov', b'udta', b'ilst'):
                walk(p + head, p + size, path + [kind])
            elif kind == b'meta':
                walk(p + head + 4, p + size, path + [kind])      # meta has 4 bytes of version/flags
            elif path and path[-1] == b'ilst' and kind in names:
                f.seek(p + head)
                inner = f.read(size - head)
                if inner[4:8] == b'data' and names[kind] not in tags:
                    v = inner[16:struct.unpack('>I', inner[0:4])[0]].decode('utf-8', 'replace').strip()
                    if v:
                        tags[names[kind]] = v
            p += size

    f.seek(0, 2)
    try:
        walk(0, f.tell(), [])
    except struct.error:
        pass
    return tags


def read_tags(path):
    ext = os.path.splitext(path)[1].lower()
    try:
        with open(path, 'rb') as f:
            if ext == '.flac':
                return read_flac(f)
            if ext in ('.ogg', '.oga', '.opus'):
                return read_ogg(f)
            if ext in ('.m4a', '.mp4', '.aac'):
                return read_mp4(f) or read_id3v2(f)
            tags = read_id3v1(f)
            tags.update(read_id3v2(f))      # ID3v2 wins over the 30-character ID3v1 fields
            return tags
    except OSError:
        return {}


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    songs = []
    for root, dirs, files in os.walk(here):
        dirs.sort()
        for name in sorted(files):
            if os.path.splitext(name)[1].lower() not in EXTENSIONS:
                continue
            full = os.path.join(root, name)
            rel = os.path.relpath(full, here).replace(os.sep, '/')
            tags = read_tags(full)
            songs.append({
                'path': rel,
                'title': tags.get('title') or os.path.splitext(name)[0],
                'artist': tags.get('artist', ''),
                'album': tags.get('album', ''),
            })
    songs.sort(key=lambda s: s['path'].lower())
    data = {'generated': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'songs': songs}
    body = json.dumps(data, indent=2, ensure_ascii=False)
    with open(os.path.join(here, 'playlist.json'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(body + '\n')
    with open(os.path.join(here, 'playlist.js'), 'w', encoding='utf-8', newline='\n') as f:
        f.write('// Generated by make-playlist: the same list as playlist.json, for pages opened from disk.\n')
        f.write('var XMAS_PLAYLIST = ' + body + ';\n')
    print('Found %d songs. Wrote playlist.json and playlist.js.' % len(songs))


if __name__ == '__main__':
    sys.exit(main())
