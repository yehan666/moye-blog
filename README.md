# 墨页博客

一个零依赖的 Node.js 博客网站，使用 Node 标准库实现，无需执行 `npm install`。

## 功能

- 用户注册、登录、登出与注销账号（永久删除账号及关联数据），支持上传头像并在导航栏显示
- 签名 Cookie 会话认证、CSRF 校验、密码 scrypt 哈希
- 文章新增、编辑、删除、列表、详情与搜索
- 仅文章作者可编辑/删除自己的文章
- 登录后点赞、取消点赞，评论发布与删除
- 文章作者可删除自己文章下的评论，删除文章时级联清理互动数据
- 响应式界面，本地浏览器直接访问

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
- `secret.key`：用于签名会话 Cookie 的本地密钥

删除 `data` 目录即可重置所有用户、文章、评论和点赞。
