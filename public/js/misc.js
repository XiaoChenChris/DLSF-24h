function isNumeric(str) {
    if (typeof str !== "string") return false
    return !isNaN(str) && !isNaN(parseFloat(str))
}

// 版本检查
if (localStorage.getItem("DLSF_checkupdate") == "true") {
    api("/dlsf/version").then(async result => {
        document.getElementById("version-current").innerText = result.currentVersion
        const versionCurrent = result.currentVersion.slice(0, 7)
        try {
            const response = await fetch(`https://api.github.com/repos/Ltfjx/DLSF/commits`)
            const data = await response.json()
            document.getElementById("version-latest").innerText = data[0].sha
            const versionLatest = data[0].sha.slice(0, 7)
            if (versionCurrent != versionLatest) {
                mdui.snackbar({
                    message: `检测到新版本 ${versionCurrent} -> ${versionLatest}，请前往 Github 获取更新。`,
                    placement: "top"
                })
            }
        } catch (error) {
            console.error('Error fetching latest commit hash:', error)
        }
    })
}


// 心跳包

let ws = null
let wsReconnectTimer = null

function getWebSocketUrl() {
    const protocol = window.location.protocol === "https:" ? "wss" : "ws"
    const hostname = window.location.hostname
    const portNum = window.location.port ? parseInt(window.location.port, 10) : (protocol === "wss" ? 443 : 80)
    const wsPort = window.location.port ? portNum + 1 : portNum
    return `${protocol}://${hostname}:${wsPort}`
}

function scheduleWebSocketReconnect() {
    if (wsReconnectTimer) {
        return
    }
    wsReconnectTimer = setTimeout(() => {
        wsReconnectTimer = null
        connectWebSocket()
    }, 3000)
}

function connectWebSocket() {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        return
    }

    const socket = new WebSocket(getWebSocketUrl())
    ws = socket

    socket.onopen = () => {
        console.log('连接到 WebSocket 服务器')
        if (wsReconnectTimer) {
            clearTimeout(wsReconnectTimer)
            wsReconnectTimer = null
        }
        document.getElementById("dialog-backend-disconnected").open = false
    }

    socket.onclose = () => {
        console.log('WebSocket 连接关闭，尝试重新连接')
        document.getElementById("dialog-backend-disconnected").open = true
        scheduleWebSocketReconnect()
    }

    socket.onerror = () => {
        if (socket.readyState !== WebSocket.CLOSED) {
            socket.close()
        }
    }

    socket.onmessage = (event) => {
        try {
            const data = JSON.parse(event.data)
            if (data.type == "workwechat-verify") {
                dialogWorkWechatVerifyOpen()
            } else if (data.type == "runner-state" && typeof renderBackendRunnerState === "function") {
                renderBackendRunnerState(data.data)
            }
        } catch (error) {
            console.warn('WebSocket 消息解析失败', error)
        }
    }
}

connectWebSocket()


// 通用消息条
function showMessage(message, position = "bottom-end") {
    mdui.snackbar({
        message: message,
        closeable: true,
        placement: position
    })
}

// DLSF-CLI 脚本生成
function generateCli() {
    let _ = []
    _.push("dlsf-cli")
    targetList.forEach(target => {
        _.push("-t")
        _.push(`${target.courseCode}:${target.id}`)
    })
    const cookie = JSON.parse(localStorage.getItem("DLSF_cookie"))
    _.push("-j")
    _.push(cookie.JSESSIONID)
    _.push("-n")
    _.push(cookie.array)
    _.push("-i")
    _.push(interval / 1000)
    checkIfFull ? "" : _.push("--nc")
    _.push("-a")
    _.push(document.location + "api")
    document.getElementById("dialog-cli-generate-output").value = _.join(" ")
    document.getElementById("dialog-cli-generate").open = true
}

// 复制
function copyToClipboard(element) {
    const urlInput = document.querySelector(element)
    urlInput.select()
    document.execCommand('copy')
    mdui.snackbar({ "message": "复制成功" })
}


async function measureTime(fn, ...args) {
    const isAsync = fn.constructor.name === 'AsyncFunction'
    const start = performance.now()

    let result
    if (isAsync) {
        result = await fn(...args)
    } else {
        result = fn(...args)
    }

    const end = performance.now()
    console.log(`${fn.name || 'anonymous'} 执行耗时: ${(end - start).toFixed(3)} ms`)
    return result
}