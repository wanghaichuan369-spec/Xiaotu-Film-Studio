"""Use only this installation's native folder grants and bundled guides."""
from pathlib import Path
from skill_scan import SkillScan

scanner = SkillScan(Path(__file__).with_name('skill-guide.json'))
catalog = scanner.catalog
locate = scanner.locate
