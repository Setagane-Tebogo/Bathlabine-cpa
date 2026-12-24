import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, '');
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
const files = {
  '/': ['login-preview.html', 'text/html'],
  '/index.html': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/dashboard.js': ['dashboard.js', 'text/javascript'],
  '/login-preview.html': ['login-preview.html', 'text/html'],
  '/login-preview.css': ['login-preview.css', 'text/css']
};

async function workspaceRequest(token, body) {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${body === undefined ? 'load_workspace' : 'save_workspace'}`, {
    method: 'POST',
    headers: {
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body === undefined ? {} : { workspace: body })
  });
  const responseBody = await response.text();
  return { status: response.status, body: responseBody || (response.ok ? '{}' : '{"error":"Database request failed"}') };
}

createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end('{"ok":true}');
    return;
  }
  if (path === '/api/config') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ configured: Boolean(supabaseUrl && supabaseAnonKey), supabaseUrl, supabaseAnonKey }));
    return;
  }
  if (path === '/api/workspace') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (!supabaseUrl || !supabaseAnonKey) {
      res.writeHead(503).end('{"error":"Supabase is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY."}');
      return;
    }
    const token = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) {
      res.writeHead(401).end('{"error":"Sign in is required."}');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'PUT') {
      res.writeHead(405).end('{"error":"Method not allowed."}');
      return;
    }
    try {
      let payload;
      if (req.method === 'PUT') {
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 30_000_000) {
            res.writeHead(413).end('{"error":"Workspace too large."}');
            return;
          }
        }
        payload = JSON.parse(body);
        if (!payload || !Array.isArray(payload.members) || !Array.isArray(payload.payments)) {
          res.writeHead(400).end('{"error":"Invalid workspace data."}');
          return;
        }
      }
      const result = await workspaceRequest(token, payload);
      res.writeHead(result.status).end(result.body);
    } catch (error) {
      console.error('Workspace request failed:', error);
      res.writeHead(502).end('{"error":"Could not reach the hosted database."}');
    }
    return;
  }
  const file = files[path];
  if (!file) {
    res.writeHead(404).end();
    return;
  }
  try {
    res.writeHead(200, { 'Content-Type': file[1] + '; charset=utf-8' }).end(readFileSync(new URL(file[0], import.meta.url)));
  } catch (error) {
    console.error(`Could not serve ${path}:`, error);
    res.writeHead(500).end();
  }
}).listen(Number(process.env.PORT) || 3000, '0.0.0.0', () => {
  console.log(`Bathlabine CPA listening on port ${Number(process.env.PORT) || 3000}`);
});
