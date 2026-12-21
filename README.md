# DLSF-24h

DLS Fucker（24 小时后端独立运行版）  
基于上游仓库 [Ltfjx/DLSF](https://github.com/Ltfjx/DLSF) 改造，将抢课/换课与自动重登录逻辑完整下沉到 Node.js 后端，支持完全无浏览器挂机运行。

> 悩めど悩めど答えは得られず、  
> ならば咲かせよ刹那に飾る花。

![](/pics/1.webp)

---

## 核心特性

- **后端独立调度**：轮询、余量检测、换课先退后选与失败回抢均在 Node.js 后端（`runner.js`）运行；网页端仅作为可选的实时控制台，打开或关闭浏览器都不会打断后端任务。
- **自动重登录与指数退避**：Cookie 失效后先通过单飞探测确认是否真失效，确认后自动调用 CAS 登录更新 Cookie。遇到网络波动或学校系统维护（`authError: false`）会按 30 秒起、最高 10 分钟的指数退避持续重试；仅当账号密码明确错误（`authError: true`）时停止自动重试。
- **超时与稳定性加固**：统一抽离共享客户端（`dhu-client.js`），所有转发至 `jwgl.dhu.edu.cn` 和 `cas.dhu.edu.cn` 的请求均带超时控制（默认 `15000` ms）；后端含进程级异常兜底与 WebSocket 30 秒心跳保活；前端修复了 WebSocket 断线重连和请求死锁问题。
- **风控边界保留**：选课或回抢遇到验证码风控（`msg == "F"`）时立即停止对应 Worker，不做绕过或自动重试。
- **优雅关闭与自启**：手动停止任务会将 `runner.yml` 中的 `autoStart` 设为 `false`；进程收到 `SIGINT`/`SIGTERM` 时保留原 `autoStart` 状态，方便守护进程重启后自动恢复。
- **凭据隔离**：`runner.yml` 已加入 `.gitignore`，写入时尝试设为 `0600` 权限；`/api/dlsf/runner/status` 不返回明文密码，空密码更新不会覆盖已保存密码。

---

## 环境要求与安装

- **Node.js 18+**（代码直接使用原生全局 `fetch`）
- **网络环境**：运行机器需能连通 `cas.dhu.edu.cn` 与 `jwgl.dhu.edu.cn`（校园网或校内 VPN）

```bash
git clone https://github.com/XiaoChenChris/DLSF-24h.git
cd DLSF-24h
npm install
```

> 启动脚本内置 `--openssl-config=./openssl.cnf`（开启 `UnsafeLegacyRenegotiation` 以兼容教务/认证服务器旧版 TLS 协商），请勿跳过该参数直接执行 `node app.js`。

---

## 使用方式

### 方式一：网页控制台模式（推荐首次配置使用）

```bash
npm run start
```

1. 浏览器会自动打开 `http://localhost:3000`（可在 `config.yml` 中修改端口或关闭自动打开）。
2. 在左侧 **Auth** 面板填写学号和密码并保存（会自动同步至后端 `runner.yml`；若账号触发二次验证，可手动填写 `JSESSIONID` 和 `newjwgl`）。
3. 在 **Query / Arrange / Fucker** 添加目标课程，确认轮询间隔与“不校验人数”开关后，打开 **Fucker** 面板的总开关。
4. 任务启动后**可以直接关闭浏览器标签页**，后端会继续运行；随时重新打开 `http://localhost:3000` 即可通过 WebSocket 查看各 Worker 实时状态、检测次数与最近检测时间。

> 首次打开网页时，如果后端 `runner.yml` 为空而浏览器 `localStorage` 中有旧配置，前端会自动迁移一次到后端。

### 方式二：纯后端无浏览器模式

1. 复制配置模板并编辑：
   ```bash
   cp runner.yml.default runner.yml
   ```
   填入 `credentials`（或手动 `cookie`）与 `targets`。
2. 启动服务：
   ```bash
   # 仅不打开浏览器（当 runner.yml 中 autoStart: true 时会自动开始任务）
   npm run headless

   # 不打开浏览器，并强制在启动后立即开始任务
   npm run headless:start
   ```

也支持直接传参或环境变量控制：
- `--no-browser` 或 `DLSF_NO_BROWSER=1`：不自动打开浏览器
- `--auto-start`：启动后立即开启后端任务

---

## 各平台 24 小时运行指南

### Windows

双击运行项目根目录下的 `start-windows-24h.bat`（自动检测 Node.js、首次缺失依赖时执行 `npm install`、带 `--openssl-config=./openssl.cnf` 启动并在进程异常退出 5 秒后自动重启，重启时自动附带 `DLSF_NO_BROWSER=1` 避免重复弹窗）。

全程无浏览器运行可传参启动：

```bat
start-windows-24h.bat --no-browser --auto-start
```

注意事项：
- 在 Windows 电源设置中关闭接通电源时的睡眠/休眠（笔记本合盖设为“不采取任何操作”）。
- 若使用传统 CMD/PowerShell 窗口，请右键标题栏 → 属性 → 取消勾选“快速编辑模式”，避免误点窗口选中文本导致进程暂停。

### macOS

使用自带的 `caffeinate` 防止系统空闲休眠（`-i` 阻止空闲休眠，`-s` 接电源时阻止睡眠，屏幕可正常熄灭）：

```bash
caffeinate -is npm run headless:start
```

若使用网页控制台模式，可改为 `caffeinate -is npm run start`。

校园 VPN / 代理注意：
- 以 **iSecSP** 等分流型校园 VPN 为例，可通过 `route -n get jwgl.dhu.edu.cn` 与 `route -n get baidu.com` 确认仅校内网段走 `utun*`，普通流量仍走 `en0`，通常无需额外配置。
- 若同时开启了 Clash / Surge 等代理软件，建议添加规则 `DOMAIN-SUFFIX,dhu.edu.cn,DIRECT`，并在启动 DLSF 时清空终端代理环境变量，避免登录 CAS 时误走外部代理：
  ```bash
  HTTP_PROXY= HTTPS_PROXY= ALL_PROXY= caffeinate -is npm run headless:start
  ```

### Linux 服务器

确保服务器能访问东华教务网/CAS（直连、校内主机或 Linux VPN 路由），然后用 `tmux`、`pm2` 或 `systemd` 托管运行：

```bash
npm run headless:start
```

使用 `pm2` 时请保留 OpenSSL 配置参数：

```bash
pm2 start app.js --name dlsf --node-args="--openssl-config=./openssl.cnf" -- --no-browser --auto-start
```

若需从本地浏览器远程查看控制台，建议保持 `config.yml` 中 `safe_mode: True`，并通过 SSH 同时转发 `3000`（HTTP）和 `3001`（WebSocket）端口：

```bash
ssh -L 3000:127.0.0.1:3000 -L 3001:127.0.0.1:3001 user@你的服务器IP
```

之后在本地浏览器访问 `http://localhost:3000`（不建议直接套无端口 HTTPS 反向代理）。

---

## 配置文件说明

### `config.yml`（首次启动从 `config.yml.default` 自动生成）

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `auto_satart_browser` | `True` | 启动时是否自动打开浏览器（保留原项目拼写 `satart`） |
| `log_level` | `INFO` | 日志等级：`TRACE` / `DEBUG` / `INFO` / `WARNING` / `ERROR` / `FATAL` |
| `port` | `3000` | Web 与 API 端口；WebSocket 固定使用 `port + 1`（默认 `3001`） |
| `safe_mode` | `True` | 为 `True` 时仅允许本机 IP 访问；请勿在不信任网络关闭 |
| `request_timeout_ms` | `15000` | 请求上游教务/认证服务器的超时时间（毫秒） |

### `runner.yml`（参考模板 `runner.yml.default`）

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `autoStart` | `false` | 启动时是否自动运行任务（手动点停止会置为 `false`） |
| `interval` | `3000` | 轮询间隔（毫秒，建议不低于 `3000` 以降低风控风险） |
| `checkIfFull` | `true` | 提交选课前是否先检测剩余名额 |
| `credentials` | `username`/`password` | 东华统一身份认证学号和密码，用于自动重登录 |
| `cookie` | `JSESSIONID`/`array` | 可选手动 Cookie（`array` 对应 `newjwgl`） |
| `targets` | `[]` | 目标课程列表，包含 `courseCode`、`id`、可选 `swapFromId` 等 |

---

## 换课模式说明

用于在你想选的某个老师没有名额时，先选另一个老师，同时持续监控目标老师；当目标班级出现余量时，自动退掉已选班级并立即尝试选择目标班级。

- **使用方法**：在网页 **Fucker** 面板输入课程编号、选课序号（目标老师）和已选课程序号（`swapFromId`，当前已选老师），或在 `runner.yml` 的 `targets` 条目中填写 `swapFromId`。不填则执行普通抢课模式。
- **注意**：在退掉原课程到提交目标课程的时间窗口内，名额可能被其他人抢走，此时会触发回退机制尝试抢回原课程；仍存在极低概率原课程也被抢走的风险。

---

## 后端控制接口概览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/dlsf/ping` | 健康检查 |
| `GET` | `/api/dlsf/runner/status` | 获取后端 Runner 与所有 Worker 状态（不含明文密码） |
| `POST` | `/api/dlsf/runner/config` | 更新并持久化 `runner.yml` 配置（JSON Body） |
| `POST` | `/api/dlsf/runner/start` | 启动后端任务（可选附带配置更新 JSON Body） |
| `POST` | `/api/dlsf/runner/stop` | 停止后端任务并将 `autoStart` 置为 `false` |

---

## 其他

### Use DLSF in command-line
[https://github.com/Ltfjx/DLSF-cli](https://github.com/Ltfjx/DLSF-cli)

### Termux Support
```bash
pkg install nodejs
pkg install git
git clone https://github.com/XiaoChenChris/DLSF-24h.git
cd DLSF-24h
npm install
npm run headless:start
```

### PWA Support
You can install DLSF as a PWA on your Android device.

### License
GPL

### Disclaimer
**仅供学习交流使用，严禁用于一切违法及盈利倒卖行为。**
