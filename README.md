# 墨页博客

一个零依赖的 Node.js 博客网站，使用 Node 标准库实现；PDF 导出依赖 `puppeteer-core` 驱动本机 Chrome/Edge，首次使用前执行 `npm install`。

## 功能

- 用户注册、登录、登出与注销账号（永久删除账号及关联数据），统一设置页含账号设置分区，支持上传头像、维护个人信息（邮箱、性别、生日）并在导航栏显示
- 签名 Cookie 会话认证、CSRF 校验、密码 scrypt 哈希
- 文章新增、编辑、删除、列表、详情与搜索
- 仅文章作者可编辑/删除自己的文章
- 登录后点赞、取消点赞，评论发布与删除
- 文章作者可删除自己文章下的评论，删除文章时级联清理互动数据
- 健康记录：新增、编辑、删除，按用户维度以测量时间（精确到分钟）作为唯一约束
- 健康图片识别：一次上传多张体测图片，自动回填体型、测量时间和 18 项指标，身体年龄支持兜底解析
- 指标趋势：体型分析、身体参数、身体成分三类趋势图，支持正常范围参考线与悬浮提示
- 指标分组可展开/合上，图片识别回填后自动展开；记录列表支持“+N”标签展开与收起
- PDF 导出：服务端用无头 Chromium 将“指标趋势 + 记录列表”HTML 报告渲染为 A4 PDF，按内容和时间范围生成，确认后直接下载到本地
- AI 健康分析：每条记录可生成健康数据解读，结果持久化缓存，记录未变时直接展示，并支持重新分析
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
