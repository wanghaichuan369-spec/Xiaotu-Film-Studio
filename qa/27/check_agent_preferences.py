"""Offline regression check for home preferences and both canvas Agent bridges.

Run with Python 3.9+ from the source root, e.g.
    python3 -I -B qa/27/check_agent_preferences.py
An optional --root points to another copy of the source tree. No browser, port,
account, existing profile or model is used. All writes go into a temporary root.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from http.client import HTTPMessage
from importlib.util import spec_from_file_location, module_from_spec
from io import BytesIO
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
from types import SimpleNamespace
from unittest.mock import patch

sys.dont_write_bytecode = True
CLIENTS = ('codex', 'antigravity', 'claude', 'workbuddy', 'deepseek', 'custom')


def expect(condition, message):
    if not condition:
        raise AssertionError(message)


def reject(call, value, exc=ValueError):
    try:
        call(value)
    except exc:
        return
    raise AssertionError('Invalid request was accepted')


def load_module(folder, filename, name):
    path = folder / filename
    if not path.is_file():
        raise FileNotFoundError('Missing {}. Run from the source root or pass --root.'.format(path.name))
    with patch.object(sys, 'path', [str(folder), *sys.path]):
        spec = spec_from_file_location(name, path)
        module = module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
        return module


class Page:
    """Use real HTTP routing with in-memory request bodies and fake local sessions."""
    def __init__(self, folder, data):
        self.name = folder.name
        service = load_module(folder, 'server.py', 'check_' + self.name)
        self.handler = service.Request if self.name == 'Canvas' else service.Handler
        host = '127.0.0.1:45873'
        self.host = SimpleNamespace(server_port=45873, host=host, origin='http://' + host,
                                    session='fixture', cookie='local', cookie_key='local',
                                    name='local', check_lock=threading.Lock())
        if self.name != 'Library':
            self.bridge = self.host.canvasBridge = service.CanvasBridge(self.host, data)

    def request(self, action, payload=None, expected=200, origin=True, cookie=True, method='POST'):
        req = object.__new__(self.handler)
        req.server, req.command = self.host, method
        req.path = ('/api/preferences' + ('/' + action if action else '') if self.name == 'Library'
                    else '/api/canvas-agent/' + action)
        raw = json.dumps(payload if payload is not None else {}).encode('utf-8')
        req.headers = HTTPMessage()
        req.headers['Host'] = self.host.host
        req.headers['Origin'] = self.host.origin if origin else 'null'
        req.headers['Cookie'] = 'local=fixture' if cookie else 'local=invalid'
        req.headers['Content-Type'] = 'application/json'
        req.headers['Content-Length'] = str(len(raw))
        req.rfile = BytesIO(raw)
        replies = []
        req.json = lambda obj, status=200: replies.append((status, obj))
        getattr(req, 'do_' + method)()
        expect(len(replies) == 1 and replies[0][0] == expected,
               '{} {} expected HTTP {}'.format(self.name, action, expected))
        return replies[0][1]


def test_preferences(prefs, data):
    path = data / 'Library/preferences.json'
    expect(prefs.FILE == path, 'Preference store escaped temporary profile')
    expect(prefs.load() == prefs.DEFAULTS and not path.exists(), 'Initial read should use defaults only')
    expect(prefs.DEFAULTS['agentMode'] == 'review', 'Unexpected permission default')
    prefs.save({'agentClient':'custom', 'agentName':'  离线测试 & <b>示例</b>  ', 'agentMode':'read',
                'intensity':0, 'accent':'#ABcDef', 'hoverVideo':False})
    original = path.read_bytes()
    before = prefs.load()
    expect(before['agentName'] == '离线测试 & <b>示例</b>' and before['accent'] == '#abcdef',
           'Expected a trimmed display name and normalized color')
    expect(json.loads(original) == before, 'Stored UTF-8 settings differ from loaded settings')
    if os.name != 'nt':
        expect(path.stat().st_mode & 0o077 == 0, 'Temporary preference file should be private')
    invalid = [
        None, [], {'agentName':7}, {'agentName':'名'*41}, {'agentName':'bad\nname'},
        {'agentName':'bad\x00name'}, {'agentName':'bad\u202ename'}, {'agentName':'bad\u2066name'},
        {'agentClient':[]}, {'agentClient':'not-a-client'}, {'agentClient':'../invalid'},
        {'agentMode':'edit'}, {'agentMode':True}, {'agentMode':'admin'},
        {'command':'not-an-option'}, {'args':[]}, {'env':{}}, {'agentPath':'not-an-option'},
        {'hoverAudio':1}, {'hoverVideo':'true'}, {'intensity':True}, {'intensity':-1},
        {'intensity':101}, {'intensity':40.5}, {'accent':'red'}, {'background':'#abc'},
        {'motion':'always'}, {'start':'unknown'},
    ]
    for value in invalid:
        reject(prefs.save, value)
        expect(path.read_bytes() == original, 'Rejected input changed the saved settings')

    def interrupted(src, dst):
        staging = Path(src)
        expect(staging.parent == path.parent and Path(dst) == path, 'Atomic swap must stay on the same volume')
        expect(json.loads(staging.read_bytes())['agentMode'] == 'review', 'Partial settings in staging file')
        expect(path.read_bytes() == original, 'Original was changed before the atomic replacement')
        raise OSError('synthetic write failure')

    with patch.object(prefs.os, 'replace', side_effect=interrupted):
        reject(prefs.save, {'agentMode':'review'}, OSError)
    expect(path.read_bytes() == original and prefs.load() == before, 'Atomic rollback failed')
    expect(list(path.parent.iterdir()) == [path], 'Leftover temporary preferences after a failed save')

    edits = [{'agentName':'测'*40}, {'intensity':100}, {'motion':'off'}, {'hoverAudio':False},
             {'start':'favorites'}, {'background':'#012345'}, {'agentMode':'review'}]
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(prefs.save, edits))
    merged = before.copy()
    for item in edits:
        merged.update(item)
    expect(prefs.load() == merged and json.loads(path.read_bytes()) == merged, 'Concurrent update lost data')
    expect(list(path.parent.iterdir()) == [path], 'Successful save left temporary files')
    print('PASS preference validation, atomic replacement failure, cleanup and concurrent updates')


def test_bridges(root, data):
    common, modules = root / 'common', root / 'modules'
    with patch.object(sys, 'path', [str(common), *sys.path]):
        prefs = load_module(modules / 'Library', 'preferences.py', 'preferences')
        import canvas_agent as agents
        import studio_index
        expect(Path(agents.__file__).resolve() == common / 'canvas_agent.py', 'Wrong adapter module')
        expect(studio_index.DATA == data and prefs.FILE == data / 'Library/preferences.json',
               'Refusing to use a real data directory')
        pages = [Page(modules / name, data) for name in ('Canvas','Atelier')]
        home = Page(modules / 'Library', data)
        initial = home.request('', method='GET')
        expect(initial == {'values':prefs.DEFAULTS, 'defaults':prefs.DEFAULTS}, 'Unexpected home defaults')
        home.request('', {'agentClient':'custom'}, origin=False, expected=403)
        home.request('', {'agentClient':'custom'}, cookie=False, expected=403)
        home.request('', {'agentMode':'edit'}, expected=400)
        home.request('', {'agentName':'X'*41}, expected=400)
        home.request('config', {'client':'invalid'}, expected=400)
        home.request('check', {'client':'invalid'}, expected=400)
        expect(not prefs.FILE.exists(), 'An invalid home request wrote preferences')
        for page in pages:
            expect(page.request('defaults') == {}, 'Missing preferences should preserve the existing choices')
            page.request('defaults', expected=403, origin=False)
            page.request('defaults', expected=403, cookie=False)
            page.request('defaults', {'path':'invalid'}, expected=400)
            page.request('check', {'client':'custom', 'command':'invalid'}, expected=400)
            page.request('check', {'client':'not-a-client'}, expected=400)
        test_preferences(prefs, data)

        for raw in [b'{', b'null', b'[]', b'\xff', b' '*8193]:
            prefs.FILE.write_bytes(raw)
            expect(prefs.load() == prefs.DEFAULTS, 'Invalid preferences should fall back to defaults')
            for page in pages:
                expect(page.request('defaults') == {}, 'Malformed preferences propagated to canvas')
        prefs.FILE.write_text('{"agentClient":"bad","agentMode":"edit","agentName":42}', encoding='utf-8')
        for page in pages:
            expect(page.request('defaults') == {}, 'A tampered file elevated Agent privileges')
        for field in (None, 'Custom', '../../bad', [], False):
            reject(agents.home_agent_config, field)
            reject(agents.home_agent_check, field)

        for i, client in enumerate(CLIENTS):
            settings = {'agentClient':client, 'agentName':'<b>离线测试</b>', 'agentMode':'review' if i%2==0 else 'read'}
            response = home.request('', settings)
            expect(all(response.get(k) == v for k,v in settings.items()), 'Settings were not saved')
            expect(home.request('', method='GET')['values'] == response, 'Saved settings did not reload')
            config = agents.home_agent_config(client)
            args = config['args']
            expect(set(config) == {'command','args'} and Path(config['command']).is_file(), 'Invalid stdio command')
            expect(args == ['-I','-B','-u','-X','utf8',str(common/'canvas_mcp.py'),'--client',client,
                            '--state',str(data/'CanvasAgents')], 'Adapter arguments are not fixed or target the wrong client')
            expect(home.request('config', {'client':client}) == {'mcpServers':{'workbench_canvas':config}},
                   'Home MCP config is not ready to copy')
            expect(home.request('check', {'client':client}) == {'tools':9}, 'Home MCP handshake failed')
            for page in pages:
                expect(page.request('defaults') == settings, 'Canvas preferences differ from home')
                expect(page.request('config', {'client':client}) == config, 'Canvas configuration differs from home')
                check = page.request('check', {'client':client})
                expect(check['client'] == client and check['tools'] == 9 and not check['authorized'] and
                       not check['received'] and page.bridge.live is None, 'Check must not create a session')
            expect(not (data/'CanvasAgents').exists(), 'Configuration or handshake created a grant')
        print('PASS home and both canvas routes, six client types, 18 isolated tools/list checks, no implicit access')

        # A fresh, fake grant exercises the actual authorization boundary with no external caller.
        for page in pages:
            page.request('enable', {'client':'custom', 'mode':'read', 'projectId':'isolated-test'})
            expect(page.request('check', {'client':'custom'})['authorized'], 'Explicit read-only grant missing')
            expect(not page.request('check', {'client':'claude'})['authorized'], 'Access leaked to a different client')
            prefs.save({'agentMode':'review', 'agentClient':'codex'})
            expect(page.request('defaults')['agentMode'] == 'review', 'New defaults did not take effect')
            expect(page.bridge.live['mode']=='read' and page.bridge.live['client']=='custom',
                   'A saved preference must never alter an active grant')
            refused=page.bridge.call(page.bridge.live['token'], {'client':'custom','op':'delete','args':{'id':'fake'}})
            expect('error' in refused and page.bridge.task is None, 'Read-only operation was not blocked')
            page.request('disable')
            expect(page.bridge.live is None and not list((data/'CanvasAgents').iterdir()), 'Revocation left a session')
        print('PASS explicit grant scope, read-only refusal and revocation on both canvases')

    panel=(modules/'Canvas/ui/studio-agent.js').read_text(encoding='utf-8')
    expect("post('defaults')" in panel and 'custom.textContent=' in panel, 'Missing plain-text client defaults')
    loader=panel[panel.index('function loadDefaults'):panel.index('function openPanel')]
    expect("post('enable'" not in loader and 'innerHTML' not in loader, 'Default setup must not grant access or inject HTML')
    built=modules/'Atelier/ui/studio-agent.js'
    if built.is_file():
        expect(built.read_text(encoding='utf-8')==panel, 'Atelier panel differs from local canvas')
    else:
        prepare=(root/'tools/prepare.py').read_text(encoding='utf-8')
        expect('studio-agent' in prepare and 'modules/Canvas/ui' in prepare, 'Atelier build must reuse the same panel')
    print('PASS shared Agent panel wiring')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root',type=Path,default=Path.cwd(),help='source tree containing common/ and modules/')
    root=parser.parse_args().root.resolve()
    with tempfile.TemporaryDirectory(prefix='canvas-agent-regression-') as tmp, ExitStack() as scope:
        base=Path(tmp).resolve()
        profile=base/'empty-home'
        profile.mkdir()
        data=base/'data'
        env={k:v for k,v in os.environ.items() if k.upper() in ('SYSTEMROOT','WINDIR','PATH','TEMP','TMP','TMPDIR','LANG')}
        env.update(HOME=str(profile), USERPROFILE=str(profile),APPDATA=str(profile/'Roaming'),
                   LOCALAPPDATA=str(profile/'Local'),STUDIO_DATA_ROOT=str(data))
        scope.enter_context(patch.dict(os.environ,env,clear=True))
        expect(Path.home().resolve()==profile, 'Refusing to use a real home directory')
        for target in ('socket.create_connection','socket.socket.connect','socket.socket.bind','socket.getaddrinfo'):
            scope.enter_context(patch(target,side_effect=AssertionError('No network allowed in this test')))
        test_bridges(root,data)
        expect(not list(profile.iterdir()), 'Unexpected profile write')
    print('PASS offline checks complete')


if __name__=='__main__':
    main()
