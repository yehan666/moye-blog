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
const FITNESS_FILE = path.join(DATA_DIR, 'fitness.json');
const HEALTH_ANALYSES_FILE = path.join(DATA_DIR, 'health-analyses.json');
const EXPORT_DIR = path.join(DATA_DIR, 'exports');
const SECRET_FILE = path.join(DATA_DIR, 'secret.key');
const CSS_FILE = path.join(ROOT_DIR, 'public', 'styles.css');
const JS_FILE = path.join(ROOT_DIR, 'public', 'app.js');
const CSS_VERSION = fs.statSync(CSS_FILE).mtimeMs;
const JS_VERSION = fs.statSync(JS_FILE).mtimeMs;

// PDF 导出：使用无头 Chromium（Puppeteer）渲染 HTML 后打印为 PDF
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
].filter(Boolean);

function findChromeExecutable() {
  for (const candidate of CHROME_CANDIDATES) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // 忽略探测失败，继续尝试下一个候选路径
    }
  }
  return null;
}

async function renderHtmlToPdf(html) {
  const puppeteer = require('puppeteer-core');
  const executablePath = findChromeExecutable();
  if (!executablePath) {
    throw new Error('未找到可用的 Chrome/Edge 浏览器，无法生成 PDF。');
  }
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu', '--force-color-profile=srgb'],
  });
  try {
    const page = await browser.newPage();
    try {
      await page.setContent(html, { waitUntil: 'load' });
      return await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' },
      });
    } finally {
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

// 零依赖读取项目根目录 .env（已被 .gitignore 忽略）；已存在的环境变量优先
function loadEnvFile() {
  const envFile = path.join(ROOT_DIR, '.env');
  let text;
  try {
    text = fs.readFileSync(envFile, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!key || Object.prototype.hasOwnProperty.call(process.env, key)) continue;
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}
loadEnvFile();

const SESSION_MAX_AGE = 1000 * 60 * 60 * 24 * 7;
const MAX_BODY_SIZE = 8 * 1024 * 1024;

// 图片识别（大模型）：密钥仅从环境变量读取，绝不写入代码或数据文件
const OCR_API_KEY = String(process.env.OCR_API_KEY || '').trim();
const OCR_MODEL = String(process.env.OCR_MODEL || 'glm-4.6v-flash');
const OCR_ENDPOINT = String(process.env.OCR_ENDPOINT || 'https://open.bigmodel.cn/api/paas/v4/chat/completions');
const OCR_PROVIDER = '智谱 BigModel';
const OCR_ENABLED = Boolean(OCR_API_KEY);
const OCR_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const OCR_MAX_FILES = 6;
const OCR_TIMEOUT_MS = 30000;

// AI 健康分析：优先使用免费医疗模型，未配置 OpenRouter 密钥时回退智谱免费模型
const OPENROUTER_API_KEY = String(process.env.OPENROUTER_API_KEY || '').trim();
const HEALTH_AI_PROVIDER = String(process.env.HEALTH_AI_PROVIDER || 'auto').trim().toLowerCase();
const HEALTH_AI_ZHIPU_MODEL = String(process.env.HEALTH_AI_ZHIPU_MODEL || 'glm-4.7-flash').trim();
const HEALTH_AI_ZHIPU_FALLBACK_MODEL = String(process.env.HEALTH_AI_ZHIPU_FALLBACK_MODEL || 'glm-4-flash-250414').trim();
const HEALTH_AI_OPENROUTER_MODEL = String(process.env.HEALTH_AI_OPENROUTER_MODEL || 'inclusionai/ling-3.0-flash-sante:free').trim();
const HEALTH_AI_TIMEOUT_MS = 30000;
const healthAnalysisCooldowns = new Map();

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(EXPORT_DIR, { recursive: true });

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

// 导出文件仅在生成后保留 10 分钟，供下载落地使用，随后自动清理
const EXPORT_TTL_MS = 10 * 60 * 1000;

function removeExportFile(file) {
  try {
    fs.unlinkSync(file);
  } catch {
    // 忽略清理失败，避免影响主流程
  }
}

// 清理所有过期导出文件（PDF 与元数据 JSON），启动与周期扫描时调用
function cleanExpiredExports() {
  const now = Date.now();
  let names = [];
  try {
    names = fs.readdirSync(EXPORT_DIR);
  } catch {
    return;
  }
  names.forEach((name) => {
    const file = path.join(EXPORT_DIR, name);
    try {
      if (now - fs.statSync(file).mtimeMs > EXPORT_TTL_MS) removeExportFile(file);
    } catch {
      // 忽略清理失败，避免影响主流程
    }
  });
}

// 精确清理：文件生成后按 TTL 定时删除 PDF 与元数据
function scheduleExportCleanup(id) {
  const timer = setTimeout(() => {
    removeExportFile(path.join(EXPORT_DIR, `${id}.pdf`));
    removeExportFile(path.join(EXPORT_DIR, `${id}.json`));
  }, EXPORT_TTL_MS);
  timer.unref();
}

cleanExpiredExports();
// 兜底扫描：服务重启后丢失的定时器由它清理，周期与 TTL 一致
setInterval(cleanExpiredExports, EXPORT_TTL_MS).unref();

let users = readJson(USERS_FILE, []);
let posts = readJson(POSTS_FILE, []);
let comments = readJson(COMMENTS_FILE, []);
let likes = readJson(LIKES_FILE, []);
let fitnessRecords = readJson(FITNESS_FILE, []);
let healthAnalyses = readJson(HEALTH_ANALYSES_FILE, []);

// 三类指标平行：体型分析（分类与评分）、身体参数（指数）、身体成分（质量与水分）
// range 为通用参考范围，仅供对照；normalMin/normalMax 用于画绿色正常范围虚线
// excellentMin/excellentMax 用于把指标标为优秀，应为正常范围的子集
const FITNESS_CATEGORIES = [
  { key: 'bodyType', label: '体型分析' },
  { key: 'parameters', label: '身体参数' },
  { key: 'composition', label: '身体成分' },
];

const BODY_TYPES = ['健壮', '强壮', '壮硕', '偏胖', '矫健', '匀称', '肥胖', '严重肥胖', '消瘦', '偏瘦', '虚胖', '严重虚胖'];

const FITNESS_METRICS = [
  // 身体参数
  { key: 'bodyFat', label: '体脂率', category: 'parameters', unit: '%', step: '0.1', range: '男 15–20% · 女 20–25%', normalMin: 15, normalMax: 25, excellentMin: 15, excellentMax: 20 },
  { key: 'visceralFat', label: '内脏脂肪', category: 'parameters', unit: '', step: '0.1', range: '1–9 正常 · 10–14 偏高 · ≥15 高', normalMin: 1, normalMax: 9, excellentMin: 1, excellentMax: 5 },
  { key: 'waistHipRatio', label: '腰臀脂肪比', category: 'parameters', unit: '', step: '0.01', range: '男 <0.90 · 女 <0.80', normalMin: 0, normalMax: 0.9, excellentMin: 0, excellentMax: 0.85 },
  { key: 'skeletalMuscle', label: '骨骼肌', category: 'parameters', unit: 'kg', step: '0.1', range: '' },
  { key: 'robustIndex', label: '健壮指数', category: 'parameters', unit: '', step: '0.1', range: '19.5–21.5', normalMin: 19.5, normalMax: 21.5, excellentMin: 20, excellentMax: 21.5 },
  { key: 'bmi', label: '身体质量指数（BMI）', category: 'parameters', unit: '', step: '0.1', range: '18.5–23.9 正常（中国标准）', normalMin: 18.5, normalMax: 23.9, excellentMin: 20, excellentMax: 23 },
  { key: 'calcium', label: '钙质', category: 'parameters', unit: 'kg', step: '0.01', range: '' },
  { key: 'basalMetabolism', label: '基础代谢', category: 'parameters', unit: 'kcal', step: '1', range: '女 1200–1500 · 男 1500–2000', normalMin: 1200, normalMax: 2000, excellentMin: 1500, excellentMax: 2000 },
  { key: 'totalEnergyExpenditure', label: '总能量消耗', category: 'parameters', unit: 'kcal', step: '1', range: '成人约 2000–3000', normalMin: 2000, normalMax: 3000, excellentMin: 2400, excellentMax: 3000 },
  { key: 'bodyAge', label: '身体年龄', category: 'parameters', unit: '', step: '0.1', range: '不高于实际年龄为佳' },
  // 体型分析
  { key: 'bodyScore', label: '身体评分', category: 'bodyType', unit: '', step: '0.1', range: '≥80 良好', normalMin: 80, normalMax: 100, axisMax: 100, excellentMin: 90, excellentMax: 100 },
  // 身体成分
  { key: 'weight', label: '体重', category: 'composition', unit: 'kg', step: '0.1', range: '' },
  { key: 'fatMass', label: '脂肪量', category: 'composition', unit: 'kg', step: '0.1', range: '' },
  { key: 'leanMass', label: '去脂体重', category: 'composition', unit: 'kg', step: '0.1', range: '' },
  { key: 'boneMass', label: '骨质', category: 'composition', unit: 'kg', step: '0.01', range: '' },
  { key: 'muscleMass', label: '肌肉量', category: 'composition', unit: 'kg', step: '0.1', range: '' },
  { key: 'protein', label: '蛋白质', category: 'composition', unit: 'kg', step: '0.1', range: '' },
  { key: 'bodyWater', label: '身体水分', category: 'composition', unit: 'kg', step: '0.1', range: '' },
];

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

function persistFitness() {
  writeJson(FITNESS_FILE, fitnessRecords);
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

function sendJson(res, status, payload, ctx = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...responseHeaders(ctx),
  });
  res.end(JSON.stringify(payload));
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
    // 未登录用户只能查看介绍首页，其余入口统一引导回首页
    redirect(res, '/', ctx);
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

// 解析测量时间：中文「YYYY年M月D日 HH:mm」、空格/T 分隔、ISO，兼容旧格式
function parseRecordedAtInput(raw) {
  const s = String(raw || '').trim();
  if (!s) return new Date();
  const cn = s.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日?\s*(\d{1,2}):(\d{2})$/);
  if (cn) {
    const d = new Date(Number(cn[1]), Number(cn[2]) - 1, Number(cn[3]), Number(cn[4]), Number(cn[5]));
    if (!Number.isNaN(d.getTime())) return d;
  }
  const plain = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{2}))?$/);
  if (plain) {
    const d = new Date(Number(plain[1]), Number(plain[2]) - 1, Number(plain[3]), Number(plain[4] || 0), Number(plain[5] || 0));
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date(s);
}

function validateFitness(body) {
  const errors = [];
  const rawTime = String(body.recordedAt || '').trim();
  const date = rawTime ? parseRecordedAtInput(rawTime) : new Date();
  if (Number.isNaN(date.getTime())) errors.push('测量时间不正确。');

  const metrics = {};
  let count = 0;
  for (const metric of FITNESS_METRICS) {
    const rawValue = String(body[metric.key] === undefined ? '' : body[metric.key]).trim();
    if (!rawValue) continue;
    const value = Number(rawValue);
    if (!Number.isFinite(value) || value < 0) {
      errors.push(`${metric.label} 需为有效数字。`);
      continue;
    }
    metrics[metric.key] = value;
    count += 1;
  }
  if (!count) errors.push('请至少填写一个健康指标。');

  const rawAge = String(body.physiologicalAge === undefined ? '' : body.physiologicalAge).trim();
  let physiologicalAge = null;
  if (rawAge) {
    const age = Number(rawAge);
    if (!Number.isFinite(age) || age <= 0) errors.push('生理年龄需为有效数字。');
    else physiologicalAge = age;
  }

  const bodyType = String(body.bodyType || '').trim();
  if (bodyType && !BODY_TYPES.includes(bodyType)) errors.push('体型分析选项无效。');

  return {
    recordedAt: Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString(),
    metrics,
    physiologicalAge,
    bodyType: bodyType || null,
    source: body.source === 'image' ? 'image' : 'manual',
    errors,
  };
}

// 全站统一时间格式：年、月、日、时、分（与健康页测量时间一致）
function formatDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// 保留别名，健康记录等既有调用继续可用
function formatFitnessDate(iso) {
  return formatDate(iso);
}

function hasDuplicateFitnessTime(userId, recordedAt, excludeId = null) {
  const key = formatFitnessDate(recordedAt);
  if (!key) return false;
  return fitnessRecords.some((record) =>
    record.userId === userId
    && record.id !== excludeId
    && formatFitnessDate(record.recordedAt) === key);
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
  profileUpdated: '个人信息已保存。',
  accountDeleted: '账号已注销，相关数据已永久删除。',
  created: '文章已发布。',
  updated: '文章已更新。',
  deleted: '文章已删除。',
  commented: '评论已发表。',
  commentDeleted: '评论已删除。',
  liked: '已点赞，感谢你的喜欢。',
  unliked: '已取消点赞。',
  fitnessCreated: '健身记录已保存。',
  fitnessUpdated: '健身记录已更新。',
  fitnessDeleted: '健身记录已删除。',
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
  const identityChip = user ? avatarImageHtml(user, initialFor(user.username)) : '';
  const accountMenu = user
    ? `<a class="user-chip ${user.avatar ? 'user-chip-avatar' : 'user-chip-initial'} ${active === 'settings' ? 'active' : ''}" href="/settings" title="设置：${escapeHtml(user.username)}" aria-label="设置">${identityChip}</a>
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
          ${user ? `<a class="${active === 'blog' ? 'active' : ''}" href="/blog">博客</a>` : ''}
          ${user ? `<a class="${active === 'fitness' ? 'active' : ''}" href="/fitness">健康</a>` : ''}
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

const OCR_FALLBACK_MODEL = String(process.env.OCR_FALLBACK_MODEL || 'glm-4v-flash');

// 用指定模型发起一次识别请求
async function callOcrModel(dataUrl, model) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OCR_TIMEOUT_MS);
  try {
    const response = await fetch(OCR_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${OCR_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        thinking: { type: 'disabled' },
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: '请先观察体型分析区域，判断当前高亮或选中的体型，并在输出第一行严格写成「选中体型：XXX」，只写选中的那一个，不要列出其他体型选项。然后请逐项输出身体参数与身体成分区域的每个指标，每项单独一行，格式「指标名称：数值（参考范围）状态」，不要把标签和数值拆成两行表格，尤其不要省略身体年龄和身体评分；其余可见文字按原有行序输出，保留小数点，不要翻译、不要总结、不要添加解释。如果图片上有日期或时间，请用「测量时间：YYYY-MM-DD HH:mm」单独输出一行。',
              },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          },
        ],
      }),
      signal: controller.signal,
    });

    const raw = await response.text();
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      return { error: `识别服务返回了无法解析的内容（HTTP ${response.status}）。`, status: response.status };
    }
    if (!response.ok) {
      const detail = payload && payload.error && payload.error.message ? String(payload.error.message) : '';
      return { error: `识别服务请求失败（HTTP ${response.status}）${detail ? `：${detail}` : '。'}`, status: response.status };
    }
    const text = payload && payload.choices && payload.choices[0] && payload.choices[0].message
      ? String(payload.choices[0].message.content || '').trim()
      : '';
    if (!text) return { error: '识别服务未返回文字，请换一张更清晰的图片。' };
    return { text: text.slice(0, 8000), model };
  } catch (error) {
    if (error && error.name === 'AbortError') {
      return { error: '识别超时，请稍后重试或手工填写。' };
    }
    return { error: '无法连接识别服务，请检查网络后重试或手工填写。' };
  } finally {
    clearTimeout(timer);
  }
}

function buildHealthAnalysisPrompt(record) {
  const metrics = FITNESS_METRICS.map((metric) => {
    const value = record.metrics && record.metrics[metric.key];
    if (value === undefined || value === null || value === '') return null;
    const number = Number(value);
    const text = Number.isFinite(number) ? formatNumber(number) : String(value);
    return `${metric.label}：${text}${metric.unit || ''}${metric.range ? `（参考：${metric.range}）` : ''}`;
  }).filter(Boolean);
  const data = [
    `测量时间：${formatFitnessDate(record.recordedAt)}`,
    record.bodyType ? `体型：${record.bodyType}` : '',
    record.physiologicalAge !== undefined && record.physiologicalAge !== null
      ? `生理年龄：${record.physiologicalAge}`
      : '',
    ...metrics,
  ].filter(Boolean).join('\n');

  return [
    {
      role: 'system',
      content: '你是健康数据分析助手，不是医生。只基于用户提供的数据做健康管理与趋势解读，不输出诊断、处方、用药、停药或治疗方案。语言用中文，语气克制、专业、易懂，明确说明结论仅供参考，不能替代医生判断。',
    },
    {
      role: 'user',
      content: `请分析以下单次身体成分记录，并按四个小标题输出：1. 数据概览；2. 值得关注的指标；3. 下次体检或就医时可以问医生的问题；4. 日常健康管理建议。每个小标题下不超过 3 条，总字数控制在 600 字以内。使用纯文本标题和短横线列表，不要使用 Markdown 标记（如 #、*、反引号）。不要提及个人身份信息，不要给出诊断或用药建议。\n\n${data}`,
    },
  ];
}

async function callHealthTextModel(messages, provider, modelOverride) {
  const isOpenRouter = provider === 'openrouter';
  const endpoint = isOpenRouter
    ? 'https://openrouter.ai/api/v1/chat/completions'
    : OCR_ENDPOINT;
  const apiKey = isOpenRouter ? OPENROUTER_API_KEY : OCR_API_KEY;
  const model = modelOverride || (isOpenRouter ? HEALTH_AI_OPENROUTER_MODEL : HEALTH_AI_ZHIPU_MODEL);
  if (!apiKey) return { error: isOpenRouter ? '未配置 OPENROUTER_API_KEY。' : '未配置 OCR_API_KEY。' };

  const headers = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
  if (isOpenRouter) {
    headers['HTTP-Referer'] = 'http://localhost:3000';
    headers['X-Title'] = '墨页健康分析';
  }
  const requestBody = {
    model,
    messages,
    temperature: 0.4,
    max_tokens: 900,
  };
  if (!isOpenRouter) requestBody.thinking = { type: 'disabled' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_AI_TIMEOUT_MS);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });
    const raw = await response.text();
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      return { error: `分析服务返回了无法解析的内容（HTTP ${response.status}）。` };
    }
    if (!response.ok) {
      const detail = payload && payload.error && payload.error.message
        ? String(payload.error.message)
        : '';
      return { error: `分析服务请求失败（HTTP ${response.status}）${detail ? `：${detail}` : '。'}` };
    }
    const text = payload && payload.choices && payload.choices[0] && payload.choices[0].message
      ? String(payload.choices[0].message.content || '').trim()
      : '';
    if (!text) return { error: '分析服务未返回内容，请稍后重试。' };
    return { text: text.slice(0, 4000), provider, model };
  } catch (error) {
    if (error && error.name === 'AbortError') return { error: '分析超时，请稍后重试。' };
    return { error: '无法连接分析服务，请检查网络后重试。' };
  } finally {
    clearTimeout(timer);
  }
}

async function analyzeFitnessRecord(record) {
  const messages = buildHealthAnalysisPrompt(record);
  const configured = HEALTH_AI_PROVIDER === 'openrouter' || HEALTH_AI_PROVIDER === 'zhipu'
    ? HEALTH_AI_PROVIDER
    : 'auto';
  const candidates = [];
  if (configured === 'auto' || configured === 'openrouter') {
    candidates.push({ provider: 'openrouter', model: HEALTH_AI_OPENROUTER_MODEL });
  }
  if (configured === 'auto' || configured === 'zhipu') {
    candidates.push({ provider: 'zhipu', model: HEALTH_AI_ZHIPU_MODEL });
    if (HEALTH_AI_ZHIPU_FALLBACK_MODEL && HEALTH_AI_ZHIPU_FALLBACK_MODEL !== HEALTH_AI_ZHIPU_MODEL) {
      candidates.push({ provider: 'zhipu', model: HEALTH_AI_ZHIPU_FALLBACK_MODEL });
    }
  }
  const failures = [];
  for (const candidate of candidates) {
    const key = candidate.provider === 'openrouter' ? OPENROUTER_API_KEY : OCR_API_KEY;
    if (!key) continue;
    const result = await callHealthTextModel(messages, candidate.provider, candidate.model);
    if (result.text) return result;
    failures.push(`${candidate.model}：${result.error}`);
  }
  if (!failures.length) {
    return { error: 'AI 健康分析尚未启用：请配置 OPENROUTER_API_KEY 或 OCR_API_KEY。' };
  }
  return { error: `AI 分析暂不可用：${failures.join('；')}` };
}

function persistHealthAnalyses() {
  writeJson(HEALTH_ANALYSES_FILE, healthAnalyses);
}

function fitnessAnalysisFingerprint(record) {
  const metrics = Object.keys(record.metrics || {}).sort().reduce((result, key) => {
    result[key] = record.metrics[key];
    return result;
  }, {});
  const payload = {
    recordedAt: record.recordedAt,
    bodyType: record.bodyType || '',
    physiologicalAge: record.physiologicalAge === undefined || record.physiologicalAge === null
      ? null
      : record.physiologicalAge,
    metrics,
  };
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function findHealthAnalysis(userId, recordId, fingerprint) {
  if (!Array.isArray(healthAnalyses)) healthAnalyses = [];
  return healthAnalyses.find((item) => item.userId === userId
    && item.recordId === recordId
    && item.fingerprint === fingerprint) || null;
}

function findHealthAnalysisForExport(userId, recordId, fingerprint) {
  const store = readJson(HEALTH_ANALYSES_FILE, healthAnalyses);
  if (!Array.isArray(store)) return null;
  const exact = store.find((item) => item.userId === userId
    && item.recordId === recordId
    && item.fingerprint === fingerprint);
  if (exact) return exact;
  return store
    .filter((item) => item.userId === userId && item.recordId === recordId)
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))[0] || null;
}

function saveHealthAnalysis(userId, recordId, fingerprint, result) {
  if (!Array.isArray(healthAnalyses)) healthAnalyses = [];
  healthAnalyses = healthAnalyses.filter((item) => !(item.userId === userId && item.recordId === recordId));
  healthAnalyses.push({
    userId,
    recordId,
    fingerprint,
    text: result.text,
    provider: result.provider,
    model: result.model,
    createdAt: new Date().toISOString(),
  });
  persistHealthAnalyses();
}

function removeHealthAnalysis(userId, recordId) {
  if (!Array.isArray(healthAnalyses)) healthAnalyses = [];
  const next = healthAnalyses.filter((item) => !(item.userId === userId && item.recordId === recordId));
  if (next.length !== healthAnalyses.length) {
    healthAnalyses = next;
    persistHealthAnalyses();
  }
}

// 调用大模型识别图片文字。主模型失败（含限流）时自动切换到备选免费模型重试一次。
async function recognizeImageWithModel(dataUrl) {
  const match = String(dataUrl || '').match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return { error: '仅支持 PNG、JPG、WebP 或 GIF 图片。' };
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length) {
    return { error: '图片内容为空。' };
  }
  if (buffer.length > OCR_MAX_IMAGE_BYTES) {
    return { error: '图片不能超过 4MB，请压缩后重试。' };
  }

  const primary = await callOcrModel(dataUrl, OCR_MODEL);
  if (!primary.error) return primary;

  // 仅在网络/解析/内容为空之外的失败、或限流时尝试备选模型
  const retryable = primary.status === 429 || (primary.status && primary.status >= 500);
  if (retryable && OCR_FALLBACK_MODEL && OCR_FALLBACK_MODEL !== OCR_MODEL) {
    const fallback = await callOcrModel(dataUrl, OCR_FALLBACK_MODEL);
    if (!fallback.error) return fallback;
    return { error: `${primary.error} 已尝试备选模型但仍失败，请稍后再试。` };
  }
  return primary;
}

function formatNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return Number.isInteger(number) ? String(number) : String(Number(number.toFixed(2)));
}

function fitnessRecordsForUser(userId) {
  return fitnessRecords
    .filter((record) => record.userId === userId)
    .sort((a, b) => new Date(a.recordedAt) - new Date(b.recordedAt));
}

function findFitnessRecord(userId, id) {
  return fitnessRecords.find((record) => record.userId === userId && record.id === id);
}

function fitnessValuesFromRecord(record) {
  const values = { recordedAt: formatFitnessDate(record.recordedAt) };
  if (record.physiologicalAge !== undefined && record.physiologicalAge !== null) {
    values.physiologicalAge = record.physiologicalAge;
  }
  if (record.bodyType) values.bodyType = record.bodyType;
  for (const metric of FITNESS_METRICS) {
    if (record.metrics && record.metrics[metric.key] !== undefined) {
      values[metric.key] = record.metrics[metric.key];
    }
  }
  return values;
}

function fitnessMetricStatus(metric, value, record) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  if (metric.key === 'bodyAge') {
    const age = record ? Number(record.physiologicalAge) : NaN;
    if (!Number.isFinite(age) || age <= 0) return '';
    if (number < age) return 'excellent';
    if (number === age) return 'normal';
    return 'abnormal';
  }
  if (Number.isFinite(metric.excellentMin) && Number.isFinite(metric.excellentMax)
    && number >= metric.excellentMin && number <= metric.excellentMax) return 'excellent';
  if (!Number.isFinite(metric.normalMin) || !Number.isFinite(metric.normalMax)) return '';
  return number >= metric.normalMin && number <= metric.normalMax ? 'normal' : 'abnormal';
}

function buildFitnessChartSeries(records, metric, options = {}) {
  const isExport = options.variant === 'export';
  const points = records
    .map((record) => ({ value: Number(record.metrics[metric.key]), at: record.recordedAt }))
    .filter((point) => Number.isFinite(point.value));

  // 页面图表需在每个点上方标数值、横轴标日期，按点数动态拉宽避免拥挤；
  // PDF 导出沿用固定的紧凑尺寸，保证 A4 双列排版不受影响。
  const minStep = 38;
  const plotLeft = isExport ? 40 : 40;
  const plotRightPad = isExport ? 22 : 12;
  const plotTop = isExport ? 18 : 30;
  const plotBottomPad = isExport ? 22 : 32;
  const height = isExport ? 108 : 152;
  const width = isExport
    ? 320
    : Math.max(280, plotLeft + plotRightPad + Math.max(0, points.length - 1) * minStep);
  const plotRight = width - plotRightPad;
  const plotBottom = height - plotBottomPad;
  const plotWidth = plotRight - plotLeft;
  const plotHeight = plotBottom - plotTop;
  const hasNormal = Number.isFinite(metric.normalMin) && Number.isFinite(metric.normalMax);

  const base = { width, height, plotLeft, plotRight, plotTop, plotBottom, plotWidth, plotHeight, hasNormal };
  if (!points.length) return { ...base, points: [], coords: [], min: 0, max: 1, span: 1 };

  const values = points.map((point) => point.value);
  let rawMin = Math.min(...values);
  let rawMax = Math.max(...values);
  // 把正常范围纳入纵轴刻度，确保绿色虚线始终可见
  if (hasNormal) {
    rawMin = Math.min(rawMin, metric.normalMin);
    rawMax = Math.max(rawMax, metric.normalMax);
  }
  const pad = Math.max((rawMax - rawMin) * 0.12, Math.abs(rawMax) * 0.02, 0.5);
  const min = rawMin - pad;
  const max = Number.isFinite(metric.axisMax) ? Math.min(rawMax + pad, metric.axisMax) : rawMax + pad;
  const span = max - min || 1;
  const xAt = (index) => points.length === 1
    ? (plotLeft + plotRight) / 2
    : plotLeft + (index / (points.length - 1)) * plotWidth;
  const yAt = (value) => plotBottom - ((value - min) / span) * plotHeight;
  const coords = points.map((point, index) => ({
    ...point,
    x: xAt(index),
    y: yAt(point.value),
  }));

  return { ...base, points, coords, min, max, span };
}

function fitnessChartSvg(records, metric) {
  const series = buildFitnessChartSeries(records, metric);
  const {
    points, coords, width, height, plotLeft, plotRight, plotBottom, plotWidth, plotHeight,
    hasNormal, min, span,
  } = series;
  if (!points.length) return '<div class="fitness-empty">暂无数据</div>';

  const yAt = (value) => plotBottom - ((value - min) / span) * plotHeight;

  // 正常范围：浅绿底带 + 上下两条绿色虚线
  const normalBand = hasNormal
    ? `<rect x="${plotLeft}" y="${yAt(metric.normalMax).toFixed(1)}" width="${plotWidth}" height="${Math.max(0, yAt(metric.normalMin) - yAt(metric.normalMax)).toFixed(1)}" fill="#3fae6b" fill-opacity="0.07"></rect>`
    : '';
  const normalLines = hasNormal
    ? [metric.normalMin, metric.normalMax].map((value) => {
        const y = yAt(value).toFixed(1);
        return `<line x1="${plotLeft}" y1="${y}" x2="${plotRight}" y2="${y}" stroke="#3fae6b" stroke-width="1.5" stroke-dasharray="6 4"></line>`;
      }).join('')
    : '';

  // 只有一个数据时画一条横线，多个数据时画折线
  const line = points.length === 1
    ? `<line x1="${plotLeft}" y1="${coords[0].y.toFixed(1)}" x2="${plotRight}" y2="${coords[0].y.toFixed(1)}" stroke="#00aeec" stroke-width="2" stroke-linecap="round"></line>`
    : `<polyline points="${coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')}" fill="none" stroke="#00aeec" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></polyline>`;

  // 纵轴：三条水平网格线 + 数值刻度
  const axisTicks = [0, 0.5, 1].map((ratio) => {
    const value = min + span * ratio;
    const y = yAt(value);
    return `<line x1="${plotLeft}" y1="${y.toFixed(1)}" x2="${plotRight}" y2="${y.toFixed(1)}" stroke="#ded8cb" stroke-width="1" stroke-dasharray="3 4"></line>
      <text x="${plotLeft - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#778284">${escapeHtml(formatNumber(value))}</text>`;
  }).join('');

  // 数据点：放大圆点并在其上方常驻显示数值；悬浮仍显示完整时间
  const measureText = (text) => [...text].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 255 ? 13 : 7.2), 0);
  const dots = coords.map((c, index) => {
    const dateText = formatFitnessDate(c.at);
    const valueText = `${formatNumber(c.value)}${metric.unit || ''}`;
    // 标题已显示单位，节点上只标数值，避免标签过长相互遮挡
    const labelText = formatNumber(c.value);
    const labelAnchor = index === 0 ? 'start' : (index === coords.length - 1 ? 'end' : 'middle');
    const labelX = index === 0 ? c.x - 3 : (index === coords.length - 1 ? c.x + 3 : c.x);
    const boxW = Math.min(width - 8, Math.max(measureText(dateText), measureText(valueText) + 34) + 18);
    const boxH = 34;
    const boxX = Math.max(4, Math.min(width - 4 - boxW, c.x - boxW / 2));
    const boxY = c.y > boxH + 14 ? c.y - boxH - 8 : c.y + 10;
    return `<g class="fitness-point" tabindex="0">
      <circle class="fitness-hit" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="13"></circle>
      <circle class="fitness-dot" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="5.2"></circle>
      <text class="fitness-value" x="${labelX.toFixed(1)}" y="${(c.y - 10).toFixed(1)}" text-anchor="${labelAnchor}" font-size="9" fill="#15534f" stroke="#fff" stroke-width="2" paint-order="stroke">${escapeHtml(labelText)}</text>
      <g class="fitness-tooltip" transform="translate(${boxX.toFixed(1)},${boxY.toFixed(1)})">
        <rect width="${boxW.toFixed(1)}" height="${boxH}" rx="6" fill="rgba(24,32,40,0.92)"></rect>
        <text x="9" y="14" font-size="12" fill="#e8eef2">${escapeHtml(dateText)}</text>
        <text x="9" y="28" font-size="13" font-weight="700" fill="#7fe0b0">${escapeHtml(valueText)}</text>
      </g>
    </g>`;
  }).join('');

  // 横轴：每个数据点都标注日期；同一天的多次记录附加具体时间以区分
  const axisDate = (iso, index) => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const day = `${date.getMonth() + 1}/${date.getDate()}`;
    if (index === 0) return day;
    const prev = new Date(coords[index - 1].at);
    if (prev.getFullYear() === date.getFullYear() && prev.getMonth() === date.getMonth()
      && prev.getDate() === date.getDate()) {
      return `${day} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    }
    return day;
  };
  const axisLabels = coords.map((c, index) => {
    const anchor = index === 0 ? 'start' : (index === coords.length - 1 ? 'end' : 'middle');
    const x = index === 0 ? c.x - 3 : (index === coords.length - 1 ? c.x + 3 : c.x);
    return `<text x="${x.toFixed(1)}" y="${height - 9}" text-anchor="${anchor}" font-size="9" fill="#5c6a6d">${escapeHtml(axisDate(c.at, index))}</text>`;
  }).join('');

  // 点数多时 SVG 保持固有宽度，由容器横向滚动，避免标签被压缩重叠
  return `<div class="fitness-chart-scroll"><svg class="fitness-chart-svg" style="width:max(100%, ${width}px); max-width:${Math.max(width, 420)}px; margin:0 auto" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(metric.label)}趋势图，单位${escapeHtml(metric.unit || '无')}">
    ${normalBand}
    ${axisTicks}
    <line x1="${plotLeft}" y1="${plotBottom}" x2="${plotRight}" y2="${plotBottom}" stroke="#ded8cb" stroke-width="1"></line>
    ${normalLines}
    ${line}
    ${dots}
    ${axisLabels}
  </svg></div>`;
}

function fitnessExportData(ctx) {
  const user = currentUser(ctx);
  if (!user) return null;
  const records = fitnessRecordsForUser(user.id);
  const metrics = FITNESS_METRICS.map((metric) => ({
    key: metric.key,
    label: metric.label,
    category: metric.category,
    unit: metric.unit || '',
    step: metric.step || '1',
    range: metric.range || '',
    normalMin: Number.isFinite(metric.normalMin) ? metric.normalMin : null,
    normalMax: Number.isFinite(metric.normalMax) ? metric.normalMax : null,
    axisMax: Number.isFinite(metric.axisMax) ? metric.axisMax : null,
  }));
  const series = {};
  for (const metric of FITNESS_METRICS) {
    const chart = buildFitnessChartSeries(records, metric, { variant: 'export' });
    series[metric.key] = chart.points.length
      ? {
          width: chart.width,
          height: chart.height,
          plotLeft: chart.plotLeft,
          plotRight: chart.plotRight,
          plotTop: chart.plotTop,
          plotBottom: chart.plotBottom,
          plotWidth: chart.plotWidth,
          plotHeight: chart.plotHeight,
          min: chart.min,
          max: chart.max,
          span: chart.span,
          hasNormal: chart.hasNormal,
          points: chart.points.map((point, index) => ({
            at: point.at,
            value: point.value,
            x: chart.coords[index].x,
            y: chart.coords[index].y,
          })),
        }
      : null;
  }
  return {
    generatedAt: new Date().toISOString(),
    categories: FITNESS_CATEGORIES.map((category) => ({ key: category.key, label: category.label })),
    metrics,
    series,
    records: records.map((record) => {
      const cached = findHealthAnalysisForExport(user.id, record.id, fitnessAnalysisFingerprint(record));
      return {
        id: record.id,
        recordedAt: record.recordedAt,
        bodyType: record.bodyType || '',
        source: record.source || 'manual',
        physiologicalAge: record.physiologicalAge === undefined || record.physiologicalAge === null
          ? null
          : record.physiologicalAge,
        metrics: record.metrics || {},
        analysis: cached
          ? {
              text: cached.text,
              model: cached.model,
              provider: cached.provider,
              createdAt: cached.createdAt,
            }
          : null,
      };
    }),
  };
}

function formatExportMetricValue(value, metric) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  const step = String((metric && metric.step) || '1');
  const decimals = step.includes('.') ? step.split('.')[1].length : 0;
  const text = number.toFixed(decimals).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
  return `${text}${(metric && metric.unit) || ''}`;
}

// 导出用静态趋势图：与页面 SVG 同源，但去掉悬浮提示等交互元素
function exportChartSvg(series, metric) {
  const { width, height, plotLeft, plotRight, plotBottom, plotWidth, plotHeight, hasNormal, min, span, points } = series;
  const yAt = (value) => plotBottom - ((value - min) / span) * plotHeight;
  // 刻度数值最多保留一位小数，避免出现 80.96 这类冗长刻度
  const tickText = (value) => {
    const rounded = Math.round(value * 10) / 10;
    return escapeHtml(Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1));
  };

  const normalBand = hasNormal
    ? `<rect x="${plotLeft}" y="${yAt(metric.normalMax).toFixed(1)}" width="${plotWidth}" height="${Math.max(0, yAt(metric.normalMin) - yAt(metric.normalMax)).toFixed(1)}" fill="#3fae6b" fill-opacity="0.08"></rect>`
    : '';
  const normalLines = hasNormal
    ? [metric.normalMin, metric.normalMax].map((value) => {
        const y = yAt(value).toFixed(1);
        return `<line x1="${plotLeft}" y1="${y}" x2="${plotRight}" y2="${y}" stroke="#3fae6b" stroke-width="1.5" stroke-dasharray="6 4"></line>`;
      }).join('')
    : '';
  const line = points.length === 1
    ? `<line x1="${plotLeft}" y1="${points[0].y.toFixed(1)}" x2="${plotRight}" y2="${points[0].y.toFixed(1)}" stroke="#00aeec" stroke-width="2" stroke-linecap="round"></line>`
    : `<polyline points="${points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}" fill="none" stroke="#00aeec" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></polyline>`;
  // 与页面图表一致：放大圆点并在每个点上方常驻显示数值（标题已带单位）
  const dots = points.map((p, index) => {
    const anchor = index === 0 ? 'start' : (index === points.length - 1 ? 'end' : 'middle');
    const labelX = index === 0 ? p.x - 2 : (index === points.length - 1 ? p.x + 2 : p.x);
    return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.2" fill="#00aeec" stroke="#fff" stroke-width="1.2"></circle>
      <text x="${labelX.toFixed(1)}" y="${(p.y - 8).toFixed(1)}" text-anchor="${anchor}" font-size="9" fill="#15534f" stroke="#fff" stroke-width="2" paint-order="stroke">${escapeHtml(formatNumber(p.value))}</text>`;
  }).join('');
  const axisTicks = [0, 0.5, 1].map((ratio) => {
    const value = min + span * ratio;
    const y = yAt(value);
    return `<line x1="${plotLeft}" y1="${y.toFixed(1)}" x2="${plotRight}" y2="${y.toFixed(1)}" stroke="#ded8cb" stroke-width="1" stroke-dasharray="3 4"></line>
      <text x="${plotLeft - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="11" fill="#5c6a6d">${tickText(value)}</text>`;
  }).join('');
  // 横轴：每个数据点都标注日期，同一天多次记录附加时间区分，首尾向内对齐
  const axisDate = (iso, index) => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const day = `${date.getMonth() + 1}/${date.getDate()}`;
    if (index === 0) return day;
    const prev = new Date(points[index - 1].at);
    if (prev.getFullYear() === date.getFullYear() && prev.getMonth() === date.getMonth()
      && prev.getDate() === date.getDate()) {
      return `${day} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    }
    return day;
  };
  const axisLabels = points.map((p, index) => {
    const anchor = index === 0 ? 'start' : (index === points.length - 1 ? 'end' : 'middle');
    const x = index === 0 ? p.x - 2 : (index === points.length - 1 ? p.x + 2 : p.x);
    return `<text x="${x.toFixed(1)}" y="${height - 4}" text-anchor="${anchor}" font-size="9" fill="#5c6a6d">${escapeHtml(axisDate(p.at, index))}</text>`;
  }).join('');

  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(metric.label)}趋势图">
    ${normalBand}
    ${axisTicks}
    <line x1="${plotLeft}" y1="${plotBottom}" x2="${plotRight}" y2="${plotBottom}" stroke="#ded8cb" stroke-width="1"></line>
    ${normalLines}
    ${line}
    ${dots}
    ${axisLabels}
  </svg>`;
}

const FITNESS_REPORT_CSS = `
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #1d2b2f; }
  body { font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .fitness-export-header { margin-bottom: 18px; padding-bottom: 12px; border-bottom: 1px solid #c9d2d0; }
  .fitness-export-header h1 { margin: 0 0 6px; font-size: 22px; }
  .fitness-export-header p { margin: 0; color: #667578; font-size: 11px; }
  .fitness-export-section { margin-bottom: 20px; }
  .fitness-export-section > h2 { margin: 0 0 10px; font-size: 16px; }
  .fitness-export-intro { display: flex; align-items: baseline; gap: 8px; margin-bottom: 8px; padding: 6px 8px; border-radius: 6px; background: #f2f7f5; font-size: 11px; }
  .fitness-export-intro-label { color: #667578; }
  .fitness-export-group { margin-bottom: 12px; }
  .fitness-export-group > h3 { margin: 0 0 6px; font-size: 13px; color: #15534f; }
  .fitness-export-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  /* 单图分组沿用同一两列网格，卡片自然占第一列，宽度与其他分组左列一致 */
  .fitness-export-chart { padding: 8px; border: 1px solid #d7dedc; border-radius: 8px; break-inside: avoid; }
  .fitness-export-chart h4 { margin: 0 0 4px; font-size: 12px; }
  .fitness-export-range { margin: 0 0 4px; color: #667578; font-size: 9px; }
  .fitness-export-chart svg { display: block; width: 100%; height: auto; }
  .fitness-export-record { padding: 8px 0; border-bottom: 1px solid #e4e9e7; break-inside: avoid; }
  .fitness-export-record-head { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 6px; font-size: 11px; }
  .fitness-export-record-head span { color: #667578; }
  .fitness-export-chips { display: flex; flex-wrap: wrap; gap: 4px; }
  .fitness-export-chip { padding: 2px 6px; border: 1px solid #d7dedc; border-radius: 999px; font-size: 9px; }
  .fitness-export-analysis { margin-top: 6px; padding: 8px; border-radius: 6px; background: #f2f7f5; break-inside: avoid; }
  .fitness-export-analysis h5 { margin: 0 0 4px; color: #15534f; font-size: 10px; }
  .fitness-export-analysis-meta { margin: 0 0 4px; color: #667578; font-size: 8px; }
  .fitness-export-analysis-text { margin: 0; font-size: 9px; line-height: 1.6; white-space: pre-wrap; }
  .fitness-export-footer { margin-top: 18px; padding-top: 8px; border-top: 1px solid #c9d2d0; color: #667578; font-size: 9px; text-align: center; }
`;

function renderFitnessReportHtml(data, options) {
  const generatedAt = formatFitnessDate(data.generatedAt);
  let from = -Infinity;
  let to = Infinity;
  let rangeLabel = '全部记录';
  if (options.range === '30d') {
    from = Date.now() - 30 * 24 * 60 * 60 * 1000;
    to = Date.now();
    rangeLabel = '最近 30 天';
  } else if (options.range === 'custom') {
    if (options.start) from = new Date(`${options.start}T00:00:00`).getTime();
    if (options.end) to = new Date(`${options.end}T23:59:59`).getTime();
    rangeLabel = `${options.start || '最早'} 至 ${options.end || '最新'}`;
  }
  const recordsInOrder = data.records.filter((record) => {
    const time = new Date(record.recordedAt).getTime();
    return Number.isFinite(time) && time >= from && time <= to;
  });
  // 与健康页面「记录列表」一致：最新记录在前
  const records = recordsInOrder.slice().reverse();

  const sections = [];
  if (options.scope !== 'records') {
    const groups = data.categories.map((category) => ({
      title: category.label,
      items: data.metrics
        .filter((metric) => metric.category === category.key && data.series[metric.key])
        .map((metric) => ({ metric, series: data.series[metric.key] })),
    })).filter((group) => group.items.length);
    if (groups.length) {
      const latest = records.length ? records[0].bodyType : '';
      sections.push({ type: 'charts', title: '指标趋势', groups, latestBodyType: latest || '未记录' });
    }
  }
  if (options.scope !== 'charts') {
    sections.push({ type: 'records', title: '记录列表', records });
  }

  const sectionHtml = sections.map((section) => {
    let body = '';
    if (section.type === 'charts') {
      body += section.latestBodyType
        ? `<div class="fitness-export-intro"><span class="fitness-export-intro-label">最近体型：</span><strong>${escapeHtml(section.latestBodyType)}</strong></div>`
        : '';
      body += section.groups.map((group) => `
        <div class="fitness-export-group">
          <h3>${escapeHtml(group.title)}</h3>
          <div class="fitness-export-grid">
            ${group.items.map((item) => `
              <div class="fitness-export-chart">
                <h4>${escapeHtml(item.metric.label)}${item.metric.unit ? `（${escapeHtml(item.metric.unit)}）` : ''}</h4>
                ${item.metric.range ? `<p class="fitness-export-range">正常参考：${escapeHtml(item.metric.range)}</p>` : ''}
                ${exportChartSvg(item.series, item.metric)}
              </div>`).join('')}
          </div>
        </div>`).join('');
    } else {
      body += section.records.length
        ? section.records.map((record) => {
            const meta = [`来源：${record.source === 'image' ? '图片识别' : '手工录入'}`];
            if (record.bodyType) meta.push(`体型：${escapeHtml(record.bodyType)}`);
            const chips = data.metrics
              .filter((metric) => {
                const value = record.metrics && record.metrics[metric.key];
                return value !== undefined && value !== null && value !== '';
              })
              .map((metric) => `<span class="fitness-export-chip">${escapeHtml(metric.label)} ${escapeHtml(formatExportMetricValue(record.metrics[metric.key], metric))}</span>`)
              .join('');
            const analysis = record.analysis && record.analysis.text
              ? `<div class="fitness-export-analysis">
                  <h5>AI 健康分析</h5>
                  ${record.analysis.model || record.analysis.createdAt
                    ? `<p class="fitness-export-analysis-meta">${[
                        record.analysis.model ? `模型：${escapeHtml(record.analysis.model)}` : '',
                        record.analysis.createdAt ? `生成时间：${escapeHtml(formatFitnessDate(record.analysis.createdAt))}` : '',
                      ].filter(Boolean).join(' · ')}</p>`
                    : ''}
                  <p class="fitness-export-analysis-text">${escapeHtml(record.analysis.text)}</p>
                </div>`
              : '';
            return `<article class="fitness-export-record">
              <div class="fitness-export-record-head"><strong>${escapeHtml(formatFitnessDate(record.recordedAt))}</strong><span>${meta.join(' · ')}</span></div>
              <div class="fitness-export-chips">${chips || '<span class="fitness-export-chip">无指标数据</span>'}</div>
              ${analysis}
            </article>`;
          }).join('')
        : '<p>当前时间范围内没有记录。</p>';
    }
    return `<section class="fitness-export-section"><h2>${escapeHtml(section.title)}</h2>${body}</section>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(data.title || '健康记录导出')}</title>
  <style>${FITNESS_REPORT_CSS}</style>
</head>
<body>
  <header class="fitness-export-header">
    <h1>${escapeHtml(data.title || '健康记录导出')}</h1>
    <p>导出时间：${escapeHtml(generatedAt)} · 时间范围：${escapeHtml(rangeLabel)} · 记录数：${records.length}</p>
  </header>
  ${sectionHtml}
  <footer class="fitness-export-footer">墨页 · 健康记录导出</footer>
</body>
</html>`;
}

function fitnessPanelPieces(ctx, url, values = {}, editing = null, errors = []) {
  const user = currentUser(ctx);
  const duplicateTime = errors.some((error) => error.includes('测量时间已存在'));
  const records = fitnessRecordsForUser(user.id);
  const recordedAt = values.recordedAt !== undefined ? values.recordedAt : formatFitnessDate(new Date());
  const physiologicalAge = values.physiologicalAge === undefined || values.physiologicalAge === null
    ? ''
    : values.physiologicalAge;

  const fieldGroups = FITNESS_CATEGORIES.map((category) => {
    if (category.key === 'bodyType') {
      const selected = values.bodyType || '';
      const options = ['<option value="">未选择</option>']
        .concat(BODY_TYPES.map((type) => `<option value="${escapeHtml(type)}"${selected === type ? ' selected' : ''}>${escapeHtml(type)}</option>`))
        .join('');
      const categoryMetrics = FITNESS_METRICS.filter((metric) => metric.category === category.key);
      const items = categoryMetrics.map((metric) => `
        <label class="field fitness-field">
          <span class="fitness-field-head">
            <span class="fitness-field-name">${escapeHtml(metric.label)}${metric.unit ? ` <small>${escapeHtml(metric.unit)}</small>` : ''}</span>
            ${metric.range ? `<span class="fitness-range">正常：${escapeHtml(metric.range)}</span>` : ''}
          </span>
          <input name="${metric.key}" type="number" step="${metric.step}" min="0" placeholder="可选" value="${values[metric.key] !== undefined ? escapeHtml(values[metric.key]) : ''}">
        </label>`).join('');
      const hasValues = Boolean(selected) || categoryMetrics.some((metric) => values[metric.key] !== undefined && values[metric.key] !== '');
      return `<details class="fitness-field-group fitness-collapsible" data-fitness-collapse${hasValues ? ' open' : ''}>
        <summary class="fitness-group-title">${escapeHtml(category.label)}</summary>
        <div class="fitness-inline-fields">
          <label class="field fitness-field">
            <span class="fitness-field-head"><span class="fitness-field-name">当前体型</span></span>
            <select name="bodyType" data-fitness-body-type>${options}</select>
          </label>
          ${items}
        </div>
      </details>`;
    }
    const categoryMetrics = FITNESS_METRICS.filter((metric) => metric.category === category.key);
    const items = categoryMetrics.map((metric) => `
      <label class="field fitness-field">
        <span class="fitness-field-head">
          <span class="fitness-field-name">${escapeHtml(metric.label)}${metric.unit ? ` <small>${escapeHtml(metric.unit)}</small>` : ''}</span>
          ${metric.range ? `<span class="fitness-range">正常：${escapeHtml(metric.range)}</span>` : ''}
        </span>
        <input name="${metric.key}" type="number" step="${metric.step}" min="0" placeholder="可选" value="${values[metric.key] !== undefined ? escapeHtml(values[metric.key]) : ''}">
      </label>`).join('');
    const hasValues = categoryMetrics.some((metric) => values[metric.key] !== undefined && values[metric.key] !== '');
    return `<details class="fitness-field-group fitness-collapsible" data-fitness-collapse${hasValues ? ' open' : ''}>
      <summary class="fitness-group-title">${escapeHtml(category.label)}</summary>
      <div class="fitness-fields">${items}</div>
    </details>`;
  }).join('');

  const chartGroups = FITNESS_CATEGORIES.map((category) => {
    if (category.key === 'bodyType') {
      const latest = records.length ? records[records.length - 1].bodyType : null;
      const items = FITNESS_METRICS.filter((metric) => metric.category === category.key).map((metric) => `
        <div class="fitness-chart">
          <div class="fitness-chart-head"><strong>${escapeHtml(metric.label)}</strong><span class="fitness-chart-unit">${escapeHtml(metric.unit || '')}</span></div>
          ${metric.range ? `<div class="fitness-chart-range-note">正常参考：${escapeHtml(metric.range)}</div>` : ''}
          ${fitnessChartSvg(records, metric)}
        </div>`).join('');
      return `<details class="fitness-chart-group fitness-collapsible" data-fitness-collapse>
        <summary class="fitness-group-title">${escapeHtml(category.label)}</summary>
        <div class="fitness-bodytype-card">
          <span>最近体型</span>
          <strong>${latest ? escapeHtml(latest) : '未记录'}</strong>
        </div>
        ${items ? `<div class="fitness-chart-grid">${items}</div>` : ''}
      </details>`;
    }
    const items = FITNESS_METRICS.filter((metric) => metric.category === category.key).map((metric) => `
      <div class="fitness-chart">
        <div class="fitness-chart-head"><strong>${escapeHtml(metric.label)}</strong><span class="fitness-chart-unit">${escapeHtml(metric.unit || '')}</span></div>
        ${metric.range ? `<div class="fitness-chart-range-note">正常参考：${escapeHtml(metric.range)}</div>` : ''}
        ${fitnessChartSvg(records, metric)}
      </div>`).join('');
    return `<details class="fitness-chart-group fitness-collapsible" data-fitness-collapse>
      <summary class="fitness-group-title">${escapeHtml(category.label)}</summary>
      <div class="fitness-chart-grid fitness-chart-grid-stacked">${items}</div>
    </details>`;
  }).join('');

  const history = records.slice().reverse().map((record) => {
    const items = FITNESS_METRICS
      .filter((metric) => record.metrics && record.metrics[metric.key] !== undefined && record.metrics[metric.key] !== '')
      .map((metric) => ({
        metric,
        label: metric.label,
        value: record.metrics[metric.key],
        text: `${formatNumber(record.metrics[metric.key])}${metric.unit || ''}`,
      }));
    const chips = items.map((item) => {
      const status = fitnessMetricStatus(item.metric, item.value, record);
      const statusClass = status ? ` is-${status}` : '';
      return `<span class="fitness-record-chip${statusClass}"><em>${escapeHtml(item.label)}</em>${escapeHtml(item.text)}</span>`;
    }).join('');
    const bodyTypeChip = record.bodyType
      ? `<span class="fitness-record-chip fitness-record-chip-type"><em>体型</em>${escapeHtml(record.bodyType)}</span>`
      : '';
    const more = '<button type="button" class="fitness-record-more" aria-expanded="false" hidden></button>';
    const recorded = new Date(record.recordedAt);
    const dayText = Number.isNaN(recorded.getTime())
      ? formatFitnessDate(record.recordedAt)
      : `${recorded.getMonth() + 1}月${recorded.getDate()}日`;
    const subText = Number.isNaN(recorded.getTime())
      ? ''
      : `${recorded.getFullYear()} · ${String(recorded.getHours()).padStart(2, '0')}:${String(recorded.getMinutes()).padStart(2, '0')}`;
    const recordId = encodeURIComponent(record.id);
    return `<li class="fitness-record">
      <time class="fitness-record-date" datetime="${escapeHtml(record.recordedAt)}">
        <span class="fitness-record-day">${escapeHtml(dayText)}</span>
        <span class="fitness-record-sub">${escapeHtml(subText)}</span>
      </time>
      <div class="fitness-record-body">
        <div class="fitness-record-chips">${bodyTypeChip}${chips}${more}</div>
      </div>
      <div class="fitness-record-actions">
        <button type="button" class="fitness-record-action" data-fitness-analysis data-record-id="${recordId}" data-recorded-at="${escapeHtml(formatFitnessDate(record.recordedAt))}">AI健康分析</button>
        <a class="fitness-record-action" href="/fitness/records/${recordId}/edit#record-form">编辑</a>
        <form method="post" action="/fitness/records/${recordId}/delete" data-delete-record-form>
          ${csrfInput(ctx)}
          <button class="fitness-record-action fitness-record-action-danger" type="submit">删除</button>
        </form>
      </div>
    </li>`;
  }).join('');

  const defaultReturnTo = url && url.pathname && /^\/posts(?:\/new|\/[a-zA-Z0-9-]+\/edit)$|^\/fitness$/.test(url.pathname)
    ? url.pathname
    : '/posts/new';
  const returnTo = editing ? '/fitness' : defaultReturnTo;

  const head = `<div class="fitness-head">
      <span class="eyebrow">FITNESS</span>
      <h2>健身记录</h2>
      <p>记录身体数据，查看每项指标随时间的变化。</p>
    </div>`;

  const ocrNotice = OCR_ENABLED
    ? `<div class="fitness-ocr-notice" data-ocr-status="ready" title="模型：${escapeHtml(OCR_PROVIDER)} ${escapeHtml(OCR_MODEL)}，繁忙时自动切换 ${escapeHtml(OCR_FALLBACK_MODEL)}。上传图片需要联网，图片会发送至该服务识别，结果自动回填，支持一次选择多张图片。">
        <strong>图片识别已启用</strong>
        <span>${escapeHtml(OCR_MODEL)} · 需联网 · 自动回填</span>
      </div>`
    : `<div class="fitness-ocr-notice fitness-ocr-notice-off" data-ocr-status="off" title="如需启用，请配置 OCR_API_KEY 环境变量，服务需联网。">
        <strong>图片识别未启用</strong>
        <span>可直接手工填写；启用需配置 <code>OCR_API_KEY</code></span>
      </div>`;

  const formAction = editing ? `/fitness/records/${encodeURIComponent(editing.id)}/edit` : '/fitness';
  const submitLabel = editing ? '更新记录' : '保存健身记录';
  const cancelLink = editing ? '<a class="button button-small button-ghost" href="/fitness">取消编辑</a>' : '';

  const form = `<form class="fitness-form" id="record-form" method="post" action="${formAction}" data-fitness-form data-ocr-enabled="${OCR_ENABLED ? 'true' : 'false'}" data-ocr-max-files="${OCR_MAX_FILES}" data-ocr-max-bytes="${OCR_MAX_IMAGE_BYTES}" data-fitness-duplicate="${duplicateTime ? 'true' : 'false'}">
      ${csrfInput(ctx)}
      <input type="hidden" name="returnTo" value="${escapeHtml(returnTo)}">
      <input type="hidden" name="source" value="${editing && editing.source === 'image' ? 'image' : 'manual'}" data-fitness-source>
      <h3 class="fitness-section-title">指标录入</h3>
      <div class="fitness-ocr-row">
        <label class="button button-small button-ghost" for="fitness-image">选择图片识别（可多选）</label>
        <input id="fitness-image" type="file" accept="image/*" multiple data-fitness-image hidden>
        ${ocrNotice}
      </div>
      <span class="fitness-status" data-fitness-status></span>
      <div class="fitness-inline-fields">
        <label class="field">
          <span>测量时间</span>
          <input name="recordedAt" type="text" inputmode="numeric" placeholder="例如：2026年12月19日 12:32" value="${escapeHtml(recordedAt)}" required>
        </label>
        <label class="field">
          <span>生理年龄 <small>选填，用于判断身体年龄</small></span>
          <input name="physiologicalAge" type="number" step="0.1" min="1" placeholder="选填" value="${escapeHtml(physiologicalAge)}">
        </label>
      </div>
      ${fieldGroups}
      <div class="fitness-form-actions">
        <button class="button button-block" type="submit">${submitLabel}</button>
        ${cancelLink}
      </div>
    </form>`;

  const chartsBlock = `<div class="fitness-charts">
      <h3 class="fitness-section-title">指标趋势</h3>
      ${chartGroups}
    </div>`;

  const historyBlock = `<details class="fitness-history" id="records" data-fitness-records>
      <summary class="fitness-records-header">
        <span class="fitness-section-title">记录列表</span>
        <span class="fitness-records-count">${records.length} 条</span>
      </summary>
      ${history ? `<ul class="fitness-record-list">${history}</ul>` : '<p class="fitness-empty">还没有记录。</p>'}
    </details>`;

  return { head, form, chartsBlock, historyBlock };
}

function renderFitnessPanel(ctx, url, values = {}) {
  if (!currentUser(ctx)) return '';
  const { head, form, chartsBlock, historyBlock } = fitnessPanelPieces(ctx, url, values);
  return `<aside class="fitness-panel">
    ${head}
    ${form}
    ${chartsBlock}
    ${historyBlock}
  </aside>`;
}

function renderFitnessPage(ctx, url, values = {}, errors = [], editing = null) {
  const { head, form, chartsBlock, historyBlock } = fitnessPanelPieces(ctx, url, values, editing, errors);
  const exportButton = fitnessExportData(ctx)
    ? '<div class="fitness-page-actions"><button type="button" class="button button-small" data-fitness-export>导出 PDF</button></div>'
    : '';
  return layout({
    title: '健身记录',
    ctx,
    url,
    active: 'fitness',
    content: `
      <section class="fitness-page">
        <div class="fitness-head-row">
          ${head}
          ${exportButton}
        </div>
        ${errorsHtml(errors)}
        <div class="fitness-page-grid">
          <div class="fitness-page-form">${form}</div>
          <div class="fitness-page-data">${chartsBlock}${historyBlock}</div>
        </div>
      </section>`,
  });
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
        <a class="text-link" href="${postUrl}">阅读全文</a>
        ${owner ? `<a href="${postUrl}/edit">编辑</a>
        <form class="inline-form" method="post" action="${postUrl}/delete" data-delete-post-form>
          ${csrfInput(ctx)}
          <button class="link-button danger" type="submit">删除</button>
        </form>` : ''}
      </div>
    </div>
  </article>`;
}

// 网站介绍首页：未登录用户唯一可访问的页面
function renderIntro(ctx, url) {
  const user = currentUser(ctx);
  return layout({
    title: '个人生活平台',
    ctx,
    url,
    active: 'home',
    content: `
      <section class="intro-hero">
        <div class="intro-copy">
          <span class="eyebrow">MOYE · 个人生活平台</span>
          <h1>记录所思，<em>关照所身</em></h1>
          <p>墨页把写作与健康记录放在一起：写下想法与故事，也追踪身体的每一次变化。一处安放日常，一处照看自己。</p>
          <div class="intro-actions">
            ${user
              ? `<a class="button" href="/blog">进入博客</a><a class="button button-ghost" href="/fitness">查看健康</a>`
              : `<a class="button" href="/register">免费注册</a><a class="button button-ghost" href="/login">登录</a>`}
          </div>
          <div class="intro-hint">写作 · 记录 · 分析 · 导出</div>
        </div>
        <aside class="intro-panel" aria-label="平台概览">
          <div class="intro-panel-head"><span>关于墨页</span><span>MOYE</span></div>
          <p>不只是博客，也是你的健康档案。</p>
          <div class="intro-lines" aria-hidden="true"><i></i><i></i><i></i></div>
        </aside>
      </section>

      <section class="intro-modules" aria-label="功能模块">
        <article class="intro-module">
          <span class="intro-module-icon">✎</span>
          <h2>博客</h2>
          <p>写下想法与故事，支持文章发布、编辑、搜索，以及点赞与评论互动。</p>
        </article>
        <article class="intro-module">
          <span class="intro-module-icon">♡</span>
          <h2>健康记录</h2>
          <p>上传体测图片自动识别指标，查看趋势变化，生成 AI 健康分析与 PDF 报告。</p>
        </article>
      </section>

      <section class="intro-features" aria-label="平台特点">
        <div><strong>一处记录</strong><span>文字与身体数据集中管理</span></div>
        <div><strong>智能识别</strong><span>图片自动回填多项健康指标</span></div>
        <div><strong>长久留存</strong><span>本地数据安静保存，随时导出</span></div>
      </section>`,
  });
}

function renderBlog({ list, ctx, url, query }) {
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
        ${user ? '<button type="button" class="button" data-write-trigger>开始写作</button>' : '<a class="button" href="/register">注册后开始写作</a>'}
      </section>`;

  return layout({
    title: '博客',
    ctx,
    url,
    active: 'blog',
    content: `
      <section class="hero">
        <div class="hero-copy">
          <span class="hero-kicker"><i></i>A QUIET PLACE FOR IDEAS</span>
          <h1>墨落素笺，<em>字字生花</em></h1>
          <p>一个简单、安静的博客。记录日常、灵感与长文，让每一个念头都有落脚之处。</p>
          <div class="hero-actions">
            ${user ? '<button type="button" class="button" data-write-trigger>开始写作</button>' : '<a class="button" href="/register">免费注册</a>'}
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
        <form class="search-form" method="get" action="/blog">
          <span class="search-icon" aria-hidden="true">⌕</span>
          <label class="sr-only" for="q">搜索文章</label>
          <input id="q" name="q" type="search" placeholder="搜索标题或正文" value="${escapeHtml(query)}">
          <button type="submit">搜索</button>
        </form>
      </section>

      <div class="post-grid">${cards}</div>

      ${user ? `
      <div class="write-overlay" data-write-overlay hidden>
        <div class="write-dialog" role="dialog" aria-modal="true" aria-labelledby="write-dialog-title">
          <div class="write-dialog-head">
            <strong id="write-dialog-title">开始写作</strong>
            <button type="button" class="write-close" data-write-close aria-label="关闭">×</button>
          </div>
          <form class="write-form" data-write-form method="post" action="/posts">
            ${csrfInput(ctx)}
            <label class="field">
              <span>标题</span>
              <input name="title" type="text" required maxlength="120" placeholder="给这篇文章起个名字">
            </label>
            <label class="field">
              <span>正文</span>
              <textarea name="content" rows="12" required maxlength="20000" placeholder="从这里开始写……"></textarea>
            </label>
            <p class="write-error" data-write-error hidden></p>
            <div class="write-actions">
              <button type="button" class="button button-ghost" data-write-close>取消</button>
              <button type="submit" class="button" data-write-submit>发布文章</button>
            </div>
          </form>
        </div>
      </div>` : ''}`,
  });
}

function renderAccount(ctx, url, errors = []) {
  const user = currentUser(ctx);
  if (!user) return '';

  const postCount = posts.filter((post) => post.authorId === user.id).length;
  const commentCount = comments.filter((comment) => comment.authorId === user.id).length;
  const likeCount = likes.filter((like) => like.userId === user.id).length;
  const fitnessCount = fitnessRecords.filter((record) => record.userId === user.id).length;
  const avatarHtml = avatarImageHtml(user, initialFor(user.username));
  const gender = user.gender === 'male' || user.gender === 'female' || user.gender === 'other' ? user.gender : '';
  const birthday = /^\d{4}-\d{2}-\d{2}$/.test(user.birthday || '') ? user.birthday : '';

  return layout({
    title: '设置',
    ctx,
    url,
    active: 'settings',
    content: `
      <section class="form-shell settings-shell">
        <div class="form-heading">
          <span class="eyebrow">SETTINGS</span>
          <h1>设置</h1>
          <p>管理你的个人信息与账号。</p>
        </div>

        ${errorsHtml(errors)}

        <div class="settings-layout">
          <nav class="settings-nav" aria-label="设置分区">
            <a class="settings-nav-item active" href="/settings#account" aria-current="page">账号设置</a>
          </nav>
          <div class="settings-content">
            <section class="settings-section" id="account">
              <form class="account-card settings-form" method="post" action="/settings/profile">
                ${csrfInput(ctx)}
                <div class="account-card-main">
                  <div class="account-avatar">${avatarHtml}</div>
                  <div class="account-info">
                    <div class="account-name-row">
                      <strong>${escapeHtml(user.username)}</strong>
                      <button class="avatar-upload" type="button" title="上传头像" data-avatar-trigger>上传头像</button>
                      <button class="account-delete-button" type="button" data-account-delete-trigger>注销</button>
                    </div>
                    <span>注册于 ${escapeHtml(formatDate(user.createdAt))}</span>
                  </div>
                </div>
                <div class="account-personal">
                  <div class="profile-rows">
                    <div class="profile-row">
                      <span class="profile-label">邮箱</span>
                      <div class="profile-control">
                        <input type="email" name="email" value="${escapeHtml(user.email)}" placeholder="请输入邮箱地址" data-profile-field>
                      </div>
                    </div>
                    <div class="profile-row">
                      <span class="profile-label">性别</span>
                      <div class="profile-control">
                        <div class="gender-group" data-gender-group>
                          <button type="button" class="gender-option${gender === 'male' ? ' active' : ''}" data-gender="male">男</button>
                          <button type="button" class="gender-option${gender === 'female' ? ' active' : ''}" data-gender="female">女</button>
                          <button type="button" class="gender-option${gender === '' || gender === 'other' ? ' active' : ''}" data-gender="">保密</button>
                        </div>
                        <input type="hidden" name="gender" value="${gender === 'other' ? '' : gender}" data-profile-field>
                      </div>
                    </div>
                    <div class="profile-row">
                      <span class="profile-label">出生日期</span>
                      <div class="profile-control">
                        <div class="birthday-field">
                          <input type="text" class="birthday-display" value="${escapeHtml(birthday)}" placeholder="YYYY-MM-DD" data-birthday-display readonly>
                          <button type="button" class="birthday-trigger" data-birthday-trigger aria-label="选择生日">📅</button>
                        </div>
                        <input type="date" name="birthday" value="${escapeHtml(birthday)}" data-profile-field hidden>
                      </div>
                    </div>
                  </div>
                </div>
              </form>

              <section class="footprint-card">
                <h3 class="settings-form-title">足迹</h3>
                <div class="footprint-stats">
                  <div><b>${postCount}</b><span>篇文章</span></div>
                  <div><b>${commentCount}</b><span>条评论</span></div>
                  <div><b>${likeCount}</b><span>次点赞</span></div>
                  <div><b>${fitnessCount}</b><span>条健康记录</span></div>
                </div>
              </section>

              <form class="avatar-form" method="post" action="/settings/avatar" data-avatar-form hidden>
                ${csrfInput(ctx)}
                <input type="hidden" name="avatar" data-avatar-value>
                <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" data-avatar-file hidden>
              </form>
              <form class="account-delete-form" method="post" action="/settings/delete" data-delete-account-form hidden>
                ${csrfInput(ctx)}
                <input type="hidden" name="password" data-delete-password>
              </form>
            </section>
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
      <div class="editor-layout">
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
        </section>
      </div>`,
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
      ${canDelete ? `<form class="inline-form comment-actions" method="post" action="/comments/${encodeURIComponent(comment.id)}/delete" data-delete-comment-form>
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
    active: 'blog',
    content: `
      <article class="article">
        <a class="back-link" href="/blog">← 返回文章列表</a>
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
            <form class="inline-form" method="post" action="${postUrl}/delete" data-delete-post-form>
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

  if (pathname === '/fitness/export/pdf' && method === 'POST') {
    const user = requireLogin(ctx, res, url, '登录后才能导出健康报告。');
    if (!user) return;
    const exportData = fitnessExportData(ctx);
    if (!exportData) {
      return sendJson(res, 400, { ok: false, error: '未找到健康记录数据。' }, ctx);
    }
    const options = {
      scope: ['all', 'charts', 'records'].includes(body.scope) ? body.scope : 'all',
      range: ['all', '30d', 'custom'].includes(body.range) ? body.range : 'all',
      start: String(body.start || '').slice(0, 10),
      end: String(body.end || '').slice(0, 10),
    };
    let buffer;
    try {
      buffer = await renderHtmlToPdf(renderFitnessReportHtml(exportData, options));
    } catch (error) {
      return sendJson(res, 500, { ok: false, error: error.message || 'PDF 生成失败，请稍后重试。' }, ctx);
    }
    if (!buffer || buffer.length < 1000 || buffer.length > MAX_BODY_SIZE) {
      return sendJson(res, 500, { ok: false, error: '生成的 PDF 内容无效。' }, ctx);
    }
    const id = crypto.randomUUID();
    const filename = path.basename(String(body.filename || '健康记录.pdf'))
      .replace(/["\r\n]/g, '')
      .slice(0, 120) || '健康记录.pdf';
    fs.writeFileSync(path.join(EXPORT_DIR, `${id}.pdf`), buffer);
    writeJson(path.join(EXPORT_DIR, `${id}.json`), { filename, createdAt: new Date().toISOString() });
    scheduleExportCleanup(id);
    return sendJson(res, 200, {
      ok: true,
      url: `/fitness/export/pdf/${id}`,
      filename,
    }, ctx);
  }

  const exportDownloadMatch = pathname.match(/^\/fitness\/export\/pdf\/([^/]+)$/);
  if (exportDownloadMatch && method === 'GET') {
    const user = requireLogin(ctx, res, url, '登录后才能下载健康报告。');
    if (!user) return;
    let id = exportDownloadMatch[1];
    try {
      id = decodeURIComponent(id);
    } catch {
      // 保持原始 ID，后续校验会拒绝非法字符
    }
    if (!/^[A-Za-z0-9-]+$/.test(id)) {
      return sendHtml(res, 404, renderError(ctx, url, 404, '文件不存在', '下载链接无效或已过期。'), ctx);
    }
    const pdfPath = path.join(EXPORT_DIR, `${id}.pdf`);
    const metaPath = path.join(EXPORT_DIR, `${id}.json`);
    if (!fs.existsSync(pdfPath) || !fs.existsSync(metaPath)) {
      return sendHtml(res, 404, renderError(ctx, url, 404, '文件不存在', '下载链接无效或已过期。'), ctx);
    }
    const meta = readJson(metaPath, { filename: '健康记录.pdf' });
    const buffer = fs.readFileSync(pdfPath);
    res.writeHead(200, {
      ...responseHeaders(ctx),
      'Content-Type': 'application/pdf',
      'Content-Length': buffer.length,
      'Content-Disposition': `attachment; filename="report.pdf"; filename*=UTF-8''${encodeURIComponent(meta.filename || '健康记录.pdf')}`,
      'Cache-Control': 'no-store',
    });
    return res.end(buffer);
  }

  const postDetail = pathname.match(/^\/posts\/([^/]+)$/);
  const postEdit = pathname.match(/^\/posts\/([^/]+)\/edit$/);
  const postDelete = pathname.match(/^\/posts\/([^/]+)\/delete$/);
  const postLike = pathname.match(/^\/posts\/([^/]+)\/like$/);
  const commentCreate = pathname.match(/^\/posts\/([^/]+)\/comments$/);
  const commentDelete = pathname.match(/^\/comments\/([^/]+)\/delete$/);
  const fitnessEdit = pathname.match(/^\/fitness\/records\/([^/]+)\/edit$/);
  const fitnessDelete = pathname.match(/^\/fitness\/records\/([^/]+)\/delete$/);
  const fitnessAnalysis = pathname.match(/^\/fitness\/records\/([^/]+)\/analysis$/);
  const decodeId = (raw) => {
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  };

  if (fitnessAnalysis && method === 'POST') {
    const user = requireLogin(ctx, res, url, '登录后才能进行 AI 健康分析。');
    if (!user) return;
    const id = decodeId(fitnessAnalysis[1]);
    const record = findFitnessRecord(user.id, id);
    if (!record) return sendJson(res, 404, { ok: false, error: '记录不存在或无权访问。' }, ctx);

    const force = body.force === '1' || body.force === 'true';
    const fingerprint = fitnessAnalysisFingerprint(record);
    const cached = force ? null : findHealthAnalysis(user.id, id, fingerprint);
    if (cached) {
      return sendJson(res, 200, {
        ok: true,
        text: cached.text,
        provider: cached.provider,
        model: cached.model,
        createdAt: cached.createdAt,
        cached: true,
      }, ctx);
    }

    const cooldownKey = `${user.id}:${id}`;
    const lastAt = healthAnalysisCooldowns.get(cooldownKey) || 0;
    if (Date.now() - lastAt < 15000) {
      return sendJson(res, 429, { ok: false, error: '分析请求过于频繁，请稍后再试。' }, ctx);
    }
    healthAnalysisCooldowns.set(cooldownKey, Date.now());

    const result = await analyzeFitnessRecord(record);
    if (result.error) return sendJson(res, 503, { ok: false, error: result.error }, ctx);
    saveHealthAnalysis(user.id, id, fingerprint, result);
    return sendJson(res, 200, {
      ok: true,
      text: result.text,
      provider: result.provider,
      model: result.model,
      createdAt: healthAnalyses.find((item) => item.userId === user.id && item.recordId === id).createdAt,
      cached: false,
    }, ctx);
  }

  // 网站介绍首页：所有人可访问
  if (method === 'GET' && pathname === '/') {
    return sendHtml(res, 200, renderIntro(ctx, url), ctx);
  }

  // 博客页：原首页内容，未登录用户只能查看介绍首页
  if (method === 'GET' && pathname === '/blog') {
    if (!currentUser(ctx)) return redirect(res, '/', ctx);
    const sorted = [...posts].sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
    return sendHtml(res, 200, renderBlog({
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

  // 旧账号入口兼容：跳转到统一的设置页
  if (method === 'GET' && pathname === '/account') {
    return redirect(res, '/settings', ctx);
  }

  if (method === 'GET' && pathname === '/settings') {
    const user = requireLogin(ctx, res, url, '登录后才能查看设置。');
    if (!user) return;
    return sendHtml(res, 200, renderAccount(ctx, url), ctx);
  }

  if (method === 'POST' && pathname === '/settings/profile') {
    const user = requireLogin(ctx, res, url, '登录后才能修改个人信息。');
    if (!user) return;

    // 自动保存（前端 change 事件）返回 JSON，不触发页面跳转；普通表单提交维持重定向兼容
    const isAuto = body.auto === '1';
    const fail = (message) => (isAuto
      ? sendJson(res, 400, { ok: false, error: message }, ctx)
      : sendHtml(res, 400, renderAccount(ctx, url, [message]), ctx));

    // body 中的字段缺省时沿用当前值，便于只提交单个字段的自动保存
    const email = String(body.email !== undefined ? body.email : user.email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return fail('请输入有效的邮箱地址。');
    }
    if (users.some((item) => item.id !== user.id && item.email === email)) {
      return fail('该邮箱已被其他账号使用，请换一个试试。');
    }

    const gender = String(body.gender !== undefined ? body.gender : user.gender || '');
    if (gender && gender !== 'male' && gender !== 'female' && gender !== 'other') {
      return fail('性别选项无效。');
    }
    const birthday = String(body.birthday !== undefined ? body.birthday : user.birthday || '');
    if (birthday) {
      const match = birthday.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!match) {
        return fail('生日格式不正确，请使用 YYYY-MM-DD。');
      }
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const date = new Date(Date.UTC(year, month - 1, day));
      if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
        return fail('生日日期不存在，请重新选择。');
      }
      if (date.getTime() > Date.now()) {
        return fail('生日不能晚于今天。');
      }
    }

    user.email = email;
    user.gender = gender;
    user.birthday = birthday;
    persistUsers();
    return isAuto
      ? sendJson(res, 200, { ok: true }, ctx)
      : redirect(res, '/settings?notice=profileUpdated#account', ctx);
  }

  if (method === 'POST' && pathname === '/settings/avatar') {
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
    return redirect(res, '/settings?notice=avatarUpdated#account', ctx);
  }

  if (method === 'POST' && pathname === '/settings/delete') {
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
    fitnessRecords = fitnessRecords.filter((item) => item.userId !== user.id);
    healthAnalyses = healthAnalyses.filter((item) => item.userId !== user.id);

    persistUsers();
    persistPosts();
    persistComments();
    persistLikes();
    persistFitness();
    persistHealthAnalyses();

    ctx.session = createSession();
    ctx.setCookie = true;
    return redirect(res, '/?notice=accountDeleted', ctx);
  }

  if (method === 'GET' && pathname === '/fitness') {
    const user = requireLogin(ctx, res, url, '登录后才能查看健身记录。');
    if (!user) return;
    return sendHtml(res, 200, renderFitnessPage(ctx, url, {}), ctx);
  }

  if (method === 'POST' && pathname === '/fitness/ocr') {
    const user = requireLogin(ctx, res, url, '登录后才能使用图片识别。');
    if (!user) return;
    if (!OCR_ENABLED) {
      return sendJson(res, 503, { ok: false, error: '图片识别尚未启用：服务端未配置 OCR_API_KEY。' }, ctx);
    }
    const result = await recognizeImageWithModel(String(body.image || ''));
    if (result.error) {
      return sendJson(res, 200, { ok: false, error: result.error }, ctx);
    }
    return sendJson(res, 200, { ok: true, text: result.text, model: OCR_MODEL }, ctx);
  }

  if (method === 'POST' && pathname === '/fitness') {
    const user = requireLogin(ctx, res, url, '登录后才能记录健身数据。');
    if (!user) return;

    const result = validateFitness(body);
    if (!result.errors.length && hasDuplicateFitnessTime(user.id, result.recordedAt)) {
      result.errors.push('同一测量时间已存在记录，请修改测量时间后重试。');
    }
    const requestedReturn = String(body.returnTo || '');
    const returnTo = /^\/posts(?:\/new|\/[a-zA-Z0-9-]+\/edit)$|^\/fitness$/.test(requestedReturn)
      ? requestedReturn
      : '/posts/new';

    if (result.errors.length) {
      if (returnTo === '/fitness') {
        return sendHtml(res, 400, renderFitnessPage(ctx, new URL('/fitness', 'http://localhost'), body, result.errors), ctx);
      }
      const editMatch = returnTo.match(/^\/posts\/([^/]+)\/edit$/);
      const post = editMatch ? findPostById(decodeURIComponent(editMatch[1])) : null;
      return sendHtml(res, 400, renderEditor(ctx, new URL(returnTo, 'http://localhost'), post, result.errors, body), ctx);
    }

    fitnessRecords.push({
      id: crypto.randomUUID(),
      userId: user.id,
      recordedAt: result.recordedAt,
      metrics: result.metrics,
      physiologicalAge: result.physiologicalAge,
      bodyType: result.bodyType,
      source: result.source,
      createdAt: new Date().toISOString(),
    });
    persistFitness();
    return redirect(res, `${returnTo}?notice=fitnessCreated`, ctx);
  }

  if (fitnessEdit && (method === 'GET' || method === 'POST')) {
    const user = requireLogin(ctx, res, url, '登录后才能编辑健身记录。');
    if (!user) return;
    const id = decodeId(fitnessEdit[1]);
    const record = findFitnessRecord(user.id, id);
    if (!record) return sendHtml(res, 404, renderError(ctx, url, 404, '记录不存在', '该记录不存在或无权访问。'), ctx);

    if (method === 'GET') {
      return sendHtml(res, 200, renderFitnessPage(ctx, url, fitnessValuesFromRecord(record), [], record), ctx);
    }

    const result = validateFitness(body);
    if (!result.errors.length && hasDuplicateFitnessTime(user.id, result.recordedAt, id)) {
      result.errors.push('同一测量时间已存在记录，请修改测量时间后重试。');
    }
    if (result.errors.length) {
      return sendHtml(res, 400, renderFitnessPage(ctx, url, body, result.errors, record), ctx);
    }
    record.recordedAt = result.recordedAt;
    record.metrics = result.metrics;
    record.physiologicalAge = result.physiologicalAge;
    record.bodyType = result.bodyType;
    persistFitness();
    removeHealthAnalysis(user.id, id);
    return redirect(res, '/fitness?notice=fitnessUpdated#records', ctx);
  }

  if (method === 'POST' && fitnessDelete) {
    const user = requireLogin(ctx, res, url, '登录后才能删除健身记录。');
    if (!user) return;
    const id = decodeId(fitnessDelete[1]);
    const record = findFitnessRecord(user.id, id);
    if (!record) return sendHtml(res, 404, renderError(ctx, url, 404, '记录不存在', '该记录不存在或无权访问。'), ctx);

    fitnessRecords = fitnessRecords.filter((item) => item.id !== id);
    persistFitness();
    removeHealthAnalysis(user.id, id);
    return redirect(res, '/fitness?notice=fitnessDeleted#records', ctx);
  }

  if (method === 'GET' && pathname === '/posts/new') {
    const user = requireLogin(ctx, res, url, '登录后才能发布文章。');
    if (!user) return;
    return sendHtml(res, 200, renderEditor(ctx, url), ctx);
  }

  if (method === 'POST' && pathname === '/posts') {
    const user = currentUser(ctx);
    if (!user) return sendHtml(res, 401, renderError(ctx, url, 401, '请先登录', '登录后才能发布文章。'), ctx);
    const isAuto = body.auto === '1';
    const result = validatePost(body);
    if (result.errors.length) {
      if (isAuto) return sendJson(res, 400, { ok: false, error: result.errors.join(' ') }, ctx);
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
    const detailUrl = `/posts/${encodeURIComponent(post.id)}?notice=created`;
    if (isAuto) return sendJson(res, 200, { ok: true, url: detailUrl }, ctx);
    return redirect(res, detailUrl, ctx);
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
    return redirect(res, '/blog?notice=deleted', ctx);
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
