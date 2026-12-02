'use strict';
// Serves demo/ locally the way GitHub Pages would: node scripts/serve-demo.cjs [port]
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const port = Number(process.argv[2] || 4321);
const file = path.join(__dirname, '..', 'demo', 'index.html');
http.createServer((request, response) => {
  if (request.method !== 'GET' || !['/', '/index.html'].includes(new URL(request.url, 'http://localhost').pathname)) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(fs.readFileSync(file));
}).listen(port, '127.0.0.1', () => console.log(`Demo: http://localhost:${port}/`));
