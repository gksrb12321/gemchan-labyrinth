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
name = 'Gemchan-Stage9'
entry = args.out / (name+'.html')
archive = args.out / (name+'.zip')
copyfile(root/'dist/index.html', entry)
top = name + '/'
with ZipFile(archive, 'w', ZIP_DEFLATED, compresslevel=8) as z:
    z.write(entry, top+entry.name)
    z.writestr(top+'시작하기.txt', '젬쨩의 미궁도시 · Stage 9\n\n압축을 풀고 Gemchan-Stage9.html을 브라우저로 여세요.\n첫 출정은 특식 정찬을 예약하고 B1F 기본 전투를 추천합니다.\n\n저장 이전과 실행 방법은 source/README.md에 있습니다.\n통합 계획과 검증 기록은 source/docs에 있습니다.\n'.encode('utf-8-sig'))
    for item in sorted(root.rglob('*')):
        path = item.relative_to(root)
        if path.parts[0] in {'.git','.agent','dist','node_modules','prototype','_incoming','FIRST_PROMPT.txt'}: continue
        if '__pycache__' in path.parts or item.suffix == '.pyc' or not item.is_file() or item in (archive,entry): continue
        z.write(item, top+'source/'+path.as_posix())
with ZipFile(archive) as z:
    assert z.testzip() is None
    assert z.read(top+entry.name) == (root/'dist/index.html').read_bytes()
    assert z.read(top+'source/src/main.js') == (root/'src/main.js').read_bytes()
    print(len(z.namelist()),'files verified')
print(entry,entry.stat().st_size)
print(archive,archive.stat().st_size)
