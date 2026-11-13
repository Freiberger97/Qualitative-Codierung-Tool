# Erzeugt tests/fixtures/taguette_export.sqlite3 mit echtem Taguette-Code (pip install taguette==1.5.2 "setuptools<70").
# Nutzung: python scripts/make_taguette_fixture.py tests/fixtures/taguette_export.sqlite3
"""Erzeugt mit echtem Taguette-Code eine exportierte .sqlite3-Projektdatei als Test-Fixture."""
import os, sys, sqlite3, tempfile, json
from bs4 import BeautifulSoup, NavigableString
from taguette import database
from taguette.database import Project, Document, Tag, Highlight, User, ProjectMember, Privileges, TextDirection
from taguette.extract import extract
from taguette.convert import is_html_safe

out = sys.argv[1]
tmp = tempfile.mkdtemp()
ws = os.path.join(tmp, 'workspace.sqlite3')
db = database.connect('sqlite:///' + ws)()
db.add(User(login='admin'))
p = Project(name='Taguette Testprojekt', description='Forschungsfrage: Wie wird Homeoffice erlebt?')
db.add(p)
db.add(ProjectMember(project=p, user_login='admin', privileges=Privileges.ADMIN))

docs = [
    ('Interview Ä', 'Memo zum Interview', 'interview_a.docx',
     '<h1>Interview Ä</h1>\n<p>I: Wie geht es Ihnen?</p>\n<p>B: Größtenteils <strong>gut</strong>, aber die Übergänge sind „fließend“ 😀 – schwierig.</p>\n<p>I: Und im Team?</p>\n<p>B: Der Kontakt fehlt mir sehr.</p>'),
    ('Notiz B', '', 'notiz_b.txt',
     '<p>Erste Zeile mit   mehreren   Leerzeichen.</p><p>Zweite Zeile<br>mit Umbruch.</p><ul><li>Punkt eins</li><li>Punkt zwei</li></ul>'),
]
doc_objs = []
for name, desc, fn, html in docs:
    assert is_html_safe(html), name
    d = Document(name=name, description=desc, filename=fn, project=p, text_direction=TextDirection.LEFT_TO_RIGHT, contents=html)
    db.add(d)
    doc_objs.append(d)

tags = {}
for path, desc in [('Arbeit', 'Alles zur Arbeit'), ('Arbeit.Zeit', 'Arbeitszeit'), ('Arbeit.Ort', ''), ('Belastung.psychisch', 'Psychische Belastung'), ('Kontakt', '')]:
    t = Tag(project=p, path=path, description=desc)
    db.add(t)
    tags[path] = t
db.flush()

def text_of(html):
    soup = BeautifulSoup(html, 'html5lib')
    return ''.join(str(s) for s in soup.body.descendants if isinstance(s, NavigableString))

def add_hl(doc, phrase, tag_paths):
    text = text_of(doc.contents)
    i = text.index(phrase)
    start = len(text[:i].encode('utf-8'))
    end = start + len(phrase.encode('utf-8'))
    snippet = extract(doc.contents, start, end)
    h = Highlight(document=doc, start_offset=start, end_offset=end, snippet=snippet)
    h.tags = [tags[t] for t in tag_paths]
    db.add(h)
    return {'doc': doc.name, 'phrase': phrase, 'tags': tag_paths, 'snippet': snippet}

expected = []
a, b = doc_objs
expected.append(add_hl(a, 'die Übergänge sind „fließend“ 😀 – schwierig', ['Arbeit.Zeit', 'Belastung.psychisch']))
expected.append(add_hl(a, 'Der Kontakt fehlt mir sehr.', ['Kontakt']))
expected.append(add_hl(a, 'Größtenteils gut', ['Arbeit']))
expected.append(add_hl(b, 'Zweite Zeile', ['Arbeit.Ort']))
expected.append(add_hl(b, 'Punkt zwei', ['Kontakt']))
db.commit()

# Export wie Taguettes ExportSqlite
dest = database.connect('sqlite:///' + out)()
dest.add(User(login='admin'))
dest.commit()
database.copy_project(db, dest, p.id, 'admin')
dest.commit()
json.dump(expected, open(out + '.expected.json', 'w'), ensure_ascii=False, indent=1)
print('ok', out)
