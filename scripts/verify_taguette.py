# Prüft eine QualiCode-Export-Datei mit echtem Taguette-Code.
# Nutzung:
#   pip install taguette==1.5.2 "setuptools<70"
#   TAGUETTE_VERIFY_DIR=/tmp/tv npx vitest run tests/taguette.test.ts
#   python scripts/verify_taguette.py /tmp/tv/qualicode_export.sqlite3 /tmp/tv/qualicode_export.expected.json
"""Importiert eine von QualiCode exportierte Datei mit Taguettes eigenem Importcode
(wie „Projekt importieren“) und prüft jede Markierung mit taguette.extract."""
import json, os, sys, tempfile
from bs4 import BeautifulSoup
from taguette import database
from taguette.database import Document, Highlight, Tag, User, highlight_tags
from taguette.extract import extract

src_file, expected_file = sys.argv[1], sys.argv[2]
expected = json.load(open(expected_file))
tmp = tempfile.mkdtemp()
dest = database.connect('sqlite:///' + os.path.join(tmp, 'ws.sqlite3'))()
dest.add(User(login='tester'))
dest.commit()
src = database.connect('sqlite:///' + src_file, external=True)()   # Version/Schema-Prüfung
projects = list(src.execute(database.Project.__table__.select()))
print('Projekte in Datei:', [(p['id'], p['name']) for p in projects])
new_id = database.copy_project(src, dest, projects[0]['id'], 'tester')  # inkl. Validierung (is_html_safe usw.)
print('Import ok, neues Projekt', new_id)

found = []
for hl in dest.query(Highlight).all():
    doc = dest.query(Document).get(hl.document_id)
    text = BeautifulSoup(extract(doc.contents, hl.start_offset, hl.end_offset), 'html5lib').get_text()
    for tag in hl.tags:
        found.append((doc.name, text, tag.path))
want = [(e['doc'], e['text'].replace('\n', ''), e['path']) for e in expected]
missing = sorted(set(want) - set(found))
extra = sorted(set(found) - set(want))
print('Markierungen:', len(found), 'erwartet:', len(want))
print('fehlend:', missing[:5])
print('zusätzlich:', extra[:5])
sys.exit(0 if not missing and not extra else 1)
