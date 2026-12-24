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
  '/users': ['index.html', 'text/html'],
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
  if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceRoleKey || !adminUserId) {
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
    const role = user.id.toLowerCase() === adminUserId ? 'admin' : await workspaceMemberRole(user.id);
    sendJson(res, 200, { role: role || 'user', isAdmin: role === 'admin' });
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
    if (!await isWorkspaceAdministrator(user.id)) {
      sendJson(res, 403, { error: 'Only an administrator can invite users.' });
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
    const displayName = payload && typeof payload.displayName === 'string' ? payload.displayName.trim() : '';
    const role = payload && payload.role === 'admin' ? 'admin' : payload && payload.role === 'user' ? 'user' : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      sendJson(res, 400, { error: 'Enter a valid email address.' });
      return;
    }
    if (displayName.length > 100) {
      sendJson(res, 400, { error: 'The display name must be 100 characters or fewer.' });
      return;
    }
    if (!role) {
      sendJson(res, 400, { error: 'Choose either the Admin or User role.' });
      return;
    }

    const inviteResponse = await fetch(`${supabaseUrl}/auth/v1/invite`, {
      method: 'POST',
      headers: {
        apikey: supabaseServiceRoleKey,
        Authorization: `Bearer ${supabaseServiceRoleKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email, ...(displayName ? { data: { full_name: displayName } } : {}) })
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
      body: JSON.stringify({ user_id: inviteResult.id, role })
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

function serviceRoleHeaders(contentType = false) {
  const headers = {
    apikey: supabaseServiceRoleKey,
    Authorization: `Bearer ${supabaseServiceRoleKey}`
  };
  if (contentType) headers['Content-Type'] = 'application/json';
  return headers;
}

async function requireAdministrator(req, res) {
  const token = bearerToken(req);
  if (!token) {
    sendJson(res, 401, { error: 'Sign in is required.' });
    return false;
  }
  try {
    const user = await authenticatedUser(token);
    if (!user) {
      sendJson(res, 401, { error: 'Your session is invalid. Sign in again.' });
      return false;
    }
    if (!await isWorkspaceAdministrator(user.id)) {
      sendJson(res, 403, { error: 'Only an administrator can manage users.' });
      return false;
    }
    return user;
  } catch (error) {
    console.error('Could not verify user-management permissions:', error);
    sendJson(res, 502, { error: 'Could not verify account permissions.' });
    return false;
  }
}

async function workspaceMemberRole(userId) {
  const endpoint = new URL(`${supabaseUrl}/rest/v1/workspace_members`);
  endpoint.searchParams.set('select', 'user_id,role');
  endpoint.searchParams.set('user_id', `eq.${userId}`);
  endpoint.searchParams.set('limit', '1');
  const response = await fetch(endpoint, { headers: serviceRoleHeaders() });
  if (!response.ok) throw new Error(`Workspace membership lookup failed (${response.status}).`);
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error('Workspace membership response was invalid.');
  const member = rows.find(row => typeof row.user_id === 'string' && row.user_id.toLowerCase() === userId.toLowerCase());
  if (!member) return null;
  if (member.role !== 'admin' && member.role !== 'user') throw new Error('Workspace membership role was invalid.');
  return member.role;
}

async function isWorkspaceAdministrator(userId) {
  if (userId.toLowerCase() === adminUserId) return true;
  return await workspaceMemberRole(userId) === 'admin';
}

function publicUser(user, role, currentUserId) {
  const metadata = user.user_metadata && typeof user.user_metadata === 'object' ? user.user_metadata : {};
  const isPrimaryAdmin = user.id.toLowerCase() === adminUserId;
  const effectiveRole = isPrimaryAdmin ? 'admin' : role;
  return {
    id: user.id,
    email: typeof user.email === 'string' ? user.email : '',
    displayName: typeof metadata.full_name === 'string' ? metadata.full_name : '',
    emailConfirmed: Boolean(user.email_confirmed_at),
    lastSignInAt: typeof user.last_sign_in_at === 'string' ? user.last_sign_in_at : null,
    role: effectiveRole,
    isAdmin: effectiveRole === 'admin',
    isPrimaryAdmin,
    isCurrentUser: user.id.toLowerCase() === currentUserId.toLowerCase()
  };
}

async function handleAdminUsers(req, res) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }
  if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceRoleKey || !adminUserId) {
    sendJson(res, 503, { error: 'User management is not configured.' });
    return;
  }
  const administrator = await requireAdministrator(req, res);
  if (!administrator) return;

  try {
    const memberRoles = new Map();
    const perPage = 1000;
    for (let offset = 0; offset < 1_000_000; offset += perPage) {
      const membershipUrl = new URL(`${supabaseUrl}/rest/v1/workspace_members`);
      membershipUrl.searchParams.set('select', 'user_id,role');
      membershipUrl.searchParams.set('limit', String(perPage));
      membershipUrl.searchParams.set('offset', String(offset));
      const membershipResponse = await fetch(membershipUrl, { headers: serviceRoleHeaders() });
      if (!membershipResponse.ok) {
        console.error('Could not load workspace memberships:', membershipResponse.status);
        sendJson(res, 502, { error: 'Could not load workspace users.' });
        return;
      }
      const memberships = await membershipResponse.json();
      if (!Array.isArray(memberships)) throw new Error('Workspace membership response was invalid.');
      for (const membership of memberships) {
        if (typeof membership.user_id === 'string' && (membership.role === 'admin' || membership.role === 'user')) {
          memberRoles.set(membership.user_id.toLowerCase(), membership.role);
        }
      }
      if (memberships.length < perPage) break;
    }

    if (!memberRoles.size) {
      sendJson(res, 200, []);
      return;
    }

    const users = [];
    let reachedLastPage = false;
    for (let page = 1; page <= 1000; page++) {
      const usersUrl = new URL(`${supabaseUrl}/auth/v1/admin/users`);
      usersUrl.searchParams.set('page', String(page));
      usersUrl.searchParams.set('per_page', String(perPage));
      const usersResponse = await fetch(usersUrl, { headers: serviceRoleHeaders() });
      if (!usersResponse.ok) {
        console.error('Could not list Supabase users:', usersResponse.status);
        sendJson(res, 502, { error: 'Could not load user accounts.' });
        return;
      }
      const result = await usersResponse.json();
      if (!result || !Array.isArray(result.users)) throw new Error('Supabase user list response was invalid.');
      for (const user of result.users) {
        if (typeof user.id === 'string' && memberRoles.has(user.id.toLowerCase())) {
          users.push(publicUser(user, memberRoles.get(user.id.toLowerCase()), administrator.id));
        }
      }
      if (result.users.length < perPage) {
        reachedLastPage = true;
        break;
      }
    }
    if (!reachedLastPage) throw new Error('User list exceeded the supported paging limit.');
    users.sort((a, b) => (a.displayName || a.email).localeCompare(b.displayName || b.email));
    sendJson(res, 200, users);
  } catch (error) {
    console.error('Could not load workspace user accounts:', error);
    sendJson(res, 502, { error: 'Could not load user accounts.' });
  }
}

async function handleAdminUserMutation(req, res, userId, requestUrl) {
  if (!['PATCH', 'DELETE'].includes(req.method)) {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }
  if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceRoleKey || !adminUserId) {
    sendJson(res, 503, { error: 'User management is not configured.' });
    return;
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
    sendJson(res, 400, { error: 'Invalid user ID.' });
    return;
  }
  const administrator = await requireAdministrator(req, res);
  if (!administrator) return;
  userId = userId.toLowerCase();
  if (userId === adminUserId) {
    sendJson(res, 403, { error: 'The primary administrator account cannot be changed or deleted here.' });
    return;
  }
  if (userId === administrator.id.toLowerCase()) {
    sendJson(res, 403, { error: 'You cannot change or remove your own administrator account.' });
    return;
  }

  try {
    const currentRole = await workspaceMemberRole(userId);
    if (!currentRole) {
      sendJson(res, 404, { error: 'That user does not have workspace access.' });
      return;
    }

    const userUrl = `${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`;
    if (req.method === 'PATCH') {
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
      const displayName = payload && typeof payload.displayName === 'string' ? payload.displayName.trim() : '';
      const role = payload && (payload.role === 'admin' || payload.role === 'user') ? payload.role : '';
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        sendJson(res, 400, { error: 'Enter a valid email address.' });
        return;
      }
      if (!displayName || displayName.length > 100) {
        sendJson(res, 400, { error: 'Enter a display name of 1 to 100 characters.' });
        return;
      }
      if (!role) {
        sendJson(res, 400, { error: 'Choose either the Admin or User role.' });
        return;
      }
      const currentResponse = await fetch(userUrl, { headers: serviceRoleHeaders() });
      if (!currentResponse.ok) {
        console.error('Could not read Supabase user before update:', currentResponse.status);
        sendJson(res, 502, { error: 'Could not load the current user details.' });
        return;
      }
      const currentPayload = await currentResponse.json();
      const currentUser = currentPayload.user && typeof currentPayload.user === 'object' ? currentPayload.user : currentPayload;
      const currentMetadata = currentUser.user_metadata && typeof currentUser.user_metadata === 'object' && !Array.isArray(currentUser.user_metadata)
        ? currentUser.user_metadata
        : {};
      const response = await fetch(userUrl, {
        method: 'PUT',
        headers: serviceRoleHeaders(true),
        body: JSON.stringify({ email, user_metadata: { ...currentMetadata, full_name: displayName } })
      });
      if (!response.ok) {
        const details = await response.text();
        console.error('Could not update Supabase user:', response.status, details);
        sendJson(res, response.status < 500 ? response.status : 502, { error: 'Supabase could not update that user.' });
        return;
      }
      const membershipUrl = new URL(`${supabaseUrl}/rest/v1/workspace_members`);
      membershipUrl.searchParams.set('user_id', `eq.${userId}`);
      const roleResponse = await fetch(membershipUrl, {
        method: 'PATCH',
        headers: { ...serviceRoleHeaders(true), Prefer: 'return=minimal' },
        body: JSON.stringify({ role })
      });
      if (!roleResponse.ok) {
        const details = await roleResponse.text();
        console.error('Account details were updated, but the access role could not be changed:', roleResponse.status, details);
        sendJson(res, 502, { error: 'Account details were updated, but the role could not be changed. Retry the role update.' });
        return;
      }
      sendJson(res, 200, { message: 'User details and role updated.' });
      return;
    }

    if (requestUrl.searchParams.get('permanent') === 'true') {
      const response = await fetch(userUrl, { method: 'DELETE', headers: serviceRoleHeaders() });
      if (!response.ok) {
        const details = await response.text();
        console.error('Could not delete Supabase user:', response.status, details);
        sendJson(res, response.status < 500 ? response.status : 502, { error: 'Supabase could not permanently delete that account.' });
        return;
      }
      sendJson(res, 200, { message: 'Account permanently deleted.' });
      return;
    }

    const membershipUrl = new URL(`${supabaseUrl}/rest/v1/workspace_members`);
    membershipUrl.searchParams.set('user_id', `eq.${userId}`);
    const response = await fetch(membershipUrl, {
      method: 'DELETE',
      headers: { ...serviceRoleHeaders(), Prefer: 'return=minimal' }
    });
    if (!response.ok) {
      const details = await response.text();
      console.error('Could not remove workspace membership:', response.status, details);
      sendJson(res, 502, { error: 'Could not remove workspace access.' });
      return;
    }
    sendJson(res, 200, { message: 'Workspace access removed.' });
  } catch (error) {
    console.error('Could not manage workspace user:', error);
    sendJson(res, 502, { error: 'Could not complete the user-management request.' });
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
  if (path === '/api/admin/users') {
    await handleAdminUsers(req, res);
    return;
  }
  const adminUserMatch = path.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (adminUserMatch) {
    await handleAdminUserMutation(req, res, adminUserMatch[1], new URL(req.url, 'http://localhost'));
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
