import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, '');
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const adminUserId = process.env.ADMIN_USER_ID?.trim().toLowerCase();
const files = {
  '/': ['login-preview.html', 'text/html'],
  '/index.html': ['index.html', 'text/html'],
  '/overview': ['index.html', 'text/html'],
  '/members': ['index.html', 'text/html'],
  '/payments': ['index.html', 'text/html'],
  '/documents': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/dashboard.js': ['dashboard.js', 'text/javascript'],
  '/fflate.js': ['./node_modules/fflate/umd/index.js', 'text/javascript'],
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

function sendJson(res, status, value) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(value));
}

function bearerToken(req) {
  return req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
}

async function authenticatedUser(token) {
  const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${token}` }
  });
  if (!response.ok) return null;
  const user = await response.json();
  return typeof user.id === 'string' ? user : null;
}

async function readJsonBody(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += Buffer.byteLength(chunk);
    if (size > maxBytes) throw new RangeError('Request body is too large.');
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString('utf8');
  return body ? JSON.parse(body) : {};
}

async function handleAdminStatus(req, res) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }
  if (!supabaseUrl || !supabaseAnonKey || !adminUserId) {
    sendJson(res, 503, { error: 'Admin user management is not configured.' });
    return;
  }
  const token = bearerToken(req);
  if (!token) {
    sendJson(res, 401, { error: 'Sign in is required.' });
    return;
  }
  try {
    const user = await authenticatedUser(token);
    if (!user) {
      sendJson(res, 401, { error: 'Your session is invalid. Sign in again.' });
      return;
    }
    sendJson(res, 200, { isAdmin: user.id.toLowerCase() === adminUserId });
  } catch (error) {
    console.error('Could not verify admin status:', error);
    sendJson(res, 502, { error: 'Could not verify account permissions.' });
  }
}

async function handleAdminInvite(req, res) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }
  if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceRoleKey || !adminUserId) {
    sendJson(res, 503, { error: 'Admin invitations are not configured.' });
    return;
  }
  const token = bearerToken(req);
  if (!token) {
    sendJson(res, 401, { error: 'Sign in is required.' });
    return;
  }

  try {
    const user = await authenticatedUser(token);
    if (!user) {
      sendJson(res, 401, { error: 'Your session is invalid. Sign in again.' });
      return;
    }
    if (user.id.toLowerCase() !== adminUserId) {
      sendJson(res, 403, { error: 'Only the administrator can invite users.' });
      return;
    }

    let payload;
    try {
      payload = await readJsonBody(req, 8192);
    } catch (error) {
      sendJson(res, error instanceof RangeError ? 413 : 400, {
        error: error instanceof RangeError ? error.message : 'Invalid request body.'
      });
      return;
    }
    const email = payload && typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      sendJson(res, 400, { error: 'Enter a valid email address.' });
      return;
    }

    const inviteResponse = await fetch(`${supabaseUrl}/auth/v1/invite`, {
      method: 'POST',
      headers: {
        apikey: supabaseServiceRoleKey,
        Authorization: `Bearer ${supabaseServiceRoleKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email })
    });
    const inviteText = await inviteResponse.text();
    let inviteResult = {};
    try {
      const parsed = inviteText ? JSON.parse(inviteText) : {};
      inviteResult = parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      inviteResult = {};
    }
    if (!inviteResponse.ok) {
      const message = inviteResult.msg || inviteResult.message || inviteResult.error_description || 'Supabase could not send the invitation.';
      sendJson(res, inviteResponse.status < 500 ? inviteResponse.status : 502, { error: message });
      return;
    }
    if (typeof inviteResult.id !== 'string') {
      console.error('Supabase invitation response did not include a user ID.');
      sendJson(res, 502, { error: 'The invitation was sent, but workspace access could not be prepared.' });
      return;
    }

    const membershipResponse = await fetch(`${supabaseUrl}/rest/v1/workspace_members?on_conflict=user_id`, {
      method: 'POST',
      headers: {
        apikey: supabaseServiceRoleKey,
        Authorization: `Bearer ${supabaseServiceRoleKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal'
      },
      body: JSON.stringify({ user_id: inviteResult.id })
    });
    if (!membershipResponse.ok) {
      const details = await membershipResponse.text();
      console.error('Invitation sent, but workspace membership could not be added:', membershipResponse.status, details);
      sendJson(res, 502, { error: 'The invitation was sent, but workspace access could not be granted. Contact the administrator.' });
      return;
    }
    sendJson(res, 201, { message: 'Invitation sent. The user can set a password from the email link.' });
  } catch (error) {
    console.error('Could not invite workspace user:', error);
    sendJson(res, 502, { error: 'Could not complete the invitation. Check the Supabase configuration and try again.' });
  }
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
  if (path === '/api/admin/status') {
    await handleAdminStatus(req, res);
    return;
  }
  if (path === '/api/admin/invitations') {
    await handleAdminInvite(req, res);
    return;
  }
  if (path === '/api/workspace') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (!supabaseUrl || !supabaseAnonKey) {
      res.writeHead(503).end('{"error":"Supabase is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY."}');
      return;
    }
    const token = bearerToken(req);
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
