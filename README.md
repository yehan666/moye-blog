# 墨页

集合博客与健康记录的个人生活平台：写作、记录身体数据、追踪趋势并导出报告。使用 Node 标准库实现；PDF 导出依赖 `puppeteer-core` 驱动本机 Chrome/Edge，首次使用前执行 `npm install`。

## 功能

### 首页与访问

- 网站介绍首页（`/`）：介绍博客与健康记录两大模块，所有人可访问
- 未登录时仅可查看介绍首页与登录/注册页；博客、健康、设置等入口统一引导回首页
- 登录后由首页进入博客（`/blog`）或健康（`/fitness`）

### 账号与设置

- 注册、登录、登出与注销账号（永久删除账号及关联数据）
- 统一设置页（`/settings`），侧边栏多分区，账号设置为当前分区
- 账号设置：上传头像、维护个人信息（邮箱、性别、生日），选择后自动保存
- 足迹卡片：统计文章、评论、点赞与健康记录数量
- 安全：签名 Cookie 会话认证、CSRF 校验、密码 scrypt 哈希；头像显示在导航栏

### 文章与互动

- 博客页（`/blog`）：文章列表、详情与搜索，标题为「博客」
- 写作入口「开始写作」在博客页弹出写作弹框，发布后跳转文章详情；编辑文章仍走独立页
- 文章新增、编辑、删除，仅作者可编辑/删除自己的文章
- 登录后点赞、取消点赞，评论发布与删除
- 文章作者可删除自己文章下的评论，删除文章时级联清理互动数据

### 健康记录与指标

- 记录管理：新增、编辑、删除，按用户维度以测量时间（精确到分钟）作为唯一约束
- 图片识别：一次上传多张体测图片，自动回填体型、测量时间与 18 项指标，身体年龄支持兜底解析
- 指标趋势：体型分析、身体参数、身体成分三类趋势图，逐点标注日期与数值，支持正常范围参考线与悬浮提示
- 交互：指标分组可展开/合上、识别回填后自动展开；记录列表支持“+N”标签展开与收起

### 导出与分析

- PDF 导出：服务端无头 Chromium 渲染“指标趋势 + 记录列表”为 A4 PDF，按内容和时间范围生成，确认后直接下载；文件保留 10 分钟后自动清理
- AI 健康分析：每条记录生成健康数据解读，结果持久化缓存，记录未变时直接展示，并支持重新分析

### 界面与适配

- 响应式界面，适配桌面与 iPhone 窄屏，本地浏览器直接访问

## 运行

```powershell
cd "<project-dir>"
npm start
```

在浏览器中打开：

```text
http://localhost:3000
```

打开后为网站介绍首页；登录后可从导航栏进入 `/blog`（博客）与 `/fitness`（健康）。

如需更换端口，可设置环境变量 `PORT`，例如：

```powershell
$env:PORT = "4000"
npm start
```

PDF 导出依赖本机的 Chromium 内核浏览器（Chrome 或 Edge），服务端会在常见安装路径自动探测。若装在自定义位置，可设置环境变量 `CHROME_PATH` 指定可执行文件：

```powershell
$env:CHROME_PATH = "D:\\Apps\\Chrome\\chrome.exe"
npm start
```

## 本机部署

已创建当前用户登录时自动启动的计划任务 `MoyeBlogLocal`，服务监听 `0.0.0.0:3000`。

浏览器访问地址：

```text
http://localhost:3000
http://<local-ip>:3000
```

第二个地址供同一局域网设备使用；DHCP 重新分配地址后需要以实际本机 IP 为准。

常用管理命令：

```powershell
Start-ScheduledTask -TaskName MoyeBlogLocal
Stop-ScheduledTask -TaskName MoyeBlogLocal
```

如需彻底移除自启动任务：

```powershell
Unregister-ScheduledTask -TaskName MoyeBlogLocal -Confirm:$false
```

## 数据

运行后会自动创建 `data` 目录：

- `users.json`：用户信息（密码为加盐哈希，不保存明文）
- `posts.json`：文章数据
- `comments.json`：评论数据
- `likes.json`：点赞数据（每位用户对每篇文章最多一次）
- `fitness.json`：健康记录数据
- `health-analyses.json`：AI 健康分析结果缓存（按记录内容指纹失效）
- `secret.key`：用于签名会话 Cookie 的本地密钥

删除 `data` 目录即可重置所有用户、文章、评论、点赞和健康数据。

## AI 能力配置

图片识别与 AI 健康分析均通过 `.env` 或环境变量配置密钥，密钥不会写入代码或数据文件。

```powershell
$env:OCR_API_KEY = "智谱 BigModel API Key"
$env:OPENROUTER_API_KEY = "OpenRouter API Key（可选，用于免费医疗模型）"
$env:HEALTH_AI_PROVIDER = "auto"
```

- `OCR_API_KEY`：启用图片识别，并使用智谱免费文本模型作为 AI 健康分析回退
- `OPENROUTER_API_KEY`：可选。配置后优先使用 `inclusionai/ling-3.0-flash-sante:free` 免费医疗模型
- `HEALTH_AI_PROVIDER`：`auto`（默认）、`openrouter` 或 `zhipu`
