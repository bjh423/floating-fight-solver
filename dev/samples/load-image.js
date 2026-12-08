// 테스트용: 이미지 파일(webp/png/jpg) → { width, height, data(RGBA) }
// Node에는 이미지 디코더가 없어서 Python Pillow를 빌려 쓴다. 없으면 null.
'use strict';
const { spawnSync } = require('child_process');

const PY = [
  'import sys',
  'from PIL import Image',
  'im = Image.open(sys.argv[1]).convert("RGBA")',
  'sys.stdout.buffer.write(im.width.to_bytes(4, "little") + im.height.to_bytes(4, "little") + im.tobytes())',
].join('\n');

function loadImage(file) {
  for (const py of ['python', 'python3', 'py']) {
    const r = spawnSync(py, ['-P', '-c', PY, file], { maxBuffer: 1 << 28 });
    if (r.status === 0 && r.stdout && r.stdout.length > 8) {
      const b = r.stdout, width = b.readUInt32LE(0), height = b.readUInt32LE(4);
      if (b.length === 8 + width * height * 4) return { width, height, data: new Uint8ClampedArray(b.buffer, b.byteOffset + 8, width * height * 4) };
    }
  }
  return null;
}

module.exports = { loadImage };
