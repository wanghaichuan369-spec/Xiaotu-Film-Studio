"""Reusable, device-local node graphs backed by the existing project database."""
import json
import uuid
from store import Fault, encoded, now, referenced, title

TABLE = """CREATE TABLE IF NOT EXISTS workflow_presets (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, updated TEXT NOT NULL,
    node_count INTEGER NOT NULL, document TEXT NOT NULL
)"""

def workflows(store, method, identity=None, body=None):
    with store.connect() as conn:
        conn.execute(TABLE)
        if method in ('GET', 'HEAD'):
            if identity is None:
                rows = conn.execute('SELECT id,name,updated,node_count FROM workflow_presets ORDER BY updated DESC,id')
                return {'workflows': [dict(id=row[0], name=row[1], updatedAt=row[2], nodeCount=row[3]) for row in rows]}
            row = conn.execute('SELECT name,updated,document FROM workflow_presets WHERE id=?', (identity,)).fetchone()
            if row is None:
                raise Fault('工作流不存在。', 404)
            return dict(id=identity, name=row[0], updatedAt=row[1], document=json.loads(row[2]))
        if method == 'POST' and identity is None:
            graph = body.get('document')
            payload = encoded(graph)
            name = title(body.get('name'))
            if not graph.get('nodes'):
                raise Fault('请先选择至少一个节点。')
            if len(graph['nodes']) > 1000:
                raise Fault('每个工作流最多保存 1000 个节点。')
            for asset in referenced(graph):
                store.asset_row(conn, asset)
            identity = uuid.uuid4().hex
            stamp = now()
            conn.execute('INSERT INTO workflow_presets VALUES (?,?,?,?,?)',
                         (identity, name, stamp, len(graph['nodes']), payload))
            return dict(id=identity, name=name, updatedAt=stamp, document=graph)
        if method == 'DELETE' and identity is not None:
            if not conn.execute('DELETE FROM workflow_presets WHERE id=?', (identity,)).rowcount:
                raise Fault('工作流不存在。', 404)
            return {'ok': True}
        raise Fault('该工作流操作不可用。', 405)
