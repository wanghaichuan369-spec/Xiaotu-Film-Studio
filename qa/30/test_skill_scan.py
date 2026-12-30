"""Run from the source root with python3 -I -B qa/30/test_skill_scan.py.

Uses the real scanners and HTTP handlers with temporary grants, in-memory requests,
a generated guide, and synthetic documents. No sockets, model or desktop UI.
"""
from contextlib import ExitStack
from http.client import HTTPMessage
from importlib.util import module_from_spec, spec_from_file_location
from io import BytesIO
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import zipfile

sys.dont_write_bytecode = True
ROOT = Path.cwd()
if not (ROOT / 'common/skill_scan.py').is_file():
    ROOT = Path(__file__).resolve().parents[2]


def server(name):
    folder = ROOT / 'modules' / name
    spec = spec_from_file_location('fixture_' + name, folder / 'server.py')
    module = module_from_spec(spec)
    with patch.object(sys, 'path', [str(folder), *sys.path]):
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
    return module


def setUpModule():
    global resources, idx, scan, library, board
    resources = ExitStack()
    unittest.addModuleCleanup(resources.close)
    home = Path(resources.enter_context(tempfile.TemporaryDirectory())).resolve()
    env = {'HOME':str(home), 'USERPROFILE':str(home), 'APPDATA':str(home/'Roaming'),
           'LOCALAPPDATA':str(home/'Local'), 'STUDIO_DATA_ROOT':str(home/'empty')}
    resources.enter_context(patch.dict(os.environ,env))
    resources.enter_context(patch.object(sys,'path',[str(ROOT/'common'),*sys.path]))
    for method in ('socket.socket.connect','socket.socket.bind','socket.create_connection',
                   'socket.getaddrinfo','subprocess.Popen','webbrowser.open'):
        resources.enter_context(patch(method,side_effect=AssertionError('Unexpected network, process or browser')))
    import studio_index as idx
    import skill_scan as scan
    if idx.DATA != home/'empty' or idx.DB.exists():
        raise RuntimeError('Refusing to access a non-test index')
    library, board = server('Library'), server('Board')


def tearDownModule():
    # Python 3.9 may skip module cleanup callbacks without an explicit teardown.
    resources.close()


def wait(read, ready, timeout=8):
    limit = time.monotonic() + timeout
    while True:
        current = read()
        if ready(current):return current
        if time.monotonic() >= limit:
            raise AssertionError('Timed out waiting for local worker')
        time.sleep(.01)


def document(name, desc='Summarize a synthetic shot.'):
    return '---\nname: '+name+'\ndescription: '+desc+'\n---\n# '+name+'\nUse the supplied notes.\n'


def archive(path, entries):
    with zipfile.ZipFile(path,'w',compression=zipfile.ZIP_DEFLATED) as bundle:
        for name,text in entries:
            bundle.writestr(name,text)
    return path


class SkillScanTests(unittest.TestCase):
    def setUp(self):
        stack=ExitStack()
        self.addCleanup(stack.close)
        self.base=Path(stack.enter_context(tempfile.TemporaryDirectory())).resolve()
        self.data=self.base/'profile'
        self.folder=self.base/'allowed'
        self.outside=self.base/'not-granted'
        self.folder.mkdir()
        self.outside.mkdir()
        stack.enter_context(patch.dict(os.environ,{'STUDIO_DATA_ROOT':str(self.data)}))
        stack.enter_context(patch.object(idx,'DATA',self.data))
        stack.enter_context(patch.object(idx,'DB',self.data/'Library'/'material-index.sqlite3'))
        self.reveal=stack.enter_context(patch.object(idx,'reveal'))
        self.index=idx.Scanner()
        stack.callback(self.index.close)
        self.guide=self.base/'guide.json'
        self.set_guide([])
        self.media=scan.SkillScan()
        self.story=scan.SkillScan(self.guide)
        self.controllers=[self.media,self.story]
        stack.callback(self.wait_for_scans)

    def set_guide(self,items):
        self.guide.write_text(json.dumps(dict(categories=['Preset'],items=items,newIds=[],
            stats=dict(total=len(items),single=len(items),combo=0,sources=0))),encoding='utf-8')

    def wait_for_scans(self):
        for job in self.controllers:
            wait(job.status,lambda x:x['state']!='running')

    def write(self,name,content,folder=None):
        path=(folder or self.folder)/name
        path.parent.mkdir(exist_ok=True,parents=True)
        path.write_text(content,encoding='utf8')
        return path

    def refresh(self):
        self.index.refresh()
        wait(self.index.state,lambda rows:all(not r['working'] for r in rows))

    def run_job(self,job=None,expected='done'):
        job=job or self.story
        self.assertEqual(job.start({})['state'],'running')
        result=wait(job.status,lambda x:x['state']!='running')
        self.assertEqual(result['state'],expected,result)
        return result

    def test_empty_grants_and_single_file_boundary(self):
        single=self.write('single.skill','A standalone entry.')
        sibling=self.write('sibling.md',document('not-selected'))
        self.assertEqual(self.run_job(expected='empty')['found'],0)
        self.assertEqual(self.run_job(self.media,'empty')['folders'],0)
        for body in ({'path':str(self.folder)}, {'files':[]}, [], None):
            with self.assertRaises(ValueError):self.story.start(body)
        idx.register_files([str(single)])
        with patch.object(scan,'discover',side_effect=AssertionError('Single grant cannot scan siblings')):
            self.run_job(expected='empty')
        self.assertTrue(idx.permitted(single))
        self.assertFalse(idx.permitted(sibling))
        self.assertEqual(len(idx.records()),1)

    def test_archive_dedup_repeat_new_and_media_refresh(self):
        first=self.write('note.md',document('clip-alpha'))
        pack=archive(self.folder/'collection.zip',[
            ('one/SKILL.md',document('clip-alpha').replace('\n','\r\n')),
            ('two/SKILL.md',document('clip-beta')),('docs/README.md',document('ignore'))])
        idx.register(self.folder)
        state=self.run_job()
        self.assertEqual((state['found'],state['added']),(3,2))
        doc=self.story.catalog()
        items={item['title']:item for item in doc['items']}
        self.assertEqual((doc['localCount'],len(doc['newIds'])),(2,2))
        self.assertEqual(set(items),{'clip-alpha','clip-beta'})
        self.assertEqual({(s['path'],s['member']) for s in items['clip-alpha']['sources']},
                         {(str(first),''),(str(pack),'one/SKILL.md')})
        self.assertEqual(idx.search('clip-beta',kind='skill')['total'],1)
        self.assertEqual(idx.search('clip-alpha',kind='skill')['total'],2)
        self.assertEqual(self.run_job()['added'],0)
        self.assertEqual(self.story.catalog()['newIds'],[])
        self.refresh()
        self.assertEqual(idx.search('clip-beta',kind='skill')['total'],1)
        self.assertEqual(self.story.catalog()['localCount'],2)
        self.write('draft.markdown',document('clip-gamma'))
        self.assertEqual(self.run_job()['added'],1)
        updated=self.story.catalog()
        self.assertEqual(len(updated['newIds']),1)
        self.assertEqual([x['title'] for x in updated['items'] if x['id'] in updated['newIds']],['clip-gamma'])
        self.assertEqual(self.run_job(self.media)['found'],3)
        self.assertEqual(self.run_job(self.media)['added'],0)

    def test_refresh_retains_noncanonical_zip_entry(self):
        pack=archive(self.folder/'bundle.zip',[('pkg/action-skill.txt','# Cut marker\nInspect a cut.')])
        idx.register(self.folder)
        self.assertEqual(self.run_job(self.media)['added'],1)
        self.assertTrue(idx.permitted(pack))
        self.refresh()
        self.assertEqual(idx.search('Cut marker',kind='skill')['total'],1)
        self.assertEqual(self.run_job(self.media)['added'],0)

    def test_regular_refresh_cannot_resurrect_templates_or_readme(self):
        self.write('templates/SKILL.md',document('template-only'))
        self.write('README-skill.md',document('readme-only'))
        archive(self.folder/'skills_bundle.zip',[('README.md',document('readme-only'))])
        archive(self.folder/'examples.zip',[('templates/SKILL.md',document('template-only'))])
        hidden=self.write('notes.md',document('manual-search-only'))
        idx.register(self.folder)
        self.refresh()
        self.assertEqual(idx.records('skill'),[])
        self.assertEqual(idx.lookup(idx.key_for(hidden))['kind'],'document')
        self.assertEqual(self.run_job()['found'],1)
        self.refresh()
        self.assertEqual([row['path'] for row in idx.records('skill')],[str(hidden)])
        self.assertEqual(idx.search('manual-search-only',kind='skill')['total'],1)
        self.assertEqual(self.story.catalog()['localCount'],1)
        self.assertEqual(self.run_job()['added'],0)

    def test_known_guide_and_fixed_source_never_grant_media_access(self):
        extra=self.base/'fixed'
        path=self.write('original/SKILL.md',document('shared-example'),extra)
        self.write('copy.md',document('shared-example'))
        self.set_guide([dict(id='authored',title='Curated title',kind='single',usage=['Keep this'],
                             sources=[dict(path=str(path),member='')])])
        fixed=scan.SkillScan(self.guide,extra)
        self.controllers.append(fixed)
        idx.register(self.folder)
        summary=self.run_job(fixed)
        self.assertEqual(summary['added'],0)
        original=fixed.catalog()['items'][0]
        self.assertEqual((original['id'],original['title'],original['usage']),('authored','Curated title',['Keep this']))
        self.assertEqual(len(original['sources']),2)
        self.assertFalse(idx.permitted(path))
        self.assertEqual(fixed.locate({'id':'authored','sourceIndex':1}),{'ok':True})
        self.reveal.assert_called_once_with(str(self.folder/'copy.md'))
        self.index.clear_all()
        with idx.connect() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM skill_extra').fetchone()[0],0)
        self.assertEqual(len(fixed.catalog()['items'][0]['sources']),1)
        self.assertTrue(path.is_file())

    def test_preserve_media_labels_and_skip_unapproved_sources(self):
        image=self.write('still.png','synthetic file for index testing')
        note=self.write('notes.md','# Notes only')
        entry=self.write('cue.md',document('approved'))
        self.write('other.md',document('not-authorized'),self.outside)
        self.write('不要动/secret.md',document('protected'))
        self.write('node_modules/plugin/SKILL.md',document('vendor'))
        self.write('.cache/hidden.md',document('hidden'))
        if os.name!='nt':(self.folder/'external').symlink_to(self.outside,target_is_directory=True)
        idx.register(self.folder)
        self.refresh()
        idx.annotate(dict(ids=[idx.key_for(image),idx.key_for(note),idx.key_for(entry)],star=True,tags=['keep']))
        self.assertEqual(self.run_job(self.media)['found'],1)
        self.assertEqual(idx.search(kind='document',tag='keep')['total'],1)
        self.assertEqual(idx.search(kind='image',star=True)['total'],1)
        self.assertEqual(idx.search(kind='skill',tag='keep')['total'],1)
        self.assertEqual({r['path'] for r in idx.records()},{str(p) for p in (image,entry,note)})
        self.write('cue.md','# Ordinary notes again, no front matter.')
        self.assertEqual(self.run_job(self.media)['found'],0)
        self.assertEqual(idx.search(kind='document',star=True,tag='keep')['total'],2)
        self.assertEqual(idx.search(kind='skill')['total'],0)

    def test_pause_resume_revoke_and_locate(self):
        one=self.write('one.md',document('first'))
        grant=idx.register(self.folder)
        self.run_job()
        item=self.story.catalog()['items'][0]
        self.story.locate({'id':item['id']})
        self.reveal.assert_called_once_with(str(one))
        self.index.change(grant,'pause')
        two=self.write('two.md',document('second'))
        self.run_job(expected='empty')
        self.assertTrue(idx.permitted(one))
        self.assertFalse(idx.permitted(two))
        self.index.change(grant,'resume')
        wait(self.index.state,lambda rows:all(not r['working'] for r in rows))
        self.assertEqual(self.run_job()['added'],1)
        self.index.change(grant,'remove')
        self.assertEqual(idx.records(),[])
        self.assertEqual(self.story.catalog()['localCount'],0)
        self.assertEqual(idx.search(kind='skill')['total'],0)
        with self.assertRaises(ValueError):self.story.locate({'id':item['id']})
        self.assertEqual(self.reveal.call_count,1)
        self.assertTrue(one.exists() and two.exists())

    def test_offline_corruption_and_atomic_failure(self):
        entry=self.write('one.md',document('before'))
        idx.register(self.folder)
        self.run_job()
        entry.unlink()
        broken=self.write('bundle.zip','malformed fixture')
        state=self.run_job()
        self.assertGreaterEqual(state['skipped'],1)
        self.assertEqual(idx.search(kind='skill')['total'],1,'A partial scan must not prune existing rows')
        broken.unlink()
        self.write('other.md',document('after'))
        save=scan.SkillScan._save_grant
        def abort(*args):
            save(*args)
            raise RuntimeError('never-expose-test-details')
        with patch.object(scan.SkillScan,'_save_grant',staticmethod(abort)):
            failed=self.run_job(expected='error')
        self.assertNotIn('never-expose',str(failed))
        self.assertNotIn(str(self.base),str(failed))
        self.assertEqual(idx.search('before',kind='skill')['total'],1)
        self.assertEqual(idx.search('after',kind='skill')['total'],0)
        self.assertEqual(self.run_job()['added'],1)
        self.assertEqual(idx.search('before',kind='skill')['total'],0)
        self.folder.rename(self.base/'detached')
        state=self.run_job(expected='empty')
        self.assertEqual(state['offline'],1)
        self.assertEqual(self.story.catalog()['localCount'],0)

    def test_clear_during_scan_and_reopen(self):
        original=self.write('prior.md',document('original'))
        idx.register(self.folder)
        self.run_job()
        self.write('next.md',document('never-committed'))
        stop=threading.Event()
        release=threading.Event()
        real=scan.discover
        def hold(*args):
            stop.set()
            if not release.wait(4):raise RuntimeError('synchronization timed out')
            return real(*args)
        with patch.object(scan,'discover',side_effect=hold):
            self.story.start({})
            try:
                self.assertTrue(stop.wait(3))
                self.assertEqual(self.story.start({})['state'],'running')
                self.index.clear_all()
            finally:release.set()
            state=wait(self.story.status,lambda s:s['state']!='running')
            self.assertIn(state['state'],('error','empty'))
        self.assertEqual(idx.records(),[])
        self.assertFalse(idx.permitted(original))
        self.assertTrue(original.is_file())
        self.refresh()
        reopened=scan.SkillScan(self.guide)
        self.controllers.append(reopened)
        self.assertEqual(reopened.catalog()['localCount'],0)
        self.run_job(reopened,'empty')
        with idx.connect() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM skill_details').fetchone()[0],0)
            self.assertIsNone(db.execute("SELECT 1 FROM skill_state WHERE key='latest'").fetchone())
            self.assertFalse(list(db.execute('PRAGMA foreign_key_check')))

    def test_pause_or_remove_while_discovering(self):
        path=self.write('pending.md',document('not-published'))
        key=idx.register(self.folder)
        real=scan.discover
        for action in ('pause','remove'):
            with self.subTest(action=action):
                if action=='remove':
                    self.index.change(key,'resume')
                    wait(self.index.state,lambda rows:all(not r['working'] for r in rows))
                entered=threading.Event()
                resume=threading.Event()
                def slow(*args):
                    entered.set()
                    if not resume.wait(4):raise RuntimeError('pause test timed out')
                    return real(*args)
                with patch.object(scan,'discover',side_effect=slow):
                    self.story.start({})
                    try:
                        self.assertTrue(entered.wait(3))
                        self.index.change(key,action)
                    finally:resume.set()
                    result=wait(self.story.status,lambda s:s['state']!='running')
                self.assertIn(result['state'],('error','empty'))
                self.assertEqual(idx.records('skill'),[])
                self.assertEqual(self.story.catalog()['localCount'],0)
                self.assertTrue(path.is_file())

    def test_distinct_content_same_name_and_renamed_folder(self):
        a=self.write('a/SKILL.md',document('matching-name','First fixture.'))
        b=self.write('b/SKILL.md',document('matching-name','Second fixture.'))
        idx.register(self.folder)
        self.assertEqual(self.run_job()['added'],2)
        self.assertEqual(len({x['id'] for x in self.story.catalog()['items']}),2)
        moved=self.base/'moved'
        self.folder.rename(moved)
        self.folder.mkdir()
        replacement=self.write('new.md',document('replacement'))
        self.assertEqual(self.run_job(expected='empty')['offline'],1)
        self.assertFalse(idx.permitted(replacement))
        self.assertFalse(idx.permitted(a))
        self.assertFalse(idx.permitted(b))
        self.assertEqual(self.story.catalog()['localCount'],0)
        idx.register(self.folder)
        self.assertEqual(self.run_job()['added'],1)
        self.assertTrue(idx.permitted(replacement))

    def request(self, module, method='GET', path='/api/skills/scan', payload=None, status=200,
                grant=True, same_origin=True, native=False):
        host='127.0.0.1:43379'
        app=SimpleNamespace(server_port=43379,origin='http://'+host,name='fixture',session='test',
                            token='test',studio=SimpleNamespace(),scanner=self.index,skills=self.media,
                            grant='fixture-native')
        req=object.__new__(module.Handler)
        req.server,req.command,req.path=app,method,path
        req.headers=HTTPMessage()
        req.headers['Host']=host
        req.headers['Origin']=app.origin if same_origin else 'null'
        if native:req.headers['X-Studio-Grant']=app.grant
        if grant:req.headers['Cookie']='jx=test' if module is board else 'fixture=test'
        raw=json.dumps(payload or {}).encode()
        req.headers['Content-Type']='application/json'
        req.headers['Content-Length']=str(len(raw))
        req.rfile=BytesIO(raw)
        replies=[]
        if module is board:req.body=lambda code,*args:replies.append((code,{}))
        req.json=lambda data,status=200:replies.append((status,data))
        getattr(req,'do_'+method)()
        self.assertEqual(len(replies),1)
        self.assertEqual(replies[0][0],status)
        return replies[0][1]

    def test_real_handler_routes(self):
        path=self.write('first.md',document('local-finder'))
        body={'path':str(self.folder)}
        self.request(library,'POST','/native/grant',body,status=403)
        self.assertEqual(self.index.state(),[])
        key=self.request(library,'POST','/native/grant',body,native=True)['id']
        wait(self.index.state,lambda rows:all(not r['working'] for r in rows))
        board_port=SimpleNamespace(scanner=self.story,catalog=self.story.catalog,locate=self.story.locate)
        with patch.object(board,'studio_skills',board_port):
            for module in (library,board):
                self.request(module,'POST',grant=False,status=403)
                self.request(module,'POST',same_origin=False,status=403)
                self.request(module,'POST',payload={'path':str(self.outside)},status=400)
                self.assertEqual(self.request(module)['state'],'idle')
                self.assertEqual(self.request(module,'POST')['state'],'running')
                state=wait(lambda:self.request(module),lambda row:row['state']!='running')
                self.assertEqual((state['state'],state['found']),('done',1))
            self.assertEqual(self.request(board,path='/api/skills')['localCount'],1)
            self.assertEqual(self.request(library,path='/api/search?kind=skill&q=local-finder')['total'],1)
            self.request(library,'POST','/api/clear',{'confirm':False,'ids':[key]},status=400)
            self.assertTrue(idx.permitted(path))
            self.request(library,'POST','/api/clear',{'confirm':True,'ids':[key]})
            self.assertFalse(idx.permitted(path))
            self.assertEqual(self.request(board,path='/api/skills')['localCount'],0)
            self.assertTrue(path.is_file())


if __name__=='__main__':
    unittest.main(verbosity=2)
