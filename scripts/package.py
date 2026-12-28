"""Run after npm run build to produce a playable HTML and a matching source archive."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from shutil import copyfile
import argparse

root = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument('--out', type=Path, default=root/'dist')
args = parser.parse_args()
args.out.mkdir(exist_ok=True, parents=True)
name = 'Gemchan-Stage12'
archive = args.out / (name+'.zip')
built = root/'dist/Gemchan-Stage10-UI.html'
if not (built.read_bytes() == (root/'index.html').read_bytes() == (root/'dist/index.html').read_bytes()):
    raise SystemExit('Run npm run build:stage10 before packaging.')
entry = args.out / (name+'.html')
if built.resolve() != entry.resolve():
    copyfile(built, entry)
report = args.out/'STAGE12_CONTENT.ko.md'
copyfile(root/'docs'/report.name,report)
top = name + '/'
with ZipFile(archive, 'w', ZIP_DEFLATED, compresslevel=8) as z:
    z.write(report, top+report.name)
    z.write(root/'docs/STAGE12_GROWTH.ko.md', top+'STAGE12_GROWTH.ko.md')
    z.write(entry, top+entry.name)
    z.writestr(top+'시작하기.txt', (
        f'젬쨩의 미궁도시 · Stage 12\n\n압축을 풀고 {entry.name}을 브라우저로 여세요.\n'
        f'실행 방법은 source/README.md에, 전투와 화면 검증 결과는 {report.name}에 있습니다.\n'
    ).encode('utf-8-sig'))
    for item in sorted(root.rglob('*')):
        path = item.relative_to(root)
        if path.parts[0].startswith('.') and path.parts[0] != '.gitignore': continue
        if path.parts[0] in {'.git','.agent','dist','node_modules','prototype','_incoming','FIRST_PROMPT.txt'}: continue
        if '__pycache__' in path.parts or item.suffix == '.pyc' or not item.is_file() or item in (archive,entry,report): continue
        z.write(item, top+'source/'+path.as_posix())
with ZipFile(archive) as z:
    assert z.testzip() is None
    assert z.read(top+report.name) == z.read(top+'source/docs/'+report.name) == report.read_bytes()
    assert z.read(top+'STAGE12_GROWTH.ko.md') == z.read(top+'source/docs/STAGE12_GROWTH.ko.md')
    assert z.read(top+entry.name) == (root/'dist/index.html').read_bytes()
    assert z.read(top+'source/src/main.js') == (root/'src/main.js').read_bytes()
    print(len(z.namelist()),'files verified')
print(entry,entry.stat().st_size)
print(archive,archive.stat().st_size)
