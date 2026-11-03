const http = require('node:http');

const port = Number.parseInt(process.env.PORT || '3000', 10);

const server = http.createServer((request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ status: 'ok' }));
    return;
  }

  response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end('Switch-Up CRM is running.');
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Switch-Up CRM listening on port ${port}`);
});
