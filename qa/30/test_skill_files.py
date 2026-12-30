"""Offline fixtures only. Run from the source root: python3 -I -B qa/30/test_skill_files.py."""
import io
import os
from pathlib import Path
import stat
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import zipfile

sys.dont_write_bytecode = True
root = Path.cwd() if (Path.cwd()/'common/skill_files.py').is_file() else Path(__file__).resolve().parents[2]
sys.path.insert(0,str(root/'common'))
import skill_files as skills


def bundle(parts):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        for name, data in parts:
            archive.writestr(name,data)
    return buf.getvalue()


BODY = """---
name: demo-notes
description: >
  Check shot continuity
  across a cut.
aliases: [continuity, notes]
---
# Shot notes
Use a short checklist.
"""
DOC = """<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="urn:office"><w:body>
<w:p><w:r><w:t>检查</w:t></w:r><w:r><w:t>方向</w:t></w:r></w:p>
<w:p><w:r><w:t>记录起点和终点。</w:t></w:r></w:p></w:body></w:document>"""


class DiscoveryTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()

    def fixture(self, name, data):
        p = self.base/name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data if isinstance(data,bytes) else data.encode('utf-8'))
        return p

    def discover(self,name,data):
        p = self.fixture(name,data)
        before = p.stat()
        with patch.object(os,'scandir',side_effect=AssertionError('directory traversal')), \
             patch.object(zipfile.ZipFile,'extract',side_effect=AssertionError('disk extraction')), \
             patch.object(zipfile.ZipFile,'extractall',side_effect=AssertionError('disk extraction')):
            results = skills.discover(p,before)
        self.assertEqual(p.stat().st_mtime_ns,before.st_mtime_ns)
        for row in results:
            self.assertEqual(set(row), {'member','title','purpose','aliases','digest'})
            self.assertRegex(row['digest'],r'^[a-f0-9]{64}$')
            self.assertIsInstance(row['aliases'],list)
            self.assertNotIn(str(self.base),str(row))
        return results

    def test_skill_companion_notes(self):
        for name in ['SKILL.md_用途效果说明.txt','Workflow.Skill.zip_用途效果說明.txt','创作中人物技能设定.md','技能分类总目录.txt']:
            self.assertFalse(skills.is_candidate(name))

    def test_frontmatter_and_normalization(self):
        one,=self.discover('SKILL.md','\ufeff'+BODY.replace('\n','\r\n'))
        two,=self.discover('renamed.markdown',BODY)
        three,=self.discover('notes.md',BODY.encode('utf-16'))
        self.assertEqual(one['member'],'')
        self.assertEqual(one['title'],'demo-notes')
        self.assertEqual(one['purpose'],'Check shot continuity across a cut.')
        self.assertIn('continuity',one['aliases'])
        self.assertEqual(one['digest'],two['digest'])
        self.assertEqual(one['digest'],three['digest'])
        self.assertNotEqual(one['digest'],self.discover('renamed.md',BODY+'x')[0]['digest'])

    def test_targeted_files(self):
        for file in ('SKILL.MD','asset-skill.txt','摄影技能.markdown','ExportSkill.md','steps.skill'):
            item,=self.discover(file,'# 步骤\n检查镜头方向。')
            self.assertEqual((item['title'],item['purpose']),('步骤','检查镜头方向。'))
        one,=self.discover('剪辑技能.txt','检查剪辑节奏。'.encode('gb18030'))
        self.assertEqual(one['purpose'],'检查剪辑节奏。')

    def test_non_skills(self):
        for file in ('README.md','README-skill.md','skill-template.txt','templates/SKILL.md',
                     'notes.txt','notes.docx','SKILLS.md','images.jpg','安装说明技能.md','sample-skill.md'):
            self.assertEqual(self.discover(file,BODY),[])
        self.assertEqual(self.discover('tutorial.md','# General document\nUse the menu.'),[])
        self.assertEqual(self.discover('notes.md','---\nname: notes\n---\nNo description.'),[])
        self.assertEqual(self.discover('SKILL.md',''),[])

    def test_zip_many(self):
        z=bundle([('main/SKILL.md',BODY),('other\\skill.md','# 第二项\n按顺序核对。'),
                  ('more/clip-skill.txt','Check one cut.'),('other/my-note.md',BODY),
                  ('other/README.md',BODY),('references/x/SKILL.md',BODY),
                  ('templates/SKILL.md',BODY),('__MACOSX/ignored/SKILL.md',BODY),
                  ('sub/archive.zip',bundle([('unknown/SKILL.md',BODY)])),
                  ('images/unrelated.jpg',b'not an image')])
        for name in ('collection.zip','collection.skill'):
            items=self.discover(name,z)
            self.assertEqual([r['member'] for r in items],['main/SKILL.md','other/skill.md',
                             'more/clip-skill.txt','other/my-note.md'])
            self.assertEqual(items[0]['digest'],items[3]['digest'])
            self.assertEqual(items[0]['digest'],self.discover('demo.md',BODY)[0]['digest'])
        self.assertEqual(self.discover('ordinary.zip',bundle([('other.md','# General file')])),[])

    def test_docx(self):
        docx=bundle([('word/document.xml',DOC),('word/media/image.png', b'ignored')])
        single,=self.discover('方向技能.docx',docx)
        archived,=self.discover('pack.zip',bundle([('one/方向技能.docx',docx)]))
        self.assertEqual(single['digest'],archived['digest'])
        self.assertEqual(single['purpose'],'检查方向')
        self.assertEqual(single['digest'],self.discover('方向技能.txt','检查方向\n记录起点和终点。')[0]['digest'])

    def test_corrupt_or_unsafe(self):
        for name in ('../bad.md','/tmp/SKILL.md','bad\\..\\SKILL.md','C:\\bad.md','．．/bad.md'):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.discover('file.zip',bundle([('good/SKILL.md',BODY),(name,BODY)]))
        bad=zipfile.ZipInfo('link/SKILL.md')
        bad.create_system=3
        bad.external_attr=(stat.S_IFLNK|0o777)<<16
        with self.assertRaises(ValueError):self.discover('linked.skill',bundle([(bad,'some-target')]))
        for data in (b'corrupt',bundle([('SKILL.md',BODY)])[:-3],
                     bundle([('SKILL.md',BODY),('skill.md',BODY)]),
                     bundle([('SKILL.md','z'*500000)])):
            with self.assertRaises(ValueError):self.discover('bad.zip',data)
        for data in ('<bad/>','<!DOCTYPE x [<!ENTITY bad "no">]><document>&bad;</document>','<document>'):
            with self.assertRaises(ValueError):
                self.discover('bad-skill.docx',bundle([('word/document.xml',data)]))

    def test_prechecked_identity_and_limits(self):
        allowed=self.fixture('SKILL.md',BODY)
        other=self.fixture('unknown.md',BODY)
        with self.assertRaises((ValueError,OSError)):skills.discover(other,allowed.stat())
        if os.name!='nt':
            fake=self.base/'shortcut-skill.md'
            fake.symlink_to(allowed)
            with self.assertRaises((ValueError,OSError)):skills.discover(fake,fake.stat())
        with patch.object(skills,'TEXT_LIMIT',9), self.assertRaises(ValueError):
            skills.discover(allowed,allowed.stat())
        with patch.object(skills,'READ_BUDGET',10), self.assertRaises(ValueError):
            self.discover('too-large.zip',bundle([('SKILL.md',BODY)]))
        with patch.object(skills,'ENTRY_LIMIT',1), self.assertRaises(ValueError):
            self.discover('too-many.zip',bundle([('one.md',BODY),('two.md',BODY)]))

    def test_untrusted_frontmatter_is_not_executed(self):
        marker=self.base/'not-created'
        data='---\nname: inert\ndescription: !!python/object/apply:builtins.open ["'+str(marker)+'","w"]\n---\nOrdinary text.'
        self.assertEqual(self.discover('plain.md',data),[])
        self.assertFalse(marker.exists())


if __name__=='__main__':
    unittest.main(verbosity=2)
