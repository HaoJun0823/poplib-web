"""Optional smoke test of the supplied PopLib ZIP; requires Pillow and Node."""
import io
import json
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from PIL import Image

root=Path(__file__).resolve().parents[1]
prefix='PopLib-master/examples/bin/temp/'
fixture={}
with zipfile.ZipFile(sys.argv[1]) as z:
    for name in z.namelist():
        if name.startswith(prefix+'fonts/') and not name.endswith('/'):
            rel=name[len(prefix):]
            if name.endswith('.txt'):
                fixture[rel]={'text':z.read(name).decode('utf-8',errors='replace')}
            else:
                with Image.open(io.BytesIO(z.read(name))) as img:
                    img=img.convert('RGBA')
                    fixture[rel]={'width':img.width,'height':img.height,'data':list(img.tobytes())}
    fixture['properties/resources.xml']={'text':z.read(prefix+'properties/resources.xml').decode('utf-8')}
with tempfile.TemporaryDirectory() as tmp:
    p=Path(tmp)/'fixtures.json'
    p.write_text(json.dumps(fixture),encoding='utf-8')
    subprocess.run(['node',str(root/'tools/check-upstream-fixtures.mjs'),str(p)],cwd=root,check=True)
