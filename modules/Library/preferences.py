"""Per-installation preferences. The host language stays in its native settings store."""
import json
import os
import re
import tempfile
import threading

from studio_index import DATA

FILE = DATA / 'Library' / 'preferences.json'
LOCK = threading.RLock()
DEFAULTS = dict(accent='#a5cbff', background='#060910', intensity=100,
                start='stage', motion='system', hoverVideo=True, hoverAudio=True,
                agentName='', agentClient='codex', agentMode='review')
OPTIONS = dict(start=('stage','list','home','favorites','tags'),
               motion=('system','on','off'),
               agentClient=('codex','claude','antigravity','workbuddy','deepseek','custom'),
               agentMode=('read','review'))


def normalize(values):
    if not isinstance(values, dict) or set(values) - set(DEFAULTS):
        raise ValueError('无效的设置项。')
    merged = {**DEFAULTS, **values}
    for key, default in DEFAULTS.items():
        value = merged[key]
        if type(value) is not type(default) or key in OPTIONS and value not in OPTIONS[key]:
            raise ValueError('设置值无效。')
    for key in ('accent', 'background'):
        if not re.fullmatch('#[a-fA-F0-9]{6}', merged[key]):
            raise ValueError('请选择有效的颜色。')
        merged[key] = merged[key].lower()
    if not 0 <= merged['intensity'] <= 100:
        raise ValueError('动效亮度无效。')
    name = merged['agentName'].strip()
    if len(name) > 40 or not name.isprintable() or re.search(r'[\u202a-\u202e\u2066-\u2069]', name):
        raise ValueError('请输入不超过 40 个字符的名称。')
    merged['agentName'] = name
    return merged


def load():
    with LOCK:
        try:
            if FILE.stat().st_size <= 8192:
                return normalize(json.loads(FILE.read_text(encoding='utf-8')))
        except (OSError, ValueError, TypeError, RecursionError):
            pass
        return DEFAULTS.copy()


def save(update):
    with LOCK:
        if not isinstance(update, dict):
            raise ValueError('无效的设置项。')
        settings = normalize({**load(), **update})
        FILE.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix='.prefs-', dir=FILE.parent)
        try:
            with os.fdopen(fd, 'w', encoding='utf-8') as stream:
                json.dump(settings, stream, ensure_ascii=False, indent=2)
            os.replace(tmp, FILE)
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)
        return settings
