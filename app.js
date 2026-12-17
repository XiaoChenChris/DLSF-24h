const express = require('express')
const simpleGit = require('simple-git')
const ejs = require('ejs')
const log4js = require('log4js')
const yaml = require('yaml')
const fs = require('fs')
const WebSocket = require('ws')
const axios = require('axios')
const forge = require('node-forge')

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

const JWGL_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36'

async function fetchWithTimeout(url, options = {}, timeoutMs = requestTimeoutMs) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
        return await fetch(url, { ...options, signal: controller.signal })
    } finally {
        clearTimeout(timer)
    }
}

function buildJwglHeaders(req, extraHeaders = {}) {
    return {
        'Cookie': `JSESSIONID=${req.query.j};newjwgl=${req.query.a};`,
        'User-Agent': JWGL_USER_AGENT,
        'Host': 'jwgl.dhu.edu.cn',
        ...extraHeaders
    }
}

async function proxyJwglJson(res, url, routeLabel, fetchOptions, okLogMeta) {
    try {
        const response = await fetchWithTimeout(url, fetchOptions)
        const result = await response.text()
        try {
            const j = JSON.parse(result)
            if (okLogMeta) {
                logger.info(`API OK ${routeLabel}`, okLogMeta)
            } else {
                logger.info(`API OK ${routeLabel}`)
            }
            res.json(j)
        } catch (error) {
            logger.error(`${routeLabel} 解析 JSON 失败：`)
            console.log(error)
            res.json({ "DLSF_SUCCESS": false })
        }
    } catch (error) {
        logger.error(`${routeLabel} 请求失败：`)
        console.log(error)
        res.json({ "DLSF_SUCCESS": false })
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

app.get('/api/studentui/initstudinfo', (req, res) => {
    proxyJwglJson(
        res,
        "https://jwgl.dhu.edu.cn/dhu/studentui/initstudinfo",
        "/api/studentui/initstudinfo",
        { method: 'POST', headers: buildJwglHeaders(req) }
    )
})

app.get('/api/selectcourse/initACC', (req, res) => {
    proxyJwglJson(
        res,
        "https://jwgl.dhu.edu.cn/dhu/selectcourse/initACC?courseCode=" + req.query.courseCode,
        "/api/selectcourse/initACC",
        { method: 'POST', headers: buildJwglHeaders(req) },
        { "courseCode": req.query.courseCode }
    )
})

app.post('/api/selectcourse/scSubmit', (req, res) => {
    proxyJwglJson(
        res,
        "https://jwgl.dhu.edu.cn/dhu/selectcourse/scSubmit?cttId=" + req.query.cttId,
        "/api/selectcourse/scSubmit",
        { method: 'POST', headers: buildJwglHeaders(req) },
        { "cttId": req.query.cttId }
    )
})

//退课接口
app.post('/api/selectcourse/cancelSC', (req, res) => {
    const body = new URLSearchParams({
        courseCode: req.query.courseCode,
        classNo: req.query.classNo,
        cancelType: req.query.cancelType || "1"
    }).toString()

    proxyJwglJson(
        res,
        "https://jwgl.dhu.edu.cn/dhu/selectcourse/cancelSC",
        "/api/selectcourse/cancelSC",
        {
            method: 'POST',
            headers: buildJwglHeaders(req, {
                'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
                'X-Requested-With': 'XMLHttpRequest',
                'Origin': 'https://jwgl.dhu.edu.cn',
                'Referer': 'https://jwgl.dhu.edu.cn/dhu/selectcourse/toSSC'
            }),
            body: body
        },
        {
            "courseCode": req.query.courseCode,
            "classNo": req.query.classNo
        }
    )
})

app.get('/api/common/semesterSS', (req, res) => {
    proxyJwglJson(
        res,
        "https://jwgl.dhu.edu.cn/dhu/common/semesterSS?ordered=true&sortType=desc",
        "/api/common/semesterSS",
        { method: 'POST', headers: buildJwglHeaders(req) }
    )
})

app.get('/api/StudentCourseTable/getData', (req, res) => {
    proxyJwglJson(
        res,
        `https://jwgl.dhu.edu.cn/dhu/StudentCourseTable/getData?studentCode=${req.query.studentCode}&yearTermId=${req.query.yearTermId}&yearTermName=${req.query.yearTermName}`,
        "/api/StudentCourseTable/getData",
        { method: 'POST', headers: buildJwglHeaders(req) },
        { "studentCode": req.query.studentCode, "yearTermId": req.query.yearTermId, "yearTermName": req.query.yearTermName }
    )
})

app.get('/api/PublicQuery/getSelectCourseTermList', (req, res) => {
    proxyJwglJson(
        res,
        `https://jwgl.dhu.edu.cn/dhu/PublicQuery/getSelectCourseTermList?termId=${req.query.termId}&iDisplayStart=${0}&iDisplayLength=${10000}`,
        "/api/PublicQuery/getSelectCourseTermList",
        { method: 'POST', headers: buildJwglHeaders(req) },
        { "termId": req.query.termId }
    )
})

app.get('/api/selectcourse/initSelCourses', (req, res) => {
    proxyJwglJson(
        res,
        `https://jwgl.dhu.edu.cn/dhu/selectcourse/initSelCourses`,
        "/api/selectcourse/initSelCourses",
        { method: 'POST', headers: buildJwglHeaders(req) }
    )
})

app.get('/api/dlsf/loginGetToken', async (req, res) => {
    const username = typeof req.query.username === 'string' ? req.query.username.trim() : ''
    const password = typeof req.query.password === 'string' ? req.query.password : ''

    if (!username || !password) {
        res.json({ "DLSF_SUCCESS": false, "authError": true, "message": "用户名或密码为空" })
        return
    }

    try {
        // STEP 1
        logger.debug("CAS STEP 1")
        const casApp = "gateway"
        const ts1 = Date.now()
        logger.debug(`GET Policy PROCESS: https://cas.dhu.edu.cn/esc-sso/authn/policy?_=${ts1}&app=${casApp}`)
        const policyResp = await axios.get(`https://cas.dhu.edu.cn/esc-sso/authn/policy?_=${ts1}&app=${casApp}`, {
            timeout: requestTimeoutMs
        })
        const policy = policyResp.data
        const param = policy && policy.data && policy.data.param
        if (!param || !param.publicKey || !param.publicKeyId) {
            logger.error("GET Policy 响应缺少公钥参数")
            res.json({ "DLSF_SUCCESS": false, "authError": false, "message": "CAS 登录响应异常，稍后重试" })
            return
        }
        logger.info(`GET Policy OK`)
        const { publicKey, publicKeyId } = param
        logger.debug(`Public Key: ${publicKey}`)
        logger.debug(`Public Key ID: ${publicKeyId}`)

        // STEP 2
        logger.debug("CAS STEP 2")
        const pem = `-----BEGIN PUBLIC KEY-----\n${publicKey.match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----`
        logger.debug(`PEM:\n`, pem)
        const pubKey = forge.pki.publicKeyFromPem(pem)
        const encryptedBytes = pubKey.encrypt(password, 'RSAES-PKCS1-V1_5')
        const encryptedBase64 = forge.util.encode64(encryptedBytes)
        logger.info("Encrypted Password: ", encryptedBase64)

        // STEP 3
        logger.debug("CAS STEP 3")
        const ts2 = Date.now()
        const data = {
            "authType": "webLocalAuth",
            "dataField": {
                "username": username,
                "password": encryptedBase64,
                "publicKeyId": publicKeyId
            },
            "extendField": {
                "app": casApp
            }
        }
        const loginResp = await axios.post(`https://cas.dhu.edu.cn/esc-sso/authn/login?_=${ts2}`, data, {
            timeout: requestTimeoutMs
        })
        const result = loginResp.data
        logger.info(`POST Login Result: `, result)

        if (result && result.code == "IAM031006") {
            logger.error("Wrong Username or Password")
            res.json({ "DLSF_SUCCESS": false, "authError": true, "message": "用户名或密码错误" })
            return
        }

        let cookieHeader = ''
        if (Array.isArray(loginResp.headers['set-cookie'])) {
            cookieHeader = loginResp.headers['set-cookie']
                .map(cookie => cookie.split(';')[0])
                .join('; ')
        }
        logger.debug(`Cookies: ${cookieHeader}`)

        // STEP 4
        const casResp = await axios.get('https://cas.dhu.edu.cn/esc-sso/login', {
            maxRedirects: 0,
            validateStatus: () => true,
            timeout: requestTimeoutMs,
            params: {
                'service': 'https://jwgl.dhu.edu.cn/dhu/casLogin'
            },
            headers: {
                'Cookie': cookieHeader
            }
        })

        const ticketLocation = casResp.headers && casResp.headers.location
        if (!ticketLocation) {
            logger.error("CAS 未返回重定向 Ticket")
            res.json({ "DLSF_SUCCESS": false, "authError": false, "message": "自动登陆失败，请手动填写 Cookie。" })
            return
        }
        logger.debug(`Ticket: ${ticketLocation}`)

        // STEP 5
        const finalResp = await axios.get(ticketLocation, {
            maxRedirects: 0,
            validateStatus: () => true,
            timeout: requestTimeoutMs
        })
        const setCookie = finalResp.headers && finalResp.headers['set-cookie']
        logger.debug(`Final Cookies: ${setCookie}`)

        if (Array.isArray(setCookie)) {
            const jsessionMatch = setCookie.map(c => c.match(/JSESSIONID=([^;]+)/)).find(Boolean)
            const newjwglMatch = setCookie.map(c => c.match(/newjwgl=([^;]+)/)).find(Boolean)
            if (jsessionMatch && newjwglMatch) {
                const JSESSIONID = jsessionMatch[1]
                const array = newjwglMatch[1]
                logger.debug(`JSESSIONID: ${JSESSIONID}`)
                logger.debug(`Array(newjwgl): ${array}`)
                logger.info(`Login Success!`)
                res.json({ "DLSF_SUCCESS": true, "JSESSIONID": JSESSIONID, "array": array })
                return
            }
        }

        logger.error("获取 JSESSIONID 或 newjwgl 失败")
        res.json({ "DLSF_SUCCESS": false, "authError": false, "message": "自动登陆失败，请手动填写 Cookie。" })
    } catch (error) {
        logger.error(`CAS LOGIN ERROR: ${error && error.message ? error.message : error}`)
        if (!res.headersSent) {
            res.json({ "DLSF_SUCCESS": false, "authError": false, "message": "CAS 登录请求异常，稍后重试" })
        }
    }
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

app.listen(port, () => {
    logger.info("DLSF 已启动：http://localhost:" + port)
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



if (config.auto_satart_browser == true && process.env.DLSF_NO_BROWSER !== '1') {
    import("open").then((open) => {
        logger.info("正在启动浏览器...")
        return open.default('http://localhost:' + port)
    }).catch((err) => {
        logger.warn("自动启动浏览器失败：", err && err.message ? err.message : err)
    })
}

