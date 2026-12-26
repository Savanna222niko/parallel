#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""MusicDL sidecar for parallel.

JSON Lines protocol on stdout (UTF-8); all musicdl console noise is redirected to stderr.
Commands are read from stdin, one JSON object per line:
  {"id": 1, "action": "ping"}
  {"id": 2, "action": "search", "requestId": 10, "keyword": "找自己", "sources": ["KuwoMusicClient"], "limit": 5, "workDir": "..."}
  {"id": 3, "action": "download", "requestId": 11, "keys": ["mdl_1"], "workDir": "..."}
  {"id": 4, "action": "cancel"}
Streaming events share the same stdout channel with "type" fields other than "response".
"""

import sys
import os
import io
import json
import time
import hashlib
import threading
import contextlib
import traceback
from urllib.parse import urljoin
from concurrent.futures import ThreadPoolExecutor

# Keep the real stdout for protocol frames; make every print / rich progress go to stderr.
PROTO_OUT = sys.stdout
if hasattr(PROTO_OUT, "reconfigure"):
    try:
        PROTO_OUT.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
sys.stdout = sys.stderr
if hasattr(sys.stderr, "reconfigure"):
    try:
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

try:
    from musicdl import musicdl
    import musicdl as musicdl_pkg
    from musicdl.modules.utils import SongInfo
    MUSICDL_ERROR = None
except Exception as exc:  # pragma: no cover - reported to the Electron side
    musicdl = None
    musicdl_pkg = None
    SongInfo = None
    MUSICDL_ERROR = "musicdl 未正确安装：%s" % (exc,)

try:
    VERSION = getattr(musicdl_pkg, "__version__", "unknown")
except Exception:
    VERSION = "unknown"

AUDIO_EXTS = {
    ".mp3", ".flac", ".m4a", ".wav", ".ogg", ".oga", ".opus", ".aac",
    ".aiff", ".aif", ".wma", ".ape", ".wv", ".mpc", ".mp+", ".dsf", ".dff",
    ".mka", ".tta", ".spx", ".alac",
}

# Whitelist of sources exposed in the Import page. The client class names must match musicdl.
SOURCES = [
    "NeteaseMusicClient",
    "QQMusicClient",
    "KugouMusicClient",
    "KuwoMusicClient",
    "MiguMusicClient",
    "QianqianMusicClient",
    "SodaMusicClient",
]

STATE_LOCK = threading.RLock()
ITEMS = {}                 # key -> {"client": MusicClient, "song": SongInfo, "meta": dict}
KEY_SEQ = 0
DOWNLOADING = False
CANCEL_FLAG = threading.Event()
SEARCHES = {}

# Search only fetches catalogue metadata; resolving download URLs is deferred
# until the user actually downloads a track. Eagerly resolving every search
# result through musicdl's third-party parsers is what made Netease/QQ crawl.
SEARCH_LIMIT_MAX = 30
SEARCH_HTTP_TIMEOUT = 7
SEARCH_SOURCE_TIMEOUT = 12
RESOLVE_TIMEOUT = 45
PENDING_DOWNLOAD_URL = "https://musicdl.invalid/pending"


def emit(obj):
    try:
        PROTO_OUT.write(json.dumps(obj, ensure_ascii=False) + "\n")
        PROTO_OUT.flush()
    except Exception:
        pass


def respond(req_id, ok=True, data=None, error=None):
    frame = {"type": "response", "id": req_id, "ok": bool(ok)}
    if data is not None:
        frame["data"] = data
    if error is not None:
        frame["error"] = str(error)
    emit(frame)


def safe_text(value, fallback="", limit=300):
    if value is None:
        return fallback
    text = str(value).strip()
    if not text:
        return fallback
    return text[:limit]


def fmt_duration(value):
    try:
        sec = int(round(float(value)))
    except Exception:
        return 0
    return max(0, sec)


def normalize_song(song, source):
    title = safe_text(getattr(song, "song_name", ""), "未知歌曲")
    artist = safe_text(getattr(song, "singers", ""), "未知艺术家")
    album = safe_text(getattr(song, "album", ""), "未知专辑")
    cover = safe_text(getattr(song, "cover_url", ""), "")
    if cover.startswith("//"):
        cover = "https:" + cover
    return {
        "source": source,
        "title": title,
        "artist": artist,
        "album": album,
        "duration": fmt_duration(getattr(song, "duration_s", 0)),
        "ext": safe_text(getattr(song, "ext", ""), "").lower(),
        "fileSize": safe_text(getattr(song, "file_size", ""), ""),
        "cover": cover if cover.startswith("http") else "",
        "identifier": safe_text(getattr(song, "identifier", ""), ""),
    }


def next_key():
    global KEY_SEQ
    with STATE_LOCK:
        KEY_SEQ += 1
        return "mdl_%d" % KEY_SEQ


def trim_items():
    # Bound memory if the user runs lots of searches in one session.
    with STATE_LOCK:
        if len(ITEMS) <= 700:
            return
        for k in list(ITEMS.keys())[: len(ITEMS) - 500]:
            ITEMS.pop(k, None)


def source_limit(source, limit):
    # Metadata-only search is cheap; keep every source on the same generous cap.
    return max(1, min(SEARCH_LIMIT_MAX, int(limit)))


def dig_value(obj, keys, default=""):
    cur = obj
    for key in keys:
        if isinstance(cur, dict):
            cur = cur.get(key)
        elif isinstance(cur, (list, tuple)) and isinstance(key, int) and 0 <= key < len(cur):
            cur = cur[key]
        else:
            return default
        if cur is None:
            return default
    return cur if cur is not None else default


def join_names(items):
    out = []
    for it in items or []:
        if isinstance(it, dict):
            name = safe_text(it.get("name") or it.get("singerName") or it.get("artistName"), "")
            if name:
                out.append(name)
        elif isinstance(it, str) and it.strip():
            out.append(it.strip())
    return ", ".join(out)


def fmt_duration_text(sec):
    n = max(0, int(round(float(sec or 0))))
    if not n:
        return ""
    h, rem = divmod(n, 3600)
    m, s = divmod(rem, 60)
    return ("%d:%02d:%02d" % (h, m, s)) if h else ("%d:%02d" % (m, s))


def meta_songinfo(source, raw):
    """Build a metadata-only SongInfo from a source's raw search result.

    musicdl's normal parsers resolve download URLs through dozens of third-party
    APIs for every hit; here we only map the catalogue fields so search stays fast.
    """
    raw = raw if isinstance(raw, dict) else {}
    title = singers = album = cover = ""
    duration = 0
    identifier = ""
    if source == "NeteaseMusicClient":
        title = raw.get("name") or dig_value(raw, ["al", "name"])
        singers = join_names(raw.get("ar"))
        album = dig_value(raw, ["al", "name"])
        cover = dig_value(raw, ["al", "picUrl"])
        duration = float(raw.get("dt") or 0) / 1000.0
        identifier = raw.get("id")
    elif source == "QQMusicClient":
        title = raw.get("title") or raw.get("name") or raw.get("songname")
        singers = join_names(raw.get("singer")) or raw.get("singername")
        album = dig_value(raw, ["album", "title"]) or dig_value(raw, ["album", "name"]) or raw.get("albumname")
        album_mid = dig_value(raw, ["album", "mid"]) or raw.get("albummid")
        if album_mid:
            cover = "https://y.gtimg.cn/music/photo_new/T002R800x800M000%s.jpg" % album_mid
        duration = raw.get("interval") or 0
        identifier = raw.get("mid") or raw.get("songmid") or raw.get("id")
    elif source == "KugouMusicClient":
        title = (raw.get("songname") or raw.get("SongName") or raw.get("songname_original")
                 or raw.get("OriSongName") or raw.get("filename") or raw.get("FileName")
                 or raw.get("name") or raw.get("Name"))
        singers = (raw.get("singername") or raw.get("SingerName")
                   or join_names(raw.get("singerinfo")) or join_names(raw.get("Singers")))
        album = raw.get("album_name") or raw.get("AlbumName") or dig_value(raw, ["albuminfo", "name"])
        duration = raw.get("duration") or raw.get("Duration") or (float(raw.get("timelen") or 0) / 1000.0)
        identifier = raw.get("hash") or raw.get("FileHash") or raw.get("HQFileHash") or raw.get("SQFileHash")
        cover = (dig_value(raw, ["trans_param", "union_cover"]) or raw.get("cover_url")
                 or raw.get("Image") or raw.get("AlbumImage"))
    elif source == "KuwoMusicClient":
        title = raw.get("SONGNAME") or raw.get("NAME") or raw.get("name") or raw.get("songName")
        singers = raw.get("ARTIST") or raw.get("artist")
        album = raw.get("ALBUM") or raw.get("album")
        duration = raw.get("DURATION") or raw.get("duration") or 0
        identifier = str(raw.get("MUSICRID") or raw.get("musicrid") or "").replace("MUSIC_", "")
        cover = (raw.get("hts_MVPIC") or raw.get("web_albumpic_short") or raw.get("albumpic")
                 or raw.get("pic") or raw.get("MVPIC"))
    elif source == "MiguMusicClient":
        title = raw.get("name") or raw.get("songName")
        singers = join_names(raw.get("singers") or raw.get("singerList"))
        album = raw.get("album") or join_names(raw.get("albums"))
        imgs = raw.get("imgItems") or []
        if imgs and isinstance(imgs[-1], dict):
            cover = imgs[-1].get("img") or ""
        cover = cover or raw.get("img3") or raw.get("img2") or raw.get("img1") or ""
        duration = raw.get("duration") or raw.get("songDuration") or raw.get("length") or 0
        identifier = raw.get("contentId") or raw.get("id")
    elif source == "QianqianMusicClient":
        title = raw.get("title")
        singers = join_names(raw.get("artist"))
        album = raw.get("albumTitle")
        duration = raw.get("duration") or 0
        identifier = raw.get("TSID") or raw.get("id")
        cover = raw.get("pic")
    elif source == "SodaMusicClient":
        tr = dig_value(raw, ["entity", "track"], {}) or dig_value(raw, ["entity", "track_wrapper", "track"], {}) or raw
        if not isinstance(tr, dict):
            tr = {}
        title = tr.get("name")
        singers = join_names(tr.get("artists"))
        album = dig_value(tr, ["album", "name"])
        duration = float(tr.get("duration") or 0) / 1000.0
        identifier = tr.get("id") or raw.get("id")
        if album:
            cover = (str(dig_value(tr, ["album", "url_cover", "urls", 0], ""))
                     + str(dig_value(tr, ["album", "url_cover", "uri"], "")) + "~c5_500x500.jpg")
    if not title:
        title = raw.get("name") or raw.get("title") or raw.get("songname") or raw.get("SongName")
    title = safe_text(title, "未知歌曲")
    singers = safe_text(singers, "未知艺术家")
    album = safe_text(album, "未知专辑")
    cover = safe_text(cover, "", 500)
    if cover.startswith("//"):
        cover = "https:" + cover
    elif cover and not cover.startswith("http"):
        cover = urljoin("https://d.musicapp.migu.cn", cover)
    if source == "KugouMusicClient" and "{size}" in cover:
        cover = cover.replace("{size}", "300")
    identifier = safe_text(identifier, "", 120)
    if not identifier:
        identifier = "meta_" + hashlib.sha1(
            ("%s|%s|%s|%s" % (source, title, singers, album)).encode("utf-8")
        ).hexdigest()[:16]
    try:
        duration_s = max(0, int(round(float(duration or 0))))
    except Exception:
        duration_s = 0
    return SongInfo(
        raw_data={"search": raw, "download": {}, "lyric": {}, "metadata_only": True},
        source=source,
        song_name=title,
        singers=singers,
        album=album,
        ext="",
        file_size_bytes=0,
        file_size="",
        duration_s=duration_s,
        duration=fmt_duration_text(duration_s),
        cover_url=cover if cover.startswith("http") else "",
        identifier=identifier,
        download_url=PENDING_DOWNLOAD_URL,
        download_url_status={"ok": True, "ext": "", "file_size_bytes": 0, "file_size": ""},
    )


def new_music_client(source, work_dir, limit):
    cfg = {
        source: {
            "disable_print": True,
            "work_dir": work_dir,
            "search_size_per_source": source_limit(source, limit),
            "search_size_per_page": source_limit(source, limit),
            "strict_limit_search_size_per_page": True,
            "max_retries": 1,
        }
    }
    return musicdl.MusicClient(
        music_sources=[source],
        init_music_clients_cfg=cfg,
        clients_threadings={source: 2},
    )


def patch_metadata_search(client, source):
    """Short-circuit musicdl's per-song URL parsers during catalogue search."""
    inner = getattr(client, "music_clients", {}).get(source)
    if inner is None:
        return

    def fake_parse(*args, **kwargs):
        raw = kwargs.get("search_result")
        if raw is None and args:
            raw = args[0]
        return meta_songinfo(source, raw if isinstance(raw, dict) else {})

    for name in ("_parsewiththirdpartapis", "_parsewithofficialapiv1",
                 "_parsewithofficialvipapiv1", "_parsewithofficialnonvipapiv1"):
        if hasattr(inner, name):
            setattr(inner, name, fake_parse)
    orig_get, orig_post = inner.get, inner.post

    def get_with_timeout(url, **kwargs):
        kwargs.setdefault("timeout", SEARCH_HTTP_TIMEOUT)
        return orig_get(url, **kwargs)

    def post_with_timeout(url, **kwargs):
        kwargs.setdefault("timeout", SEARCH_HTTP_TIMEOUT)
        return orig_post(url, **kwargs)

    inner.get, inner.post = get_with_timeout, post_with_timeout


def search_one(request_id, source, keyword, limit, work_dir):
    songs = []
    error = None
    try:
        client = new_music_client(source, work_dir, source_limit(source, limit))
        patch_metadata_search(client, source)
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
            result = client.search(keyword=keyword)
        raw = []
        if isinstance(result, dict):
            raw = result.get(source) or []
        for item in raw[:source_limit(source, limit)]:
            if item is None:
                continue
            try:
                meta = normalize_song(item, source)
                key = next_key()
                meta["key"] = key
                raw_search = ((getattr(item, "raw_data", None) or {}).get("search"))
                with STATE_LOCK:
                    ITEMS[key] = {
                        "client": None,
                        "song": item,
                        "meta": meta,
                        "raw": raw_search,
                        "resolved": False,
                    }
                songs.append(meta)
            except Exception:
                continue
        trim_items()
    except Exception as exc:
        error = "%s：%s" % (source, safe_text(exc, "搜索失败", 220))
    return songs, error


def emit_source_result(request_id, source, songs, error, total_sources):
    try:
        with STATE_LOCK:
            st = SEARCHES.get(request_id)
            if not st:
                return
            done_sources = st.setdefault("sources_done", set())
            if source in done_sources:
                return
            done_sources.add(source)
            st["done"] = len(done_sources)
            done = st["done"]
            finished = done >= total_sources
            timers = list(st.get("timers") or []) if finished else []
            if finished:
                SEARCHES.pop(request_id, None)
        emit({
            "type": "search-source",
            "requestId": request_id,
            "source": source,
            "songs": songs or [],
            "error": error,
        })
        emit({"type": "search-progress", "requestId": request_id, "done": done, "total": total_sources})
        if finished:
            for timer in timers:
                try:
                    timer.cancel()
                except Exception:
                    pass
            emit({"type": "search-done", "requestId": request_id, "total": total_sources})
    except Exception:
        pass


def handle_search(req_id, cmd):
    global MUSICDL_ERROR
    keyword = safe_text(cmd.get("keyword"), "")
    if not keyword:
        respond(req_id, False, error="请输入搜索关键词")
        return
    if MUSICDL_ERROR or musicdl is None:
        respond(req_id, False, error=MUSICDL_ERROR or "musicdl 不可用")
        return
    raw_sources = cmd.get("sources") or []
    sources = []
    for src in raw_sources:
        if src in SOURCES and src not in sources:
            sources.append(src)
    if not sources:
        respond(req_id, False, error="请至少选择一个音乐源")
        return
    try:
        limit = int(cmd.get("limit") or 20)
    except Exception:
        limit = 20
    limit = max(1, min(SEARCH_LIMIT_MAX, limit))
    work_dir = safe_text(cmd.get("workDir"), "") or os.path.join(os.path.expanduser("~"), "musicdl_tmp")
    try:
        os.makedirs(work_dir, exist_ok=True)
    except Exception:
        pass
    request_id = cmd.get("requestId") or int(time.time() * 1000)

    with STATE_LOCK:
        SEARCHES[request_id] = {"done": 0, "total": len(sources), "sources_done": set(), "timers": []}
    respond(req_id, True, data={"requestId": request_id, "sources": sources})
    emit({"type": "search-begin", "requestId": request_id, "sources": sources, "total": len(sources)})

    total_sources = len(sources)

    def worker(src):
        songs, error = search_one(request_id, src, keyword, limit, work_dir)
        emit_source_result(request_id, src, songs, error, total_sources)

    def timeout_worker(src):
        emit_source_result(request_id, src, [], "搜索响应超时，已跳过", total_sources)

    timers = []
    for src in sources:
        timer = threading.Timer(SEARCH_SOURCE_TIMEOUT, timeout_worker, args=(src,))
        timer.daemon = True
        timers.append(timer)
    with STATE_LOCK:
        st = SEARCHES.get(request_id)
        if st:
            st["timers"] = timers
    for src, timer in zip(sources, timers):
        t = threading.Thread(target=worker, args=(src,), daemon=True)
        t.start()
        timer.start()


def list_audio_files(root):
    found = set()
    try:
        for dirpath, _dirs, files in os.walk(root):
            for name in files:
                if os.path.splitext(name)[1].lower() in AUDIO_EXTS:
                    found.add(os.path.join(dirpath, name))
    except Exception:
        pass
    return found


def resolve_song_item(source, raw, work_dir):
    """Resolve a search-catalogue entry into a real downloadable SongInfo."""
    if not isinstance(raw, dict) or not raw:
        raise RuntimeError("搜索结果已失效，请重新搜索")
    client = new_music_client(source, work_dir, 1)
    inner = getattr(client, "music_clients", {}).get(source)
    if inner is None:
        raise RuntimeError("未知音乐源")
    flac = None
    song = None
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
        if hasattr(inner, "_parsewiththirdpartapis"):
            try:
                flac = inner._parsewiththirdpartapis(search_result=raw, request_overrides={})
            except Exception:
                flac = None
        try:
            if source in {"MiguMusicClient", "QianqianMusicClient"}:
                song = inner._parsewithofficialapiv1(
                    search_result=raw, song_info_flac=None,
                    lossless_quality_is_sufficient=False, request_overrides={},
                )
            elif source == "SodaMusicClient":
                if getattr(inner, "soda_auth_info", None):
                    song = inner._parsewithofficialvipapiv1(
                        search_result=raw, song_info_flac=flac,
                        lossless_quality_is_sufficient=True, request_overrides={},
                    )
                else:
                    song = inner._parsewithofficialnonvipapiv1(
                        search_result=raw, song_info_flac=flac,
                        lossless_quality_is_sufficient=True, request_overrides={},
                    )
            else:
                song = inner._parsewithofficialapiv1(
                    search_result=raw, song_info_flac=flac,
                    lossless_quality_is_sufficient=True, request_overrides={},
                )
        except Exception:
            song = None
    best = None
    for cand in (song, flac):
        if cand is not None and getattr(cand, "with_valid_download_url", False) and getattr(cand, "ext", ""):
            best = cand
            break
    if best is None:
        raise RuntimeError("未解析到可用下载地址（可能需要登录、版权限制或链接失效）")
    if not getattr(best, "identifier", None):
        best.identifier = safe_text(
            dig_value(raw, ["contentId"]) or raw.get("id") or raw.get("mid")
            or raw.get("media_mid") or raw.get("FileHash") or raw.get("hash"),
            "track", 80,
        )
    best.work_dir = work_dir
    best._save_path = None
    return client, best


def resolve_song_with_timeout(source, raw, work_dir, timeout=RESOLVE_TIMEOUT):
    box = {}
    done = threading.Event()

    def work():
        try:
            box["value"] = resolve_song_item(source, raw, work_dir)
        except Exception as exc:
            box["error"] = exc
        finally:
            done.set()

    t = threading.Thread(target=work, daemon=True)
    t.start()
    if not done.wait(timeout):
        raise RuntimeError("解析下载地址超时，请换一首或换个音乐源")
    if "error" in box:
        raise box["error"]
    value = box.get("value")
    if not value:
        raise RuntimeError("未解析到可用下载地址")
    return value


def run_download(request_id, keys, work_dir):
    global DOWNLOADING
    total = 0
    downloaded = 0
    failures = 0
    files = []
    cancelled = False
    try:
        os.makedirs(work_dir, exist_ok=True)
        chosen = []
        with STATE_LOCK:
            for k in keys:
                item = ITEMS.get(k)
                if item:
                    chosen.append((k, item))
        total = len(chosen)
        if total == 0:
            emit({"type": "download-done", "requestId": request_id, "total": 0,
                  "downloaded": 0, "failures": len(keys), "files": [], "error": "搜索结果已失效，请重新搜索"})
            return
        for idx, (key, item) in enumerate(chosen, 1):
            if CANCEL_FLAG.is_set():
                cancelled = True
                break
            meta = item.get("meta") or {}
            title = meta.get("title") or "未知歌曲"
            source = meta.get("source") or ""
            emit({
                "type": "track-start", "requestId": request_id, "index": idx, "total": total,
                "key": key, "title": title, "artist": meta.get("artist") or "", "source": source,
            })
            resolve_error = ""
            if not item.get("resolved"):
                try:
                    dl_client, resolved_song = resolve_song_with_timeout(
                        source, item.get("raw"), work_dir,
                    )
                    item["client"] = dl_client
                    item["song"] = resolved_song
                    item["resolved"] = True
                    item["raw"] = None
                except Exception as exc:
                    resolve_error = "解析下载地址失败：" + safe_text(exc, "未知错误", 220)
            before = list_audio_files(work_dir)
            ok = False
            saved_path = ""
            reason = resolve_error or "未获取到下载文件（音源可能需要登录、版权限制或链接失效）"
            if resolve_error:
                pass
            else:
                try:
                    song = item.get("song")
                    client = item.get("client")
                    buf = io.StringIO()
                    with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
                        out = client.download(song_infos=[song])
                    if out:
                        got = out[0]
                        saved_path = safe_text(getattr(got, "save_path", None) or getattr(got, "_save_path", None), "")
                    if not saved_path or not os.path.exists(saved_path):
                        after = list_audio_files(work_dir)
                        fresh = [p for p in (after - before) if os.path.exists(p)]
                        if fresh:
                            fresh.sort(key=lambda p: os.path.getmtime(p), reverse=True)
                            saved_path = fresh[0]
                    if saved_path and os.path.exists(saved_path) and os.path.getsize(saved_path) > 0:
                        ok = True
                    else:
                        tail = safe_text(buf.getvalue(), "", 300)
                        if tail:
                            reason = "下载失败：" + tail.splitlines()[-1][:180]
                except Exception as exc:
                    reason = "下载失败：" + safe_text(exc, "未知错误", 220)
            if CANCELLED_OR_CANCEL():
                cancelled = True
            if ok:
                downloaded += 1
                files.append(saved_path)
                emit({
                    "type": "track-done", "requestId": request_id, "index": idx, "total": total,
                    "key": key, "title": title, "artist": meta.get("artist") or "",
                    "source": source, "file": saved_path,
                })
            else:
                failures += 1
                emit({
                    "type": "track-fail", "requestId": request_id, "index": idx, "total": total,
                    "key": key, "title": title, "source": source, "reason": reason,
                })
            if cancelled:
                break
        emit({
            "type": "download-done", "requestId": request_id, "total": total,
            "downloaded": downloaded, "failures": failures, "files": files,
            "cancelled": cancelled,
        })
    except Exception as exc:
        emit({
            "type": "download-done", "requestId": request_id, "total": total,
            "downloaded": downloaded, "failures": max(failures, 1), "files": files,
            "cancelled": cancelled, "error": safe_text(exc, "下载失败", 300),
        })
    finally:
        with STATE_LOCK:
            DOWNLOADING = False
        CANCEL_FLAG.clear()


def CANCELLED_OR_CANCEL():
    return CANCEL_FLAG.is_set()


def handle_download(req_id, cmd):
    global DOWNLOADING
    if MUSICDL_ERROR or musicdl is None:
        respond(req_id, False, error=MUSICDL_ERROR or "musicdl 不可用")
        return
    keys = cmd.get("keys") or []
    if not isinstance(keys, list) or not keys:
        respond(req_id, False, error="先勾选要下载的歌曲")
        return
    if len(keys) > 60:
        respond(req_id, False, error="一次最多下载 60 首，请分批勾选")
        return
    with STATE_LOCK:
        if DOWNLOADING:
            respond(req_id, False, error="已有下载任务在进行，请稍候或先取消")
            return
        DOWNLOADING = True
    CANCEL_FLAG.clear()
    request_id = cmd.get("requestId") or int(time.time() * 1000)
    work_dir = safe_text(cmd.get("workDir"), "") or os.path.join(os.path.expanduser("~"), "musicdl_tmp")
    respond(req_id, True, data={"requestId": request_id})
    t = threading.Thread(target=run_download, args=(request_id, keys, work_dir), daemon=True)
    t.start()


def main():
    emit({
        "type": "ready",
        "version": VERSION,
        "sources": SOURCES,
        "error": MUSICDL_ERROR,
    })
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            cmd = json.loads(line)
            req_id = cmd.get("id")
            action = cmd.get("action")
            if action == "ping":
                respond(req_id, True, data={"version": VERSION, "sources": SOURCES, "error": MUSICDL_ERROR})
            elif action == "search":
                handle_search(req_id, cmd)
            elif action == "download":
                handle_download(req_id, cmd)
            elif action == "cancel":
                CANCEL_FLAG.set()
                respond(req_id, True, data={"cancelled": True})
            else:
                respond(req_id, False, error="未知命令：%s" % action)
        except Exception as exc:
            try:
                respond(req_id, False, error="%s\n%s" % (exc, traceback.format_exc(limit=2)))
            except Exception:
                pass


if __name__ == "__main__":
    main()