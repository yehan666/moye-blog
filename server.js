'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const POSTS_FILE = path.join(DATA_DIR, 'posts.json');
const COMMENTS_FILE = path.join(DATA_DIR, 'comments.json');
const LIKES_FILE = path.join(DATA_DIR, 'likes.json');
const SECRET_FILE = path.join(DATA_DIR, 'secret.key');
const CSS_FILE = path.join(ROOT_DIR, 'public', 'styles.css');
const JS_FILE = path.join(ROOT_DIR, 'public', 'app.js');
const CSS_VERSION = fs.statSync(CSS_FILE).mtimeMs;
const JS_VERSION = fs.statSync(JS_FILE).mtimeMs;

const SESSION_MAX_AGE = 1000 * 60 * 60 * 24 * 7;
const MAX_BODY_SIZE = 8 * 1024 * 1024;

fs.mkdirSync(DATA_DIR, { recursive: true });

function loadSecret() {
  try {
    return fs.readFileSync(SECRET_FILE, 'utf8').trim();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const secret = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SECRET_FILE, secret, { mode: 0o600 });
    return secret;
  }
}

const SECRET = loadSecret();

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

function writeJson(file, data) {
  const tempFile = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tempFile, file);
}

let users = readJson(USERS_FILE, []);
let posts = readJson(POSTS_FILE, []);
let comments = readJson(COMMENTS_FILE, []);
let likes = readJson(LIKES_FILE, []);

function persistUsers() {
  writeJson(USERS_FILE, users);
}

function persistPosts() {
  writeJson(POSTS_FILE, posts);
}

function persistComments() {
  writeJson(COMMENTS_FILE, comments);
}

function persistLikes() {
  writeJson(LIKES_FILE, likes);
}

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function initialFor(name = '') {
  return String(name).trim().charAt(0).toUpperCase() || '?';
}

function avatarImageHtml(user, fallbackText) {
  if (user && user.avatar) {
    return `<img src="${escapeHtml(user.avatar)}" alt="${escapeHtml(user.username || fallbackText || '用户')}">`;
  }
  return escapeHtml(fallbackText || '?');
}

function identityAvatarHtml(userId, fallbackName, className) {
  const account = findUserById(userId);
  const name = account ? account.username : (fallbackName || '未知用户');
  return `<span class="${className}" title="${escapeHtml(name)}">${avatarImageHtml(account, initialFor(name))}</span>`;
}

function parseCookies(header = '') {
  const cookies = {};
  for (const part of String(header).split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
  }
  return cookies;
}

function signPayload(payload) {
  return crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
}

function createSession(uid = null) {
  return {
    uid,
    csrf: crypto.randomBytes(16).toString('hex'),
    exp: Date.now() + SESSION_MAX_AGE,
  };
}

function encodeSession(session) {
  const payload = Buffer.from(JSON.stringify(session)).toString('base64url');
  return `${payload}.${signPayload(payload)}`;
}

function decodeSession(token) {
  if (!token || typeof token !== 'string') return null;
  const [payload, signature, ...extra] = token.split('.');
  if (!payload || !signature || extra.length > 0) return null;

  const expected = Buffer.from(signPayload(payload));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || typeof data.csrf !== 'string' || typeof data.exp !== 'number') return null;
    if (data.exp <= Date.now()) return null;
    if (data.uid !== null && typeof data.uid !== 'string') return null;
    return data;
  } catch {
    return null;
  }
}

function sessionFromRequest(req) {
  return decodeSession(parseCookies(req.headers.cookie).blog_session);
}

function sessionCookie(session) {
  const maxAge = Math.max(0, Math.floor((session.exp - Date.now()) / 1000));
  return `blog_session=${encodeURIComponent(encodeSession(session))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

function responseHeaders(ctx = {}) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'same-origin',
    'Cache-Control': 'no-store',
  };
  if (ctx.setCookie && ctx.session) {
    headers['Set-Cookie'] = sessionCookie(ctx.session);
  }
  return { ...headers, ...(ctx.headers || {}) };
}

function sendHtml(res, status, html, ctx = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    ...responseHeaders(ctx),
  });
  res.end(html);
}

function redirect(res, location, ctx = {}) {
  res.writeHead(302, {
    Location: location,
    ...responseHeaders(ctx),
  });
  res.end();
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_SIZE) {
        reject(Object.assign(new Error('请求内容过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const entries = new URLSearchParams(text);
      resolve(Object.fromEntries(entries));
    });
    req.on('error', reject);
  });
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return {
    salt,
    hash: crypto.scryptSync(password, salt, 64).toString('hex'),
  };
}

function verifyPassword(password, user) {
  try {
    const expected = Buffer.from(user.hash, 'hex');
    const actual = crypto.scryptSync(password, user.salt, expected.length);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function isAllowedAvatar(mime, buffer) {
  if (mime === 'png') {
    return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (mime === 'jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mime === 'gif') {
    return ['GIF87a', 'GIF89a'].includes(buffer.subarray(0, 6).toString('ascii'));
  }
  if (mime === 'webp') {
    return buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

function findUserById(id) {
  return users.find((user) => user.id === id) || null;
}

function currentUser(ctx) {
  if (!ctx.session || !ctx.session.uid) return null;
  return findUserById(ctx.session.uid);
}

function findUserByAccount(account) {
  const normalized = String(account || '').trim().toLowerCase();
  return users.find((user) => user.username === normalized || user.email === normalized) || null;
}

function findPostById(id) {
  return posts.find((post) => post.id === id) || null;
}

function countLikes(postId) {
  return likes.filter((like) => like.postId === postId).length;
}

function countComments(postId) {
  return comments.filter((comment) => comment.postId === postId).length;
}

function hasLiked(postId, userId) {
  return Boolean(userId) && likes.some((like) => like.postId === postId && like.userId === userId);
}

function commentsForPost(postId) {
  return comments
    .filter((comment) => comment.postId === postId)
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
}

function requireLogin(ctx, res, url, detail = '登录后才能进行此操作。') {
  const user = currentUser(ctx);
  if (!user) {
    sendHtml(res, 401, renderError(ctx, url, 401, '请先登录', detail), ctx);
    return null;
  }
  return user;
}

function validateRegistration(body) {
  const username = String(body.username || '').trim().toLowerCase();
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const confirm = String(body.confirm || '');
  const errors = [];

  if (!/^[a-z0-9_\u4e00-\u9fa5]{3,20}$/.test(username)) {
    errors.push('用户名需为 3-20 位字母、数字、下划线或汉字。');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.push('请输入有效的邮箱地址。');
  }
  if (password.length < 6 || password.length > 100) {
    errors.push('密码长度需在 6-100 位之间。');
  }
  if (password !== confirm) {
    errors.push('两次输入的密码不一致。');
  }
  if (users.some((user) => user.username === username || user.email === email)) {
    errors.push('该用户名或邮箱已被注册，请换一个试试。');
  }

  return { username, email, password, errors };
}

function validatePost(body) {
  const title = String(body.title || '').trim();
  const content = String(body.content || '').trim();
  const errors = [];

  if (!title || title.length > 120) {
    errors.push('标题不能为空，且不能超过 120 个字符。');
  }
  if (!content || content.length > 20000) {
    errors.push('正文不能为空，且不能超过 20000 个字符。');
  }

  return { title, content, errors };
}

function validateComment(body) {
  const content = String(body.content || '').trim();
  const errors = [];

  if (!content || content.length > 1000) {
    errors.push('评论内容不能为空，且不能超过 1000 个字符。');
  }

  return { content, errors };
}

function formatDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

function excerpt(content, max = 116) {
  const flat = String(content || '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function renderBody(content) {
  const escaped = escapeHtml(content);
  const paragraphs = escaped.split(/\n{2,}/).map((block) => `<p>${block.replace(/\n/g, '<br>')}</p>`);
  return paragraphs.length ? paragraphs.join('') : '<p class="muted">（暂无正文）</p>';
}

const NOTICE_TEXT = {
  registered: '注册成功，欢迎来到墨页。',
  login: '登录成功，开始记录你的想法吧。',
  logout: '已登出，期待下次再见。',
  avatarUpdated: '头像已更新。',
  accountDeleted: '账号已注销，相关数据已永久删除。',
  created: '文章已发布。',
  updated: '文章已更新。',
  deleted: '文章已删除。',
  commented: '评论已发表。',
  commentDeleted: '评论已删除。',
  liked: '已点赞，感谢你的喜欢。',
  unliked: '已取消点赞。',
};

function noticeHtml(url) {
  const key = url && url.searchParams ? url.searchParams.get('notice') : '';
  const text = NOTICE_TEXT[key];
  return text ? `<div class="notice" role="status">
    <span>${escapeHtml(text)}</span>
    <button class="notice-close" type="button" aria-label="关闭提示" data-notice-close>×</button>
  </div>` : '';
}

function csrfInput(ctx) {
  return `<input type="hidden" name="csrf" value="${escapeHtml(ctx.session ? ctx.session.csrf : '')}">`;
}

function navHtml(ctx, active) {
  const user = currentUser(ctx);
  const identityChip = user ? avatarImageHtml(user, user.username) : '';
  const accountMenu = user
    ? `<span class="user-chip ${user.avatar ? 'user-chip-avatar' : ''}" title="当前用户">${identityChip}</span>
       <a class="${active === 'account' ? 'active' : ''}" href="/account">账号</a>
       <form class="inline-form" method="post" action="/logout">
         ${csrfInput(ctx)}
         <button class="link-button" type="submit">登出</button>
       </form>`
    : `<a class="${active === 'login' ? 'active' : ''}" href="/login">登录</a>
       <a class="button button-small" href="/register">注册</a>`;

  return `
    <header class="site-header">
      <div class="container header-inner">
        <a class="brand" href="/" aria-label="墨页首页">
          <span class="brand-mark">墨</span>
          <span class="brand-name">墨页 <small>NOTES</small></span>
        </a>
        <nav class="site-nav" aria-label="主导航">
          <a class="${active === 'home' ? 'active' : ''}" href="/">首页</a>
          ${user ? `<a class="${active === 'new' ? 'active' : ''}" href="/posts/new">写文章</a>` : ''}
          ${accountMenu}
        </nav>
      </div>
    </header>`;
}

function layout({ title = '墨页', content = '', ctx, url, active = 'home' }) {
  const pageTitle = title === '墨页' ? title : `${title} · 墨页`;
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="墨页，一个安静记录想法的博客。">
  <title>${escapeHtml(pageTitle)}</title>
  <link rel="stylesheet" href="/styles.css?v=${CSS_VERSION}">
  <script src="/app.js?v=${JS_VERSION}" defer></script>
</head>
<body>
  ${navHtml(ctx, active)}
  <main class="container page">${noticeHtml(url)}${content}</main>
  <footer class="site-footer">
    <div class="container footer-inner">
      <span>墨页 · 把想法留在纸上</span>
    </div>
  </footer>
</body>
</html>`;
}

function errorsHtml(errors = []) {
  if (!errors.length) return '';
  return `<div class="errors" role="alert">
    <strong>请检查以下问题：</strong>
    <ul>${errors.map((error) => `<li>${escapeHtml(error)}</li>`).join('')}</ul>
  </div>`;
}

function postCardHtml(post, ctx, index = 0) {
  const user = currentUser(ctx);
  const owner = user && user.id === post.authorId;
  const postUrl = `/posts/${encodeURIComponent(post.id)}`;
  const authorName = post.authorName || '未知作者';
  const number = String(index + 1).padStart(2, '0');

  return `<article class="post-card">
    <div class="card-top">
      <div class="card-tags">
        <span class="card-number">${number}</span>
        <span class="tag">随笔</span>
      </div>
      <time datetime="${escapeHtml(post.createdAt)}">${escapeHtml(formatDate(post.createdAt))}</time>
    </div>
    <h3><a href="${postUrl}">${escapeHtml(post.title)}</a></h3>
    <p class="excerpt">${escapeHtml(excerpt(post.content))}</p>
    <div class="card-stats" aria-label="文章互动数据">
      <span title="点赞数">♥ ${countLikes(post.id)}</span>
      <span title="评论数">评论 ${countComments(post.id)}</span>
    </div>
    <div class="card-bottom">
      <span class="author-chip">
        ${identityAvatarHtml(post.authorId, authorName, 'author-avatar')}
        <span class="byline">${escapeHtml(authorName)}</span>
      </span>
      <div class="card-actions">
        <a class="text-link" href="${postUrl}">阅读全文 →</a>
        ${owner ? `<a href="${postUrl}/edit">编辑</a>
        <form class="inline-form" method="post" action="${postUrl}/delete" onsubmit="return confirm('确定删除这篇文章吗？');">
          ${csrfInput(ctx)}
          <button class="link-button danger" type="submit">删除</button>
        </form>` : ''}
      </div>
    </div>
  </article>`;
}

function renderHome({ list, ctx, url, query }) {
  const user = currentUser(ctx);
  const keyword = query.trim().toLowerCase();
  const visible = keyword
    ? list.filter((post) => `${post.title} ${post.content}`.toLowerCase().includes(keyword))
    : list;
  const authorCount = new Set(list.map((post) => post.authorId)).size;

  const cards = visible.length
    ? visible.map((post, index) => postCardHtml(post, ctx, index)).join('')
    : `<section class="empty-state">
        <span class="empty-icon">✎</span>
        <h3>${keyword ? '没有找到匹配的文章' : '还没有文章'}</h3>
        <p>${keyword ? '换个关键词试试，或者浏览全部文章。' : '成为第一个写下故事的人。'}</p>
        ${user ? '<a class="button" href="/posts/new">写第一篇文章</a>' : '<a class="button" href="/register">注册后开始写作</a>'}
      </section>`;

  return layout({
    title: '首页',
    ctx,
    url,
    active: 'home',
    content: `
      <section class="hero">
        <div class="hero-copy">
          <span class="hero-kicker"><i></i>A QUIET PLACE FOR IDEAS</span>
          <h1>墨落素笺，<em>字字生花</em></h1>
          <p>一个简单、安静的博客。记录日常、灵感与长文，让每一个念头都有落脚之处。</p>
          <div class="hero-actions">
            <a class="button" href="${user ? '/posts/new' : '/register'}">${user ? '开始写作' : '免费注册'}</a>
            <a class="button button-ghost" href="#latest">浏览文章</a>
          </div>
          <div class="hero-hint"><span></span>从容记录 · 自由表达 · 长久保存</div>
        </div>
        <aside class="hero-panel" aria-label="博客概览">
          <div class="panel-head"><span>博客概览</span><span class="panel-mark">MOYE</span></div>
          <div class="stat-row">
            <div class="stat"><strong>${list.length}</strong><span>篇文章</span></div>
            <div class="stat"><strong>${authorCount}</strong><span>位作者</span></div>
          </div>
          <div class="panel-quote">“每一个念头，都值得被好好收藏。”</div>
          <div class="panel-lines" aria-hidden="true"><i></i><i></i><i></i></div>
        </aside>
      </section>

      <section class="feature-strip" aria-label="站点特点">
        <div class="feature"><span>✎</span><div><strong>自由书写</strong><small>文章随手发布与管理</small></div></div>
        <div class="feature"><span>♥</span><div><strong>轻松互动</strong><small>点赞与评论真诚交流</small></div></div>
        <div class="feature"><span>◷</span><div><strong>长久留存</strong><small>本地数据安静保存</small></div></div>
      </section>

      <section id="latest" class="section-head">
        <div class="section-title-wrap">
          <span class="eyebrow">LATEST POSTS</span>
          <h2>${keyword ? `搜索：${escapeHtml(query)}` : '最新文章'}<span class="count-badge">${visible.length} 篇</span></h2>
          <p class="section-subtitle">${keyword ? `与“${escapeHtml(query)}”相关的文章` : '从这里开始，读一段别人的故事。'}</p>
        </div>
        <form class="search-form" method="get" action="/">
          <span class="search-icon" aria-hidden="true">⌕</span>
          <label class="sr-only" for="q">搜索文章</label>
          <input id="q" name="q" type="search" placeholder="搜索标题或正文" value="${escapeHtml(query)}">
          <button type="submit">搜索</button>
        </form>
      </section>

      <div class="post-grid">${cards}</div>`,
  });
}

function renderAccount(ctx, url, errors = []) {
  const user = currentUser(ctx);
  if (!user) return '';

  const postCount = posts.filter((post) => post.authorId === user.id).length;
  const commentCount = comments.filter((comment) => comment.authorId === user.id).length;
  const likeCount = likes.filter((like) => like.userId === user.id).length;
  const avatarHtml = avatarImageHtml(user, initialFor(user.username));

  return layout({
    title: '账号',
    ctx,
    url,
    active: 'account',
    content: `
      <section class="form-shell account-shell">
        <div class="form-heading">
          <span class="eyebrow">ACCOUNT</span>
          <h1>账号设置</h1>
          <p>查看账号信息，或永久注销账号。</p>
        </div>

        ${errorsHtml(errors)}

        <div class="account-card">
          <div class="account-avatar">${avatarHtml}</div>
          <div class="account-info">
            <div class="account-name-row">
              <strong>${escapeHtml(user.username)}</strong>
              <form class="avatar-form" method="post" action="/account/avatar" data-avatar-form>
                ${csrfInput(ctx)}
                <input type="hidden" name="avatar" data-avatar-value>
                <label class="avatar-upload" title="上传头像">上传头像<input type="file" accept="image/png,image/jpeg,image/gif,image/webp" data-avatar-file hidden></label>
              </form>
              <form class="account-delete-form" method="post" action="/account/delete" data-delete-account-form>
                ${csrfInput(ctx)}
                <input type="hidden" name="password" data-delete-password>
                <button class="account-delete-button" type="submit">注销</button>
              </form>
            </div>
            <span>${escapeHtml(user.email)}</span>
            <span>注册于 ${escapeHtml(formatDate(user.createdAt))}</span>
          </div>
          <div class="account-stats">
            <div><b>${postCount}</b><span>篇文章</span></div>
            <div><b>${commentCount}</b><span>条评论</span></div>
            <div><b>${likeCount}</b><span>次点赞</span></div>
          </div>
        </div>
      </section>`,
  });
}

function renderError(ctx, url, status, message, detail = '') {
  return layout({
    title: `${status} 错误`,
    ctx,
    url,
    content: `<section class="empty-state error-state">
      <span class="error-code">${status}</span>
      <h1>${escapeHtml(message)}</h1>
      <p>${escapeHtml(detail)}</p>
      <a class="button" href="/">返回首页</a>
    </section>`,
  });
}

function renderAuth(ctx, url, mode, errors = [], values = {}) {
  const isRegister = mode === 'register';
  const accountFields = isRegister
    ? `<label class="field">
         <span>用户名</span>
         <input name="username" type="text" required autocomplete="username" minlength="3" maxlength="20" value="${escapeHtml(values.username || '')}" placeholder="3-20 位字母、数字、下划线或汉字">
       </label>
       <label class="field">
         <span>邮箱</span>
         <input name="email" type="email" required autocomplete="email" value="${escapeHtml(values.email || '')}" placeholder="you@example.com">
       </label>`
    : `<label class="field">
         <span>用户名或邮箱</span>
         <input name="account" type="text" required autocomplete="username" value="${escapeHtml(values.account || '')}" placeholder="请输入用户名或邮箱">
       </label>`;

  const extraFields = isRegister
    ? `<label class="field">
         <span>确认密码</span>
         <input name="confirm" type="password" required autocomplete="new-password" placeholder="再输入一次密码">
       </label>`
    : '';

  return layout({
    title: isRegister ? '注册' : '登录',
    ctx,
    url,
    active: 'login',
    content: `
      <section class="form-shell auth-shell">
        <div class="form-heading">
          <span class="eyebrow">${isRegister ? 'JOIN NOTES' : 'WELCOME BACK'}</span>
          <h1>${isRegister ? '创建你的账号' : '欢迎回来'}</h1>
          <p>${isRegister ? '注册后即可发布文章、评论与点赞，并管理自己的内容。' : '登录后继续记录、评论与分享你的想法。'}</p>
        </div>
        ${errorsHtml(errors)}
        <form class="stack-form" method="post" action="/${mode}">
          ${csrfInput(ctx)}
          ${accountFields}
          <label class="field">
            <span>密码</span>
            <input name="password" type="password" required autocomplete="${isRegister ? 'new-password' : 'current-password'}" minlength="6" placeholder="至少 6 位">
          </label>
          ${extraFields}
          <button class="button button-block" type="submit">${isRegister ? '注册并进入' : '登录'}</button>
        </form>
        <p class="form-foot">
          ${isRegister ? '已有账号？<a href="/login">直接登录</a>' : '还没有账号？<a href="/register">免费注册</a>'}
        </p>
      </section>`,
  });
}

function renderEditor(ctx, url, post = null, errors = [], values = {}) {
  const isEdit = Boolean(post);
  const action = isEdit ? `/posts/${encodeURIComponent(post.id)}/edit` : '/posts';
  const titleValue = values.title !== undefined ? values.title : post ? post.title : '';
  const contentValue = values.content !== undefined ? values.content : post ? post.content : '';
  const cancelUrl = isEdit ? `/posts/${encodeURIComponent(post.id)}` : '/';

  return layout({
    title: isEdit ? '编辑文章' : '写文章',
    ctx,
    url,
    active: 'new',
    content: `
      <section class="form-shell editor-shell">
        <div class="form-heading">
          <span class="eyebrow">${isEdit ? 'EDIT POST' : 'NEW POST'}</span>
          <h1>${isEdit ? '编辑文章' : '写一篇新文章'}</h1>
          <p>只有你可以编辑或删除自己发布的文章。</p>
        </div>
        ${errorsHtml(errors)}
        <form class="stack-form" method="post" action="${action}">
          ${csrfInput(ctx)}
          <label class="field">
            <span>标题</span>
            <input name="title" type="text" required maxlength="120" value="${escapeHtml(titleValue)}" placeholder="给这篇文章起个名字">
          </label>
          <label class="field">
            <span>正文</span>
            <textarea name="content" rows="16" required maxlength="20000" placeholder="从这里开始写……">${escapeHtml(contentValue)}</textarea>
          </label>
          <div class="form-actions">
            <a class="button button-ghost" href="${cancelUrl}">取消</a>
            <button class="button" type="submit">${isEdit ? '保存修改' : '发布文章'}</button>
          </div>
        </form>
      </section>`,
  });
}

function commentHtml(comment, ctx, post) {
  const user = currentUser(ctx);
  const canDelete = user && (user.id === comment.authorId || user.id === post.authorId);

  return `<li class="comment-item">
    ${identityAvatarHtml(comment.authorId, comment.authorName || '未知用户', 'comment-avatar')}
    <div class="comment-content">
      <div class="comment-meta">
        <strong>${escapeHtml(comment.authorName || '未知用户')}</strong>
        <time datetime="${escapeHtml(comment.createdAt)}">${escapeHtml(formatDate(comment.createdAt))}</time>
      </div>
      <p>${escapeHtml(comment.content).replace(/\n/g, '<br>')}</p>
      ${canDelete ? `<form class="inline-form comment-actions" method="post" action="/comments/${encodeURIComponent(comment.id)}/delete" onsubmit="return confirm('确定删除这条评论吗？');">
        ${csrfInput(ctx)}
        <button class="link-button danger" type="submit">删除</button>
      </form>` : ''}
    </div>
  </li>`;
}

function renderComments(post, ctx, errors = [], values = {}) {
  const user = currentUser(ctx);
  const list = commentsForPost(post.id);
  const postUrl = `/posts/${encodeURIComponent(post.id)}`;
  const commentValue = values.content || '';

  const form = user
    ? `${errorsHtml(errors)}
       <form class="comment-composer" method="post" action="${postUrl}/comments">
         ${csrfInput(ctx)}
         <div class="composer-head">
           ${identityAvatarHtml(user.id, user.username, 'composer-avatar')}
           <div class="composer-identity">
             <strong>${escapeHtml(user.username)}</strong>
             <span>以当前身份发表评论</span>
           </div>
           <span class="composer-tone">友善交流</span>
         </div>
         <label class="sr-only" for="comment-content">评论内容</label>
         <textarea id="comment-content" name="content" rows="4" maxlength="1000" required data-comment-input placeholder="写下你的想法，友善交流……">${escapeHtml(commentValue)}</textarea>
         <div class="composer-toolbar">
           <span>支持换行 · Ctrl / ⌘ + Enter 快速发布</span>
           <span class="composer-counter"><b data-comment-count>${commentValue.length}</b> / 1000</span>
         </div>
         <div class="comment-form-actions">
           <button class="button button-comment" type="submit">发表评论</button>
         </div>
       </form>`
    : `<div class="comment-login"><a href="/login">登录</a>后可以发表评论和参与讨论。</div>`;

  const items = list.length
    ? `<ul class="comment-list">${list.map((comment) => commentHtml(comment, ctx, post)).join('')}</ul>`
    : '<p class="comment-empty">还没有评论，来写下第一条吧。</p>';

  return `<section class="comments-section" id="comments">
    <div class="comments-head">
      <span class="eyebrow">DISCUSSION</span>
      <h2>评论 <span>${list.length}</span></h2>
    </div>
    ${form}
    ${items}
  </section>`;
}

function renderPostPage(post, ctx, url, commentErrors = [], commentValues = {}) {
  const user = currentUser(ctx);
  const owner = user && user.id === post.authorId;
  const postUrl = `/posts/${encodeURIComponent(post.id)}`;
  const updated = post.updatedAt && post.updatedAt !== post.createdAt;
  const likeCount = countLikes(post.id);
  const liked = hasLiked(post.id, user && user.id);
  const commentCount = countComments(post.id);

  const likeControl = user
    ? `<form class="inline-form" method="post" action="${postUrl}/like">
         ${csrfInput(ctx)}
         <button class="like-button ${liked ? 'liked' : ''}" type="submit" aria-pressed="${liked}">
           <span class="heart">${liked ? '♥' : '♡'}</span>
           <span>${liked ? '已点赞' : '点赞'}</span>
           <span class="like-count">${likeCount}</span>
         </button>
       </form>`
    : `<a class="button button-small button-ghost" href="/login">登录后点赞</a>`;

  return layout({
    title: post.title,
    ctx,
    url,
    active: 'home',
    content: `
      <article class="article">
        <a class="back-link" href="/">← 返回文章列表</a>
        <header class="article-head">
          <span class="tag">随笔</span>
          <h1>${escapeHtml(post.title)}</h1>
          <div class="article-meta">
            <span class="article-author">${identityAvatarHtml(post.authorId, post.authorName || '未知作者', 'article-author-avatar')}<span>${escapeHtml(post.authorName || '未知作者')}</span></span>
            <span class="dot">·</span>
            <time datetime="${escapeHtml(post.createdAt)}">${escapeHtml(formatDate(post.createdAt))}</time>
            ${updated ? `<span class="dot">·</span><span>更新于 ${escapeHtml(formatDate(post.updatedAt))}</span>` : ''}
          </div>
          ${owner ? `<div class="owner-tools">
            <a class="button button-small button-ghost" href="${postUrl}/edit">编辑文章</a>
            <form class="inline-form" method="post" action="${postUrl}/delete" onsubmit="return confirm('确定删除这篇文章吗？');">
              ${csrfInput(ctx)}
              <button class="button button-small button-danger" type="submit">删除文章</button>
            </form>
          </div>` : ''}
        </header>
        <div class="engagement">
          ${likeControl}
          <a class="comment-jump" href="#comments">💬 ${commentCount} 条评论</a>
        </div>
        <div class="article-body">${renderBody(post.content)}</div>
        ${renderComments(post, ctx, commentErrors, commentValues)}
      </article>`,
  });
}

async function handleRequest(req, res) {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    return sendHtml(res, 400, renderError({}, null, 400, '请求地址无效'));
  }

  const pathname = url.pathname;
  const method = req.method || 'GET';

  if (pathname === '/favicon.ico') {
    res.writeHead(204);
    return res.end();
  }

  if (method === 'GET' && pathname === '/styles.css') {
    try {
      const css = fs.readFileSync(CSS_FILE, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/css; charset=utf-8',
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(css);
    } catch {
      return sendHtml(res, 404, renderError({}, url, 404, '样式文件未找到'));
    }
  }

  if (method === 'GET' && pathname === '/app.js') {
    try {
      const js = fs.readFileSync(JS_FILE, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(js);
    } catch {
      res.writeHead(204);
      return res.end();
    }
  }

  let body = {};
  if (method === 'POST') {
    try {
      body = await parseBody(req);
    } catch (error) {
      const status = error.status || 400;
      return sendHtml(res, status, renderError({}, url, status, '请求内容无法处理'));
    }
  }

  const storedSession = sessionFromRequest(req);
  const ctx = {
    session: storedSession || createSession(),
    setCookie: !storedSession,
  };

  if (method === 'POST' && body.csrf !== ctx.session.csrf) {
    return sendHtml(res, 403, renderError(ctx, url, 403, '表单验证失败', '请刷新页面后重试。'));
  }

  const postDetail = pathname.match(/^\/posts\/([^/]+)$/);
  const postEdit = pathname.match(/^\/posts\/([^/]+)\/edit$/);
  const postDelete = pathname.match(/^\/posts\/([^/]+)\/delete$/);
  const postLike = pathname.match(/^\/posts\/([^/]+)\/like$/);
  const commentCreate = pathname.match(/^\/posts\/([^/]+)\/comments$/);
  const commentDelete = pathname.match(/^\/comments\/([^/]+)\/delete$/);
  const decodeId = (raw) => {
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  };

  if (method === 'GET' && pathname === '/') {
    const sorted = [...posts].sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
    return sendHtml(res, 200, renderHome({
      list: sorted,
      ctx,
      url,
      query: url.searchParams.get('q') || '',
    }), ctx);
  }

  if (method === 'GET' && pathname === '/register') {
    if (currentUser(ctx)) return redirect(res, '/', ctx);
    return sendHtml(res, 200, renderAuth(ctx, url, 'register'), ctx);
  }

  if (method === 'POST' && pathname === '/register') {
    if (currentUser(ctx)) return redirect(res, '/', ctx);
    const result = validateRegistration(body);
    if (result.errors.length) {
      return sendHtml(res, 400, renderAuth(ctx, url, 'register', result.errors, body), ctx);
    }

    const { salt, hash } = hashPassword(result.password);
    const user = {
      id: crypto.randomUUID(),
      username: result.username,
      email: result.email,
      salt,
      hash,
      createdAt: new Date().toISOString(),
    };
    users.push(user);
    persistUsers();
    ctx.session = { uid: user.id, csrf: ctx.session.csrf, exp: Date.now() + SESSION_MAX_AGE };
    ctx.setCookie = true;
    return redirect(res, '/?notice=registered', ctx);
  }

  if (method === 'GET' && pathname === '/login') {
    if (currentUser(ctx)) return redirect(res, '/', ctx);
    return sendHtml(res, 200, renderAuth(ctx, url, 'login'), ctx);
  }

  if (method === 'POST' && pathname === '/login') {
    if (currentUser(ctx)) return redirect(res, '/', ctx);
    const account = String(body.account || '').trim();
    const password = String(body.password || '');
    const user = findUserByAccount(account);

    if (!user || !verifyPassword(password, user)) {
      return sendHtml(res, 401, renderAuth(ctx, url, 'login', ['用户名/邮箱或密码不正确。'], body), ctx);
    }

    ctx.session = { uid: user.id, csrf: ctx.session.csrf, exp: Date.now() + SESSION_MAX_AGE };
    ctx.setCookie = true;
    return redirect(res, '/?notice=login', ctx);
  }

  if (method === 'POST' && pathname === '/logout') {
    ctx.session = createSession();
    ctx.setCookie = true;
    return redirect(res, '/?notice=logout', ctx);
  }

  if (method === 'GET' && pathname === '/account') {
    const user = requireLogin(ctx, res, url, '登录后才能查看账号信息。');
    if (!user) return;
    return sendHtml(res, 200, renderAccount(ctx, url), ctx);
  }

  if (method === 'POST' && pathname === '/account/avatar') {
    const user = requireLogin(ctx, res, url, '登录后才能上传头像。');
    if (!user) return;

    const avatar = String(body.avatar || '');
    const match = avatar.match(/^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!match) {
      return sendHtml(res, 400, renderAccount(ctx, url, ['头像格式不正确，请上传 PNG、JPG、GIF 或 WebP 图片。']), ctx);
    }

    const bytes = Buffer.from(match[2], 'base64');
    if (!bytes.length || bytes.length > 2 * 1024 * 1024) {
      return sendHtml(res, 400, renderAccount(ctx, url, ['头像不能超过 2MB。']), ctx);
    }
    if (!isAllowedAvatar(match[1], bytes)) {
      return sendHtml(res, 400, renderAccount(ctx, url, ['头像内容不是有效的图片。']), ctx);
    }

    user.avatar = avatar;
    persistUsers();
    return redirect(res, '/account?notice=avatarUpdated', ctx);
  }

  if (method === 'POST' && pathname === '/account/delete') {
    const user = requireLogin(ctx, res, url, '登录后才能注销账号。');
    if (!user) return;

    const password = String(body.password || '');
    if (!verifyPassword(password, user)) {
      return sendHtml(res, 400, renderAccount(ctx, url, ['登录密码不正确，账号未被注销。']), ctx);
    }

    const ownPostIds = new Set(posts.filter((post) => post.authorId === user.id).map((post) => post.id));

    users = users.filter((item) => item.id !== user.id);
    posts = posts.filter((item) => item.authorId !== user.id);
    comments = comments.filter((item) => item.authorId !== user.id && !ownPostIds.has(item.postId));
    likes = likes.filter((item) => item.userId !== user.id && !ownPostIds.has(item.postId));

    persistUsers();
    persistPosts();
    persistComments();
    persistLikes();

    ctx.session = createSession();
    ctx.setCookie = true;
    return redirect(res, '/?notice=accountDeleted', ctx);
  }

  if (method === 'GET' && pathname === '/posts/new') {
    const user = currentUser(ctx);
    if (!user) return sendHtml(res, 401, renderError(ctx, url, 401, '请先登录', '登录后才能发布文章。'), ctx);
    return sendHtml(res, 200, renderEditor(ctx, url), ctx);
  }

  if (method === 'POST' && pathname === '/posts') {
    const user = currentUser(ctx);
    if (!user) return sendHtml(res, 401, renderError(ctx, url, 401, '请先登录', '登录后才能发布文章。'), ctx);
    const result = validatePost(body);
    if (result.errors.length) {
      return sendHtml(res, 400, renderEditor(ctx, url, null, result.errors, body), ctx);
    }

    const now = new Date().toISOString();
    const post = {
      id: crypto.randomUUID(),
      title: result.title,
      content: result.content,
      authorId: user.id,
      authorName: user.username,
      createdAt: now,
      updatedAt: now,
    };
    posts.push(post);
    persistPosts();
    return redirect(res, `/posts/${encodeURIComponent(post.id)}?notice=created`, ctx);
  }

  if (method === 'POST' && postLike) {
    const user = requireLogin(ctx, res, url, '登录后才能点赞。');
    if (!user) return;
    const id = decodeId(postLike[1]);
    const post = findPostById(id);
    if (!post) return sendHtml(res, 404, renderError(ctx, url, 404, '文章不存在', '它可能已被删除。'), ctx);

    const index = likes.findIndex((like) => like.postId === post.id && like.userId === user.id);
    if (index >= 0) {
      likes.splice(index, 1);
      persistLikes();
      return redirect(res, `/posts/${encodeURIComponent(post.id)}?notice=unliked`, ctx);
    }

    likes.push({
      id: crypto.randomUUID(),
      postId: post.id,
      userId: user.id,
      createdAt: new Date().toISOString(),
    });
    persistLikes();
    return redirect(res, `/posts/${encodeURIComponent(post.id)}?notice=liked`, ctx);
  }

  if (method === 'POST' && commentCreate) {
    const user = requireLogin(ctx, res, url, '登录后才能发表评论。');
    if (!user) return;
    const id = decodeId(commentCreate[1]);
    const post = findPostById(id);
    if (!post) return sendHtml(res, 404, renderError(ctx, url, 404, '文章不存在', '它可能已被删除。'), ctx);

    const result = validateComment(body);
    if (result.errors.length) {
      return sendHtml(res, 400, renderPostPage(post, ctx, url, result.errors, body), ctx);
    }

    comments.push({
      id: crypto.randomUUID(),
      postId: post.id,
      authorId: user.id,
      authorName: user.username,
      content: result.content,
      createdAt: new Date().toISOString(),
    });
    persistComments();
    return redirect(res, `/posts/${encodeURIComponent(post.id)}?notice=commented#comments`, ctx);
  }

  if (method === 'POST' && commentDelete) {
    const user = requireLogin(ctx, res, url, '登录后才能删除评论。');
    if (!user) return;
    const comment = comments.find((item) => item.id === decodeId(commentDelete[1]));
    if (!comment) return sendHtml(res, 404, renderError(ctx, url, 404, '评论不存在', '它可能已被删除。'), ctx);
    const post = findPostById(comment.postId);
    if (user.id !== comment.authorId && (!post || post.authorId !== user.id)) {
      return sendHtml(res, 403, renderError(ctx, url, 403, '无权删除', '你只能删除自己的评论或自己文章下的评论。'), ctx);
    }

    comments = comments.filter((item) => item.id !== comment.id);
    persistComments();
    return redirect(res, `/posts/${encodeURIComponent(comment.postId)}?notice=commentDeleted#comments`, ctx);
  }

  if (method === 'GET' && postDetail) {
    const post = posts.find((item) => item.id === decodeId(postDetail[1]));
    if (!post) return sendHtml(res, 404, renderError(ctx, url, 404, '文章不存在', '它可能已被删除。'), ctx);
    return sendHtml(res, 200, renderPostPage(post, ctx, url), ctx);
  }

  if (method === 'GET' && postEdit) {
    const user = currentUser(ctx);
    if (!user) return sendHtml(res, 401, renderError(ctx, url, 401, '请先登录', '登录后才能编辑文章。'), ctx);
    const post = posts.find((item) => item.id === decodeId(postEdit[1]));
    if (!post) return sendHtml(res, 404, renderError(ctx, url, 404, '文章不存在', '它可能已被删除。'), ctx);
    if (post.authorId !== user.id) return sendHtml(res, 403, renderError(ctx, url, 403, '无权编辑', '你只能编辑自己发布的文章。'), ctx);
    return sendHtml(res, 200, renderEditor(ctx, url, post), ctx);
  }

  if (method === 'POST' && postEdit) {
    const user = currentUser(ctx);
    if (!user) return sendHtml(res, 401, renderError(ctx, url, 401, '请先登录', '登录后才能编辑文章。'), ctx);
    const post = posts.find((item) => item.id === decodeId(postEdit[1]));
    if (!post) return sendHtml(res, 404, renderError(ctx, url, 404, '文章不存在', '它可能已被删除。'), ctx);
    if (post.authorId !== user.id) return sendHtml(res, 403, renderError(ctx, url, 403, '无权编辑', '你只能编辑自己发布的文章。'), ctx);

    const result = validatePost(body);
    if (result.errors.length) {
      return sendHtml(res, 400, renderEditor(ctx, url, post, result.errors, body), ctx);
    }
    post.title = result.title;
    post.content = result.content;
    post.updatedAt = new Date().toISOString();
    persistPosts();
    return redirect(res, `/posts/${encodeURIComponent(post.id)}?notice=updated`, ctx);
  }

  if (method === 'POST' && postDelete) {
    const user = currentUser(ctx);
    if (!user) return sendHtml(res, 401, renderError(ctx, url, 401, '请先登录', '登录后才能删除文章。'), ctx);
    const id = decodeId(postDelete[1]);
    const index = posts.findIndex((item) => item.id === id);
    if (index === -1) return sendHtml(res, 404, renderError(ctx, url, 404, '文章不存在', '它可能已被删除。'), ctx);
    if (posts[index].authorId !== user.id) return sendHtml(res, 403, renderError(ctx, url, 403, '无权删除', '你只能删除自己发布的文章。'), ctx);

    const deletedPostId = posts[index].id;
    posts.splice(index, 1);
    persistPosts();
    comments = comments.filter((item) => item.postId !== deletedPostId);
    likes = likes.filter((like) => like.postId !== deletedPostId);
    persistComments();
    persistLikes();
    return redirect(res, '/?notice=deleted', ctx);
  }

  return sendHtml(res, 404, renderError(ctx, url, 404, '页面不存在', '你访问的页面没有找到。'), ctx);
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((error) => {
    console.error('服务器错误：', error);
    if (!res.headersSent) {
      sendHtml(res, 500, renderError({}, null, 500, '服务器内部错误', '请稍后重试。'));
    } else {
      res.end();
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`墨页博客已启动：http://localhost:${PORT}`);
  if (HOST === '0.0.0.0') {
    console.log(`局域网访问：http://<本机IP>:${PORT}`);
  }
});

process.on('SIGINT', () => {
  server.close(() => process.exit(0));
});
