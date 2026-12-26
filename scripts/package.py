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
name = 'Gemchan-Stage9-Final'
entry = args.out / (name+'.html')
archive = args.out / (name+'.zip')
copyfile(root/'dist/index.html', entry)
report = args.out/'VERIFICATION_FINAL.ko.md'
copyfile(root/'docs'/report.name,report)
top = name + '/'
with ZipFile(archive, 'w', ZIP_DEFLATED, compresslevel=8) as z:
    z.write(report, top+report.name)
    z.write(entry, top+entry.name)
    z.writestr(top+'시작하기.txt', '젬쨩의 미궁도시 · Stage 9 Final\n\n압축을 풀고 Gemchan-Stage9-Final.html을 브라우저로 여세요.\n첫 출정은 특식 정찬을 예약하고 B1F 도전을 추천합니다.\n\n저장 이전과 실행 방법은 source/README.md에 있습니다.\n이번 변경과 테스트 결과는 VERIFICATION_FINAL.ko.md에서 확인하세요.\n'.encode('utf-8-sig'))
    for item in sorted(root.rglob('*')):
        path = item.relative_to(root)
        if path.parts[0].startswith('.') and path.parts[0] != '.gitignore': continue
        if path.parts[0] in {'.git','.agent','dist','node_modules','prototype','_incoming','FIRST_PROMPT.txt'}: continue
        if '__pycache__' in path.parts or item.suffix == '.pyc' or not item.is_file() or item in (archive,entry,report): continue
        z.write(item, top+'source/'+path.as_posix())
with ZipFile(archive) as z:
    assert z.testzip() is None
    assert z.read(top+report.name) == z.read(top+'source/docs/'+report.name) == report.read_bytes()
    assert z.read(top+entry.name) == (root/'dist/index.html').read_bytes()
    assert z.read(top+'source/src/main.js') == (root/'src/main.js').read_bytes()
    print(len(z.namelist()),'files verified')
print(entry,entry.stat().st_size)
print(archive,archive.stat().st_size)
