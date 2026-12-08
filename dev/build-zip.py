# 사용자 배포용 압축 파일 만들기:  python dev/build-zip.py
# 결과: dist/floating-fight-solver.zip  (안에 '둥실둥실파이트_탐색기' 폴더 하나)
#  - 사용자에게 필요한 파일만 넣는다: index.html, engine.js, recognize.js, 사용방법.pdf, 먼저_읽어주세요.txt
#  - 테스트·샘플(dev/)은 넣지 않는다.
import os, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FOLDER = '둥실둥실파이트_탐색기'
FILES = ['index.html', 'engine.js', 'recognize.js', '사용방법.pdf']
README = '''둥실둥실 파이트 승리 수 탐색기
================================

■ 가장 쉬운 방법 (설치 없음)
  인터넷 주소로 바로 쓰세요:  https://bjh423.github.io/floating-fight-solver/

■ 이 압축 파일로 쓰기 (인터넷 없이도 동작)
  1. 압축을 풉니다. (폴더째 원하는 곳에 두세요)
  2. index.html 을 더블클릭 → 크롬/엣지에서 열립니다.
  3. 사용 방법은 사용방법.pdf 를 보세요.

■ 들어 있는 파일
  index.html       ← 이것을 여세요 (프로그램 화면)
  engine.js        프로그램 부품 (지우지 마세요, index.html과 같은 폴더에 있어야 함)
  recognize.js     프로그램 부품 (지우지 마세요, index.html과 같은 폴더에 있어야 함)
  사용방법.pdf     사용 안내 (2쪽)

※ 프리셋·학습·영역 설정은 브라우저에 저장됩니다.
   인터넷 주소로 쓸 때와 이 파일로 쓸 때는 저장 공간이 서로 따로입니다.
'''

def main():
    out_dir = os.path.join(ROOT, 'dist')
    os.makedirs(out_dir, exist_ok=True)
    out = os.path.join(out_dir, 'floating-fight-solver.zip')
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        for f in FILES:
            z.write(os.path.join(ROOT, f), f'{FOLDER}/{f}')
        # 메모장에서 한글이 깨지지 않도록 UTF-8 BOM + CRLF
        z.writestr(f'{FOLDER}/먼저_읽어주세요.txt', ('﻿' + README).replace('\n', '\r\n').encode('utf-8'))
    print(out)
    with zipfile.ZipFile(out) as z:
        for i in z.infolist():
            print(f'  {i.filename}  ({i.file_size:,} B)')

if __name__ == '__main__':
    main()
