const express = require('express')
const simpleGit = require('simple-git')
const ejs = require('ejs')
const log4js = require('log4js')
const yaml = require('yaml')
const fs = require('fs')
const WebSocket = require('ws')
const { createDhuClient } = require('./dhu-client')
const { createRunner } = require('./runner')

console.log(`
██████╗ ██╗     ███████╗    ███████╗██╗   ██╗ ██████╗██╗  ██╗███████╗██████╗ 
██╔══██╗██║     ██╔════╝    ██╔════╝██║   ██║██╔════╝██║ ██╔╝██╔════╝██╔══██╗
██║  ██║██║     ███████╗    █████╗  ██║   ██║██║     █████╔╝ █████╗  ██████╔╝
██║  ██║██║     ╚════██║    ██╔══╝  ██║   ██║██║     ██╔═██╗ ██╔══╝  ██╔══██╗
██████╔╝███████╗███████║    ██║     ╚██████╔╝╚██████╗██║  ██╗███████╗██║  ██║
╚═════╝ ╚══════╝╚══════╝    ╚═╝      ╚═════╝  ╚═════╝╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝`)
console.log("DLS FUCKER @PotatoDev | 现代世界的魔法师")
console.log("============================================================================")


const logger = log4js.getLogger("main")
logger.level = "trace"
logger.info("DLSF 正在启动...")

process.on('unhandledRejection', (reason) => {
    logger.error('未处理的 Promise 异常：', reason)
})
process.on('uncaughtException', (err) => {
    logger.error('未捕获的异常：', err)
})


var config = {}
try {
    config = yaml.parse(fs.readFileSync('./config.yml', 'utf8'))
} catch (error) {
    if (!fs.existsSync('./config.yml')) {
        logger.warn("配置文件不存在，正在创建默认配置...")
        fs.copyFileSync('./config.yml.default', './config.yml')
        config = yaml.parse(fs.readFileSync('./config.yml', 'utf8'))
    } else {
        logger.error("配置文件解析失败，请检查配置文件是否存在或格式是否正确或直接删除目录下 config.yaml 文件并重启程序")
        console.log(error)
        process.exit(1)
    }
}
logger.level = config.log_level
logger.info("配置文件加载成功")
logger.trace(config)

const app = express()
const safeMode = config.safe_mode
const port = config.port
const requestTimeoutMs = Number(config.request_timeout_ms) || 15000
const noBrowserArg = process.argv.includes('--no-browser')
const autoStartArg = process.argv.includes('--auto-start')

const dhuClient = createDhuClient({ logger, requestTimeoutMs })
const runner = createRunner({
    dhuClient,
    logger,
    configPath: './runner.yml',
    onStateChange: (state) => {
        wsBroadcast(JSON.stringify({ type: 'runner-state', data: state }))
    }
})

app.use(express.json())

function getQueryCookie(req) {
    return {
        JSESSIONID: req.query.j || '',
        array: req.query.a || ''
    }
}

if (safeMode) {
    app.use((req, res, next) => {
        const allowedIps = ['127.0.0.1', '::1', '::ffff:127.0.0.1']
        const clientIp = req.ip
        if (!allowedIps.includes(clientIp)) {
            res.status(403).send('DLSF_403_FORBIDDEN')
            logger.debug(`阻挡外部访问 IP：${clientIp}`)
        } else {
            next()
        }
    })
} else {
    logger.warn("当前安全模式已关闭，在公共网络环境下可能遭受攻击！")
}

app.use((req, res, next) => {
    if (!req.url.startsWith("/api")) {
        logger.debug("STATIC" + " " + req.url)
    } else if (!req.url.endsWith("/ping")) {
        // 去除 token 参数，并把密码脱敏，避免登录密码被明文写入日志
        let logUrl = req.url.split("&j=")[0].replace(/password=[^&]*/g, "password=***")
        logger.info("API " + req.method + " " + logUrl)
    }
    next()
})


app.get('/api/dlsf/ping', (req, res) => {
    res.json({ "DLSF_SUCCESS": true, "time": Date.now() })
})

app.get('/api/dlsf/runner/status', (req, res) => {
    res.json({ "DLSF_SUCCESS": true, "state": runner.getPublicState() })
})

app.post('/api/dlsf/runner/config', (req, res) => {
    const state = runner.updateConfig(req.body || {})
    res.json({ "DLSF_SUCCESS": true, "state": state })
})

app.post('/api/dlsf/runner/start', async (req, res) => {
    const result = await runner.start(req.body || {})
    res.json({ "DLSF_SUCCESS": result.ok, "message": result.message, "state": runner.getPublicState() })
})

app.post('/api/dlsf/runner/stop', (req, res) => {
    const state = runner.stop()
    res.json({ "DLSF_SUCCESS": true, "state": state })
})

app.get('/api/studentui/initstudinfo', async (req, res) => {
    res.json(await dhuClient.initStudInfo(getQueryCookie(req)))
})

app.get('/api/selectcourse/initACC', async (req, res) => {
    res.json(await dhuClient.initACC(getQueryCookie(req), req.query.courseCode))
})

app.post('/api/selectcourse/scSubmit', async (req, res) => {
    res.json(await dhuClient.scSubmit(getQueryCookie(req), req.query.cttId))
})

//退课接口
app.post('/api/selectcourse/cancelSC', async (req, res) => {
    res.json(await dhuClient.cancelSC(getQueryCookie(req), {
        courseCode: req.query.courseCode,
        classNo: req.query.classNo,
        cancelType: req.query.cancelType || "1"
    }))
})

app.get('/api/common/semesterSS', async (req, res) => {
    res.json(await dhuClient.semesterSS(getQueryCookie(req)))
})

app.get('/api/StudentCourseTable/getData', async (req, res) => {
    res.json(await dhuClient.getCourseTable(getQueryCookie(req), {
        studentCode: req.query.studentCode,
        yearTermId: req.query.yearTermId,
        yearTermName: req.query.yearTermName
    }))
})

app.get('/api/PublicQuery/getSelectCourseTermList', async (req, res) => {
    res.json(await dhuClient.getSelectCourseTermList(getQueryCookie(req), req.query.termId))
})

app.get('/api/selectcourse/initSelCourses', async (req, res) => {
    res.json(await dhuClient.initSelCourses(getQueryCookie(req)))
})

app.get('/api/dlsf/loginGetToken', async (req, res) => {
    const result = await dhuClient.loginGetToken(req.query.username, req.query.password)
    res.json(result)
})

const git = simpleGit()

app.get('/api/dlsf/version', async (req, res) => {
    try {
        const log = await git.log()
        const currentCommit = log.latest.hash
        res.json({ "currentVersion": currentCommit })
    } catch (err) {
        logger.warn("当前环境未安装 Git，自动更新检查功能将不会生效")
        res.status(500).json({ "DLSF_SUCCESS": false })
    }
})

app.get("/", (req, res) => {
    ejs.renderFile("./views/index/index.ejs").then(html => {
        res.send(html)
    })
})

app.use(express.static('public'))

const httpServer = app.listen(port, () => {
    logger.info("DLSF 已启动：http://localhost:" + port)
    if (runner.shouldAutoStart() || autoStartArg) {
        logger.info("检测到自动启动配置，正在启动后端任务...")
        runner.start().then((result) => {
            if (result.ok) {
                logger.info(`后端任务自动启动成功：${result.message}`)
            } else {
                logger.warn(`后端任务未能自动启动：${result.message}`)
            }
        }).catch((err) => {
            logger.error("后端任务自动启动异常：", err)
        })
    }
})


class EventTrigger {
    constructor() {
        this.events = {}
    }

    on(eventName, callback) {
        if (!this.events[eventName]) {
            this.events[eventName] = []
        }
        this.events[eventName].push(callback)
    }

    trigger(eventName, ...args) {
        if (this.events[eventName]) {
            this.events[eventName].forEach(callback => {
                callback(...args)
            })
        }
    }

    off(eventName, callback) {
        if (this.events[eventName]) {
            this.events[eventName] = this.events[eventName].filter(cb => cb !== callback)
        }
    }
}

const wsEvent = new EventTrigger()

const wss = new WebSocket.Server({ port: port + 1 })

logger.info("DLSF WebSocket 已启动：http://localhost:" + (port + 1))

const wsClients = new Set()

wss.on('error', (err) => {
    logger.error('WebSocket 服务异常：', err)
})

wss.on('connection', (ws) => {
    ws.isAlive = true
    wsClients.add(ws)
    ws.send(JSON.stringify({ "type": "dlsf-ws-ready" }))
    ws.send(JSON.stringify({ "type": "runner-state", "data": runner.getPublicState() }))

    ws.on('pong', () => {
        ws.isAlive = true
    })

    ws.on('close', () => {
        wsClients.delete(ws)
    })

    ws.on('message', (message) => {
        wsEvent.trigger("message", message)
    })
})

const wsHeartbeatTimer = setInterval(() => {
    wsClients.forEach((ws) => {
        if (ws.isAlive === false) {
            wsClients.delete(ws)
            ws.terminate()
            return
        }
        ws.isAlive = false
        ws.ping()
    })
}, 30000)

wss.on('close', () => {
    clearInterval(wsHeartbeatTimer)
})

function wsBroadcast(message) {
    wsClients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
            client.send(message)
        }
    })
}



let isShuttingDown = false
function handleGracefulShutdown(signal) {
    if (isShuttingDown) {
        return
    }
    isShuttingDown = true
    logger.info(`收到 ${signal}，正在优雅关闭服务...`)
    runner.shutdown()
    clearInterval(wsHeartbeatTimer)
    wss.close(() => {
        httpServer.close(() => {
            process.exit(0)
        })
    })
    setTimeout(() => process.exit(0), 2000).unref()
}

process.on('SIGINT', () => handleGracefulShutdown('SIGINT'))
process.on('SIGTERM', () => handleGracefulShutdown('SIGTERM'))

if (config.auto_satart_browser == true && process.env.DLSF_NO_BROWSER !== '1' && !noBrowserArg) {
    import("open").then((open) => {
        logger.info("正在启动浏览器...")
        return open.default('http://localhost:' + port)
    }).catch((err) => {
        logger.warn("自动启动浏览器失败：", err && err.message ? err.message : err)
    })
}

