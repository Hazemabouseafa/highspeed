$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $projectRoot
try {
  $serverCode = @'
const http = require('http');
const fs = require('fs');
const path = require('path');
const page = path.resolve('preview.html');
const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/preview.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(fs.readFileSync(page));
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});
server.listen(8988, '127.0.0.1', () => console.log('HST visual preview: http://localhost:8988'));
'@
  node -e $serverCode
}
finally {
  Pop-Location
}
