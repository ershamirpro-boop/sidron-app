import { verifyToken, addLog } from '../auth.js';

function extractBearerToken(req) {
  const authHeader = req.headers.authorization || '';

  if (!authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.slice(7).trim();

  if (!token || token.length < 20) {
    return null;
  }

  return token;
}

function getRequestIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }

  return req.socket?.remoteAddress || req.ip || 'unknown';
}

function hasRole(user, roleName) {
  return Array.isArray(user?.roles) && user.roles.includes(roleName);
}

export function requireAuth(req, res, next) {
  const token = extractBearerToken(req);

  if (!token) {
    addLog(null, 'auth_missing_token', 'No token provided', getRequestIp(req), 'failed');
    return res.status(401).json({ error: 'נדרש אימות' });
  }

  const decoded = verifyToken(token);

  if (!decoded) {
    addLog(null, 'auth_invalid_token', 'Invalid or expired token', getRequestIp(req), 'failed');
    return res.status(401).json({ error: 'טוקן לא תקין או פג תוקף' });
  }

  if (decoded.id === undefined || decoded.id === null || !Array.isArray(decoded.roles) || decoded.roles.length === 0) {
    addLog(null, 'auth_bad_payload', 'Token missing fields', getRequestIp(req), 'failed');
    return res.status(401).json({ error: 'טוקן לא תקין' });
  }

  req.user = {
    id: decoded.id,
    roles: decoded.roles
  };

  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user) {
    addLog(null, 'admin_no_user', 'No user in request', getRequestIp(req), 'failed');
    return res.status(401).json({ error: 'נדרש אימות' });
  }

  if (!hasRole(req.user, 'admin')) {
    addLog(req.user.id, 'admin_forbidden', 'User tried admin route', getRequestIp(req), 'forbidden');
    return res.status(403).json({ error: 'אין הרשאה' });
  }

  next();
}

export function requireManager(req, res, next) {
  if (!req.user) {
    addLog(null, 'manager_no_user', 'No user in request', getRequestIp(req), 'failed');
    return res.status(401).json({ error: 'נדרש אימות' });
  }

  if (!hasRole(req.user, 'manager') && !hasRole(req.user, 'admin')) {
    addLog(req.user.id, 'manager_forbidden', 'User tried manager route', getRequestIp(req), 'forbidden');
    return res.status(403).json({ error: 'אין הרשאה' });
  }

  next();
}