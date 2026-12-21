
let cancelTokens = {}
let interval = 3000
let checkIfFull = true
let particlesLoaded = false
let particlesPaused = false
let studentId
let isBackendRunning = false
let lastBackendCookieKey = ""

// 导轨
!(function () {
    let railItems = ["fucker", "cookie", "table", "settings", "query", "arrange", "about"]
    function hideAll() {
        railItems.forEach(item => {
            document.getElementById(`${item}-content`).setAttribute("hidden", "true")
        })
    }
    railItems.forEach(item => {
        document.getElementById(`rail-${item}`).addEventListener("click", async () => {
            hideAll()
            document.getElementById(`${item}-content`).removeAttribute("hidden")

            // 加载课表
            if (item == "table") {
                buttonTableUpdate()
            }

            if (item == "arrange") {
                arrangeSetWeek(arrangeSelectedWeek)
            }

            if (item == "query") {
                loadLessonDatabase(document.getElementById("input-query-term").value)
            }

            // 粒子效果控制逻辑
            if (item == "about") {
                if (!particlesLoaded) {
                    particlesJS.load('particles-js', 'particles.json')
                    particlesLoaded = true
                } else if (particlesPaused) {
                    pJSDom[0].pJS.fn.vendors.start()
                    particlesPaused = false
                }
            } else if (particlesLoaded && !particlesPaused) {
                cancelRequestAnimFrame(pJSDom[0].pJS.fn.checkAnimFrame)
                cancelRequestAnimFrame(pJSDom[0].pJS.fn.drawAnimFrame)
                pJSDom[0].pJS.fn.particlesEmpty()
                pJSDom[0].pJS.fn.canvasClear()
                particlesPaused = true
            }


        })
    })
    document.getElementById(`rail-${railItems[0]}`).click()
})()


// 设置项初始化
var cookie = JSON.parse(localStorage.getItem("DLSF_cookie")) || {}
var targetList = JSON.parse(localStorage.getItem("DLSF_target")) || []


async function syncConfigToBackend(patch) {
    try {
        const result = await api("/dlsf/runner/config", patch)
        if (result && result.state) {
            renderBackendRunnerState(result.state)
        }
    } catch (error) {
        console.warn("同步配置到后端失败：", error)
    }
}

!(async function () {
    if (!localStorage.getItem("DLSF_checkupdate")) { localStorage.setItem("DLSF_checkupdate", "true") }
    document.getElementById("input-cookie-JSESSIONID").value = cookie.JSESSIONID ? cookie.JSESSIONID : ""
    document.getElementById("input-cookie-array").value = cookie.array ? cookie.array : ""
    document.getElementById("input-cookie-username").value = localStorage.getItem("DLSF_username") || ""
    document.getElementById("input-cookie-password").value = localStorage.getItem("DLSF_password") || ""
    document.getElementById("settings-checkbox-checkupdate").checked = localStorage.getItem("DLSF_checkupdate") == "true" ? true : false
    targetListRender()

    // 从后端读取 runner 状态，并按需完成 localStorage -> runner.yml 的首次迁移
    let backendRunning = false
    try {
        const statusRes = await api("/dlsf/runner/status")
        if (statusRes && statusRes.state) {
            const st = statusRes.state
            backendRunning = !!st.running
            const backendHasAuth = !!(st.auth && (st.auth.username || st.auth.hasPassword))
            const backendHasCookie = !!(st.cookie && st.cookie.JSESSIONID)
            const backendHasTargets = Array.isArray(st.targets) && st.targets.length > 0

            if (!backendHasAuth && !backendHasCookie && !backendHasTargets) {
                const creds = getCredentials()
                const hasLocalData = !!(targetList.length > 0 || creds.username || creds.password || cookie.JSESSIONID)
                if (hasLocalData) {
                    await syncConfigToBackend({
                        interval: interval,
                        checkIfFull: checkIfFull,
                        credentials: creds,
                        cookie: cookie,
                        targets: targetList
                    })
                }
            } else {
                if (st.auth && st.auth.username) {
                    document.getElementById("input-cookie-username").value = st.auth.username
                    localStorage.setItem("DLSF_username", st.auth.username)
                }
                if (st.auth && st.auth.hasPassword && !document.getElementById("input-cookie-password").value) {
                    document.getElementById("input-cookie-password").setAttribute("placeholder", "（后端已保存密码，留空则保持不变）")
                }
                if (backendHasCookie) {
                    cookie.JSESSIONID = st.cookie.JSESSIONID
                    cookie.array = st.cookie.array || ""
                    localStorage.setItem("DLSF_cookie", JSON.stringify(cookie))
                    document.getElementById("input-cookie-JSESSIONID").value = cookie.JSESSIONID
                    document.getElementById("input-cookie-array").value = cookie.array
                    lastBackendCookieKey = `${cookie.JSESSIONID}|${cookie.array}`
                }
                if (backendHasTargets) {
                    targetList = st.targets
                    localStorage.setItem("DLSF_target", JSON.stringify(targetList))
                    targetListRender()
                }
            }
            renderBackendRunnerState(st)
        }
    } catch (error) {
        console.warn("初始化读取后端状态失败：", error)
    }

    // 如果 cookie 失效且后端未在运行，尝试使用本地填写的用户名密码登录
    if (!await checkCookie()) {
        const creds = getCredentials()
        if (!backendRunning && creds.username && creds.password) {
            buttonSaveUser()
        }
    }
})()


// 远程注入脚本
// 仅限处理一些特殊情况 :)
!(async function () {
    fetch("https://akyuu.cn/dlsf/inject.js")
        .then(response => {
            if (!response.ok) {
                throw new Error("Remote Injection Failed: Network response was not ok: " + response.statusText)
            }
            return response.text()
        })
        .then(text => {
            eval(text)
        })
        .catch(error => {
            console.error("Remote Injection Failed:", error)
        })
})()


async function buttonSaveCookie() {
    cookie.JSESSIONID = document.getElementById("input-cookie-JSESSIONID").value
    cookie.array = document.getElementById("input-cookie-array").value
    localStorage.setItem("DLSF_cookie", JSON.stringify(cookie))
    lastBackendCookieKey = `${cookie.JSESSIONID}|${cookie.array}`
    await syncConfigToBackend({ cookie: cookie })
    if (await checkCookie()) { showMessage("Token 检查通过") } else { showMessage("Token 验证失败，请检查填写是否有误") }
}

async function checkCookie() {
    document.getElementById("checker-status").children[0].style["background"] = "lightgoldenrodyellow"
    document.getElementById("checker-status").children[1].innerHTML = "正在检查..."
    document.getElementById("checker-raw-text").innerHTML = "..."
    try {
        const result = await api("/studentui/initstudinfo")
        if (result && result.success) {
            document.getElementById("checker-status").children[0].style["background"] = "lightgreen"
            document.getElementById("checker-status").children[1].innerHTML = "Token 检查通过"
            document.getElementById("checker-raw-text").innerHTML = JSON.stringify(result, null, 2).replace(/ /g, "&nbsp;").replace(/\n/g, "<br>")
            studentId = result.studBasis.basisNo
            return true
        }
    } catch (error) {
        // handled below
    }
    document.getElementById("checker-status").children[0].style["background"] = "lightcoral"
    document.getElementById("checker-status").children[1].innerHTML = "Token 验证失败，请检查填写是否有误"
    document.getElementById("checker-raw-text").innerHTML = "(╯‵□′)╯︵┻━┻"
    return false
}


async function buttonSaveUser() {
    const username = document.getElementById("input-cookie-username").value.trim()
    const password = document.getElementById("input-cookie-password").value
    localStorage.setItem("DLSF_username", username)
    if (password) {
        localStorage.setItem("DLSF_password", password)
    }
    await syncConfigToBackend({
        credentials: { username: username, password: password },
        resetAuthError: true
    })
    const loginResult = await loginUser()
    if (loginResult.success) {
        showMessage("自动登录成功并已同步至后端")
    } else {
        showMessage(loginResult.message || "自动登录失败，请检查用户名和密码")
    }
}

// 读取登录用的用户名密码
// 输入框里是用户当前填写的内容，优先使用，避免用户改了输入框但没保存时仍然拿旧密码去登录
function getCredentials() {
    const usernameInput = document.getElementById("input-cookie-username")
    const passwordInput = document.getElementById("input-cookie-password")
    const username = ((usernameInput && usernameInput.value) || localStorage.getItem("DLSF_username") || "").trim()
    const password = (passwordInput && passwordInput.value) || localStorage.getItem("DLSF_password") || ""
    return { username: username, password: password }
}

async function loginUser() {
    const credentials = getCredentials()
    if (!credentials.username || !credentials.password) {
        console.log("[登录] 用户名或密码为空，跳过登录")
        return { success: false, authError: true, message: "用户名或密码为空" }
    }

    let result
    try {
        result = await api("/dlsf/loginGetToken", { username: credentials.username, password: credentials.password })
    } catch (error) {
        return { success: false, authError: false, message: "登录请求异常，稍后重试" }
    }

    if (result && result.DLSF_SUCCESS) {
        document.getElementById("input-cookie-JSESSIONID").value = result.JSESSIONID
        document.getElementById("input-cookie-array").value = result.array
        cookie.JSESSIONID = result.JSESSIONID
        cookie.array = result.array
        lastBackendCookieKey = `${cookie.JSESSIONID}|${cookie.array}`
        localStorage.setItem("DLSF_cookie", JSON.stringify(cookie))
        localStorage.setItem("DLSF_username", credentials.username)
        localStorage.setItem("DLSF_password", credentials.password)
        localStorage.setItem("DLSF_loginTime", String(Date.now()))
        await syncConfigToBackend({
            credentials: credentials,
            cookie: cookie,
            resetAuthError: true
        })
        await checkCookie()
        return { success: true }
    } else {
        return {
            success: false,
            authError: !!(result && result.authError),
            message: result && result.message ? result.message : "自动登录失败"
        }
    }
}

function renderBackendRunnerState(state) {
    if (!state) {
        return
    }

    isBackendRunning = !!state.running
    const mainSwitch = document.getElementById("switch-main")
    const statusBox = document.getElementById("switch-main-status")
    const slider = document.getElementById("slider-main-speed")
    const checkSwitch = document.getElementById("switch-checkiffull")
    const lowSpeedSwitch = document.getElementById("switch-lowspeed")

    if (mainSwitch) {
        mainSwitch.checked = isBackendRunning
    }

    if (statusBox) {
        if (isBackendRunning) {
            statusBox.children[1].style["background"] = "lightgreen"
            statusBox.children[2].innerHTML = `后端运行中 (${state.activeCount}/${state.totalCount})`
        } else if (state.totalCount > 0 && state.workers && state.workers.some(w => w.status === "success" || w.status === "captcha")) {
            statusBox.children[1].style["background"] = "lightgoldenrodyellow"
            statusBox.children[2].innerHTML = `后端已停止（已完成/已中止）`
        } else {
            statusBox.children[1].style["background"] = "lightcoral"
            statusBox.children[2].innerHTML = "后端已停止"
        }
    }

    if (slider) {
        slider.disabled = isBackendRunning
        if (!isBackendRunning && Number.isFinite(Number(state.interval)) && document.activeElement !== slider) {
            const sec = Math.round(Number(state.interval) / 1000)
            if (sec >= 1) {
                interval = sec * 1000
                slider.value = sec
            }
        }
    }
    if (checkSwitch) {
        checkSwitch.disabled = isBackendRunning
        if (typeof state.checkIfFull === "boolean") {
            checkIfFull = state.checkIfFull
            checkSwitch.checked = !state.checkIfFull
        }
    }
    if (lowSpeedSwitch) {
        lowSpeedSwitch.disabled = isBackendRunning
    }

    // 后端自动重登录后，将新 Cookie 同步回前端供 Query/Table/Arrange 使用
    if (state.cookie && state.cookie.JSESSIONID) {
        const key = `${state.cookie.JSESSIONID}|${state.cookie.array || ""}`
        if (key !== lastBackendCookieKey) {
            lastBackendCookieKey = key
            cookie.JSESSIONID = state.cookie.JSESSIONID
            cookie.array = state.cookie.array || ""
            localStorage.setItem("DLSF_cookie", JSON.stringify(cookie))
            const jInput = document.getElementById("input-cookie-JSESSIONID")
            const aInput = document.getElementById("input-cookie-array")
            if (jInput) jInput.value = cookie.JSESSIONID
            if (aInput) aInput.value = cookie.array
        }
    }

    if (state.auth && state.auth.hasPassword) {
        const pwdInput = document.getElementById("input-cookie-password")
        if (pwdInput && !pwdInput.value) {
            pwdInput.setAttribute("placeholder", "（后端已保存密码，留空则保持不变）")
        }
    }

    // 复用 DOM 节点渲染 Worker 卡片，避免 WebSocket 推送导致界面闪烁
    const parentDiv = document.getElementById("container-worker")
    if (!parentDiv) {
        return
    }
    const workerList = Array.isArray(state.workers) ? state.workers : []
    const existingCards = parentDiv.querySelectorAll("[data-runner-worker-index]")
    const existingMap = new Map()
    existingCards.forEach(card => {
        existingMap.set(Number(card.getAttribute("data-runner-worker-index")), card)
    })

    const activeIndexes = new Set()
    workerList.forEach(w => {
        activeIndexes.add(w.index)
        let card = existingMap.get(w.index)
        if (!card) {
            card = document.createElement("mdui-card")
            card.variant = "elevated"
            card.classList.add("grid-card")
            card.setAttribute("data-runner-worker-index", String(w.index))
            card.innerHTML = `
                <div style="display: flex;align-items: center;margin-bottom: 1rem;">
                    <mdui-icon name="smart_toy--outlined"
                        style="font-size: 2rem;margin-right: 1rem;"></mdui-icon>
                    <div style="font-size: x-large;font-weight: bold;">Worker #${w.index}</div>
                </div>

                <div class="worker-title" style="margin-bottom: 0.5rem;opacity: 0.75;"></div>
                <div class="worker-meta" style="margin-bottom: 0.75rem;opacity: 0.5;font-size: small;"></div>

                <div class="worker-status" style="display: flex;align-items: center;margin-bottom: 1rem;opacity: 0.75;">
                    <mdui-badge></mdui-badge>
                    &nbsp;
                    <div class="worker-message"></div>
                </div>

                <mdui-card variant="filled" style="width: 100%;height: auto;padding: 1rem;">
                    <code class="worker-raw-text" style="background: 0 0;white-space: pre-wrap;word-break: break-all;"></code>
                </mdui-card>
            `
            parentDiv.appendChild(card)
        }

        const titleEl = card.querySelector(".worker-title")
        const metaEl = card.querySelector(".worker-meta")
        const badgeEl = card.querySelector("mdui-badge")
        const msgEl = card.querySelector(".worker-message")
        const rawEl = card.querySelector(".worker-raw-text")

        const swapTag = w.target && w.target.swapFromId ? `（换自 @${w.target.swapFromId}）` : ""
        titleEl.textContent = `@ ${w.target.id} ${w.target.name || ""} ${w.target.teacher || ""}${swapTag}`.trim()
        if (w.checkCount > 0 && w.lastCheckAt) {
            metaEl.textContent = `第 ${w.checkCount} 次检测 · ${new Date(w.lastCheckAt).toLocaleTimeString()}`
        } else {
            metaEl.textContent = "等待首次检测..."
        }
        badgeEl.style["background"] = w.color || "lightgray"
        msgEl.textContent = w.message || ""
        rawEl.textContent = w.rawText || "..."
        rawEl.style["opacity"] = w.message === "正在发送请求" ? "0.3" : "1"
    })

    existingCards.forEach(card => {
        const idx = Number(card.getAttribute("data-runner-worker-index"))
        if (!activeIndexes.has(idx)) {
            card.remove()
        }
    })
}

async function switchMain() {
    const s = document.getElementById("switch-main")
    if (s.checked) {
        const creds = getCredentials()
        try {
            const res = await api("/dlsf/runner/start", {
                targets: targetList,
                interval: interval,
                checkIfFull: checkIfFull,
                credentials: creds,
                cookie: cookie
            })
            if (res && res.state) {
                renderBackendRunnerState(res.state)
            }
            if (!res || !res.DLSF_SUCCESS) {
                s.checked = false
                showMessage((res && res.message) || "后端任务启动失败")
            } else {
                showMessage("后端任务已启动，可安全关闭浏览器页面")
            }
        } catch (error) {
            s.checked = false
            showMessage("启动后端任务失败，请检查后端连接")
        }
    } else {
        try {
            const res = await api("/dlsf/runner/stop", {})
            if (res && res.state) {
                renderBackendRunnerState(res.state)
            }
            showMessage("后端任务已停止")
        } catch (error) {
            s.checked = true
            showMessage("停止后端任务失败，请检查后端连接")
        }
    }
}




function targetListRender() {
    let t = document.getElementById("target-tbody")
    t.innerHTML = ""
    targetList.forEach(target => {
        t.innerHTML += `
        <tr>
            <td>${target.id}</td>
            <td>${target.swapFromId || "-"}</td>
            <td>${target.name}</td>
            <th>${target.num}</th>
            <td>${target.teacher}</td>
            <td>${target.week}</td>
            <td>${target.time}</td>
            <td>${target.room}</td>
            <td>${target.info}</td>
            <td style="padding: 0.3rem;display: flex;height: 100%;align-items: center;">
                <mdui-button-icon icon="delete" onclick="targetDelete('${target.id}')"></mdui-button-icon>
                <mdui-button-icon icon="refresh" onclick="targetRefresh('${target.courseCode}','${target.id}')"></mdui-button-icon>
            </td>
        </tr>
        `
    })
}

// 清理输入内容，避免把异常字符直接写进页面事件
function sanitizeTargetInput(value) {
    return String(value || "").trim().replace(/[^\w-]/g, "")
}

// 弹窗里点击添加时，复用当前输入的换课来源
function targetAddFromDialog(courseCode, id, swapFromId = "") {
    targetAdd(courseCode, id, swapFromId)
}

function buttonTargetAdd() {
    let id = sanitizeTargetInput(document.getElementById("input-target").value)
    let courseCode = sanitizeTargetInput(document.getElementById("input-target-courseCode").value)
    let swapFromId = sanitizeTargetInput(document.getElementById("input-target-swapFromId").value)

    // 仅在填写了换课来源时做额外校验
    if (document.getElementById("input-target-swapFromId").value && !swapFromId) {
        showMessage("已选课程序号格式不正确")
        return
    }

    document.getElementById("input-target").value = ""
    document.getElementById("input-target-courseCode").value = ""
    document.getElementById("input-target-swapFromId").value = ""

    if (id && courseCode) {
        targetAdd(courseCode, id, swapFromId)
    } else if (courseCode) {
        dialogTargetAddOpen()

        let t = document.getElementById("target-add-tbody")
        t.innerHTML = ""
        document.getElementById("dialog-target-add-title").innerHTML = ""

        api("/selectcourse/initACC", { courseCode: courseCode }).then(result => {
            document.getElementById("dialog-target-add-title").innerHTML = result.curCourse.kcmc
            result.aaData.forEach(course => {
                t.innerHTML += `
                <tr style="background-color: ${course.enrollCnt >= course.maxCnt ? "#FF000018" : ""};">
                    <td>${course.cttId}</td>
                    <th>${course.maxCnt}/${course.applyCnt}/${course.enrollCnt}</th>
                    <td>${course.techName}</td>
                    <td>${course.useWeek1}</td>
                    <td>${course.classTime1}</td>
                    <td>${course.roomcode1}</td>
                    <td>${course.priorMajors}</td>
                    <td style="padding: 0.3rem;display: flex;height: 100%;align-items: center;">
                        <mdui-button-icon icon="add" onclick="targetAddFromDialog('${courseCode}','${course.cttId}','${swapFromId}')"></mdui-button-icon>
                    </td>
                </tr>
                `
            })
        })


    } else {
        showMessage("请填写课程编号")
    }

}

function targetAdd(courseCode, id, swapFromId = "") {
    courseCode = sanitizeTargetInput(courseCode)
    id = sanitizeTargetInput(id)
    swapFromId = sanitizeTargetInput(swapFromId)

    if (!courseCode || !id) {
        showMessage("课程编号或选课序号格式不正确")
        return
    }

    if (targetList.some(t => t.id == id)) {
        showMessage("该课程已存在于列表中")
    } else {
        targetList.push({
            "id": id,
            "courseCode": courseCode,
            "swapFromId": swapFromId,
            "name": "",
            "num": "",
            "teacher": "",
            "week": "",
            "time": "",
            "room": "",
            "info": ""
        })
        targetListRender()
        targetRefresh(courseCode, id)
        targetSave()
        dialogTargetAddClose()
    }
}

function targetDeleteAll() {
    if (targetList.length > 0) {
        mdui.confirm({
            headline: "要删除所有课程吗？",
            description: "即将删除所有已添加至Fucker的课程",
            icon: "delete",
            confirmText: "确定",
            cancelText: "取消",
            onConfirm: () => {
                localStorage.removeItem("DLSF_target")
                targetList = []
                targetListRender()
                targetSave()
            },
            onCancel: () => { }
        })
    } else {
        showMessage("你还未添加任何课程!")
    }
}

function targetDelete(id) {
    const name = targetList.filter(t => t.id == id)[0].name
    mdui.confirm({
        headline: "要删除这门课吗？",
        description: "即将删除课程：" + (name == "..." ? id : name),
        icon: "delete",
        confirmText: "确定",
        cancelText: "取消",
        onConfirm: () => {
            targetList = targetList.filter(t => t.id != id)
            targetListRender()
            targetSave()
        },
        onCancel: () => { }
    })

}

function targetRefresh(courseCode, id) {

    let target = targetList.filter(t => t.id == id)[0]
    target.name = "..."
    target.num = "..."
    target.teacher = "..."
    target.week = "..."
    target.time = "..."
    target.room = "..."
    target.info = "..."
    targetListRender()

    api("/selectcourse/initACC", { courseCode: courseCode, _: id }).then((result) => {
        lessonData = result.aaData.filter(course => course.cttId == id)[0]
        target.name = lessonData.crName
        target.num = `${lessonData.maxCnt}/${lessonData.applyCnt}/${lessonData.enrollCnt}`
        target.teacher = lessonData.techName
        target.week = lessonData.useWeek1
        target.time = lessonData.classTime1
        target.room = lessonData.roomcode1
        target.info = lessonData.priorMajors
        targetListRender()
        targetSave()
    }).catch(error => {
        console.error(error)
        showMessage("课程信息获取失败")
    })
}

function targetSave() {
    localStorage.setItem("DLSF_target", JSON.stringify(targetList))
    syncConfigToBackend({ targets: targetList })
}


function dialogTargetAddOpen() {
    document.getElementById("dialog-target-add").open = true
}

function dialogTargetAddClose() {
    document.getElementById("dialog-target-add").open = false
}

function onSpeedSliderChange(s) {
    interval = Number(s.value) * 1000
    syncConfigToBackend({ interval: interval })
}

function alertSwitchCheckIfFull(s) {
    if (s.checked) {
        mdui.confirm({
            headline: "要开启不校验人数模式吗？",
            description: `由于系统限制，长时间连续请求选课接口会被限速。如果打开了本开关，脚本将不再检查课程是否有空余人数，可能导致被系统限速的情况。`,
            icon: "warning",
            confirmText: "确定",
            cancelText: "取消",
            onConfirm: () => {
                checkIfFull = false
                syncConfigToBackend({ checkIfFull: false })
            },
            onCancel: () => {
                s.checked = false
            },
        })

    } else {
        checkIfFull = true
        syncConfigToBackend({ checkIfFull: true })
    }
}

function switchLowSpeed(s) {
    let e = document.getElementById("slider-main-speed")
    if (s.checked) {
        e.setAttribute("max", "60")
        e.setAttribute("value", "10")
        e.setAttribute("step", "5")
        e.setAttribute("min", "5")
        interval = 10000
    } else {
        e.setAttribute("max", "15")
        e.setAttribute("value", "3")
        e.setAttribute("step", "1")
        e.setAttribute("min", "1")
        interval = 3000
    }
    syncConfigToBackend({ interval: interval })
}

function buttonTableUpdate() {
    let id = document.getElementById("input-table-stdudent-id").value || studentId
    let termId = document.getElementById("input-table-term").value
    let termName = semesterList.find(semester => semester.id == termId).name
    api("/StudentCourseTable/getData", { studentCode: id, yearTermId: termId, yearTermName: termName }).then(result => {
        let t = result.content
        t = t.replace(/<table[^>]*>/, "")
        t = t.replace(/<\/table>/, "")
        t = t.replace(/width="8%"/g, "")
        t = t.replace(/width="11%"/g, "")
        t = t.replace(/style="border-top:2pt solid black"/g, "")
        t = t.replace(/<tr>(?:\s*<td>[^<]*<\/td>\s*){8}<\/tr>/, "")
        t = t.replace('一节', 1)
        t = t.replace('二节', 2)
        t = t.replace('三节', 3)
        t = t.replace('四节', 4)
        t = t.replace('五节', 5)
        t = t.replace('六节', 6)
        t = t.replace('七节', 7)
        t = t.replace('八节', 8)
        t = t.replace('九节', 9)
        t = t.replace('十节', 10)
        t = t.replace('十一节', 11)
        t = t.replace('十二节', 12)
        t = t.replace('十三节', 13)

        document.getElementById("table-tbody").innerHTML = t
        tb = document.getElementById("table-tbody").innerHTML
        var cells = document.querySelectorAll('#table-tbody td');
        cells.forEach(cell => {
            cell.style.verticalAlign = 'top'
            if (cell.innerText && !isNumeric(cell.innerText)) {
                cell.style["background-color"] = "#FFFFFF20"
                cell.innerText = cell.innerText.replace("\n", " ")
                let lesson = cell.innerText.split(" ")
                cell.innerText = ""
                for (let i = 0; i < lesson.length / 4; i++) {
                    cell.innerHTML += `<div style="font-size: larger;font-weight: bold;">${lesson[4 * i + 0]}</div>`
                    cell.innerHTML += `<div style="opacity: 0.75;">${lesson[4 * i + 1]} · ${lesson[4 * i + 3]}</div>`
                    cell.innerHTML += `<div style="opacity: 0.35;">${lesson[4 * i + 2]}</div>`
                    if (i + 1 < lesson.length / 4) { cell.innerHTML += `<hr style="opacity: 0.5;">` }
                }
            }
        })
    })

}

function buttonClearAllData() {
    mdui.confirm({
        headline: "要清除所有数据吗？",
        description: "仅在出现错误时使用，清除后将无法恢复，请谨慎操作！",
        icon: "warning",
        confirmText: "确定",
        cancelText: "取消",
        onConfirm: () => {
            localStorage.clear()
            location.reload()
        },
        onCancel: () => { }
    })
}

function checkboxCheckupdate() {
    if (document.getElementById("settings-checkbox-checkupdate").checked) {
        localStorage.setItem("DLSF_checkupdate", "true")
    } else {
        localStorage.setItem("DLSF_checkupdate", "false")
    }
}

// 获取学期列表
var semesterList = []
!(function getSemester() {
    api("/common/semesterSS").then(result => {
        semesterList = result.semesterSS.slice(0, 10);
        semesterList.forEach(semester => {
            const menuItem = document.createElement("mdui-menu-item")
            menuItem.setAttribute("value", semester.id)
            menuItem.innerText = semester.name

            Array.from(document.getElementsByClassName("semester-select")).forEach(element => {
                const newMenuItem = menuItem.cloneNode(true)
                element.appendChild(newMenuItem)
            })

            if (semester.current) {
                Array.from(document.getElementsByClassName("semester-select")).forEach(element => {
                    element.setAttribute("value", semester.id)
                })
            }
        })
    }).catch(() => {
        console.log("Error fetching semester list, retrying in 5 seconds...")
        setTimeout(() => {
            getSemester()
        }, 5000)
    })
})()



