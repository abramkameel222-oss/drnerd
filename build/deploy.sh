#!/bin/bash
# push the app to GitHub Pages (repo: abramkameel222-oss/drnerd)
# usage: deploy.sh <build-number> "<commit message>"
set -e
cd /workspace/drnerd-app
TOKEN=$(cat /home/sandbox/.vault/github-token-paste-the-token-itself-in-password-e84244/password)
VER="${1:-}"
if [ -n "$VER" ]; then
  python3 - "$VER" <<'PY'
import re, sys
v = sys.argv[1]
h = open('index.html').read()
h = re.sub(r'css/app\.css\?v=\d+', 'css/app.css?v=' + v, h)
h = re.sub(r'js/app\.js\?v=\d+', 'js/app.js?v=' + v, h)
open('index.html', 'w').write(h)
s = open('sw.js').read()
s = re.sub(r'css/app\.css\?v=\d+', 'css/app.css?v=' + v, s)
s = re.sub(r'js/app\.js\?v=\d+', 'js/app.js?v=' + v, s)
s = re.sub(r"const CACHE = 'drnerd-v\d+';", "const CACHE = 'drnerd-v" + v + "';", s)
open('sw.js', 'w').write(s)
print('build stamp -> v' + v)
PY
fi
git add -A index.html manifest.webmanifest sw.js README.md css js img icons data
git -c user.email=drnerd@app -c user.name=DrNerd commit -q -m "${2:-update}" || echo "nothing to commit"
git push -q "https://$TOKEN@github.com/abramkameel222-oss/drnerd.git" main
echo PUSHED
