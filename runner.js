const fs = require('fs')
const yaml = require('yaml')

function sanitizeTargetInput(value) {
    return String(value || '').trim().replace(/[^\w-]/g, '')
}

function sanitizeTarget(raw = {}) {
    const courseCode = sanitizeTargetInput(raw.courseCode)
    const id = sanitizeTargetInput(raw.id)
    const swapFromId = sanitizeTargetInput(raw.swapFromId)
    if (!courseCode || !id) {
        return null
    }
    return {
        id,
        courseCode,
        swapFromId,
        name: String(raw.name || ''),
        num: String(raw.num || ''),
        teacher: String(raw.teacher || ''),
        week: String(raw.week || ''),
        time: String(raw.time || ''),
        room: String(raw.room || ''),
        info: String(raw.info || '')
    }
}

function hasAvailableSeat(lessonData) {
    return Number(lessonData.maxCnt) > Number(lessonData.enrollCnt)
}

function isSelectSuccessResult(result) {
    if (!result) {
        return false
    }
    if (result.success === true) {
        return true
    }
    if (typeof result.msg === 'string' && result.msg.includes('选课成功')) {
        return true
    }
    return false
}

function isSelectRepeatResult(result) {
    if (!result || typeof result.msg !== 'string') {
        return false
    }
    return result.msg.includes('已经选了') || result.msg.includes('不允许再次选择')
}

function isCancelSuccessResult(result) {
    if (!result) {
        return false
    }
    if (result.success === true) {
        return true
    }
    if (typeof result.msg === 'string' && (
        result.msg.includes('退课成功') ||
        result.msg.includes('取消成功')
    )) {
        return true
    }
    return false
}

function isCaptchaResult(result) {
    return !!(result && result.msg == 'F')
}

function isExplicitFailureResult(result) {
    if (!result) {
        return false
    }
    return !isSelectSuccessResult(result) && !isCaptchaResult(result)
}

function isSessionInvalidResult(result) {
    return !result || result.DLSF_SUCCESS === false
}

function formatRaw(value) {
    if (typeof value === 'string') {
        return value
    }
    try {
        return JSON.stringify(value, null, 2)
    } catch {
        return String(value)
    }
}

function createRunner({
    dhuClient,
    logger,
    configPath = './runner.yml',
    onStateChange,
    reloginCooldownMs = 30000,
    maxReloginCooldownMs = 10 * 60 * 1000
} = {}) {
    const state = {
        autoStart: false,
        interval: 3000,
        checkIfFull: true,
        credentials: {
            username: '',
            password: ''
        },
        cookie: {
            JSESSIONID: '',
            array: ''
        },
        targets: []
    }

    let running = false
    let runId = 0
    let workers = []
    let startTimeouts = []
    let intervalHandles = new Map() // workerIndex -> IntervalHandle

    // 自动重登录状态
    let reloginPromise = null
    let sessionProbePromise = null
    let lastReloginAttempt = 0
    let consecutiveReloginFailures = 0
    let authCredentialsInvalid = false
    let lastLoginTime = 0

    function logInfo(msg, ...args) {
        if (logger && logger.info) logger.info(`[Runner] ${msg}`, ...args)
    }
    function logWarn(msg, ...args) {
        if (logger && logger.warn) logger.warn(`[Runner] ${msg}`, ...args)
    }
    function logError(msg, ...args) {
        if (logger && logger.error) logger.error(`[Runner] ${msg}`, ...args)
    }

    function loadConfig() {
        if (!fs.existsSync(configPath)) {
            return
        }
        try {
            const raw = fs.readFileSync(configPath, 'utf8')
            const parsed = yaml.parse(raw) || {}
            state.autoStart = parsed.autoStart === true
            if (Number.isFinite(Number(parsed.interval)) && Number(parsed.interval) >= 500) {
                state.interval = Number(parsed.interval)
            }
            if (typeof parsed.checkIfFull === 'boolean') {
                state.checkIfFull = parsed.checkIfFull
            }
            if (parsed.credentials && typeof parsed.credentials === 'object') {
                state.credentials.username = String(parsed.credentials.username || '').trim()
                state.credentials.password = String(parsed.credentials.password || '')
            }
            if (parsed.cookie && typeof parsed.cookie === 'object') {
                state.cookie.JSESSIONID = String(parsed.cookie.JSESSIONID || '').trim()
                state.cookie.array = String(parsed.cookie.array || '').trim()
            }
            if (Array.isArray(parsed.targets)) {
                state.targets = parsed.targets.map(sanitizeTarget).filter(Boolean)
            }
            logInfo(`已加载配置 ${configPath}（目标课程 ${state.targets.length} 门，autoStart=${state.autoStart}）`)
        } catch (error) {
            logError(`解析配置文件 ${configPath} 失败：`, error && error.message ? error.message : error)
        }
    }

    function saveConfig() {
        try {
            const payload = {
                autoStart: !!state.autoStart,
                interval: Number(state.interval) || 3000,
                checkIfFull: !!state.checkIfFull,
                credentials: {
                    username: state.credentials.username,
                    password: state.credentials.password
                },
                cookie: {
                    JSESSIONID: state.cookie.JSESSIONID,
                    array: state.cookie.array
                },
                targets: state.targets.map(t => ({ ...t }))
            }
            const content = yaml.stringify(payload)
            fs.writeFileSync(configPath, content, { encoding: 'utf8', mode: 0o600 })
            try {
                fs.chmodSync(configPath, 0o600)
            } catch {
                // Windows 或部分文件系统不支持 POSIX chmod，忽略
            }
        } catch (error) {
            logError(`保存配置文件 ${configPath} 失败：`, error && error.message ? error.message : error)
        }
    }

    function getActiveCount() {
        return workers.filter(w => w.active).length
    }

    function getPublicState() {
        return {
            running,
            autoStart: state.autoStart,
            interval: state.interval,
            checkIfFull: state.checkIfFull,
            auth: {
                username: state.credentials.username,
                hasPassword: !!state.credentials.password,
                authCredentialsInvalid,
                consecutiveReloginFailures
            },
            cookie: {
                JSESSIONID: state.cookie.JSESSIONID,
                array: state.cookie.array
            },
            targets: state.targets.map(t => ({ ...t })),
            workers: workers.map(w => ({
                index: w.index,
                target: { ...w.target },
                status: w.status,
                active: w.active,
                color: w.color,
                message: w.message,
                rawText: w.rawText,
                checkCount: w.checkCount,
                lastCheckAt: w.lastCheckAt
            })),
            activeCount: getActiveCount(),
            totalCount: workers.length
        }
    }

    function emitState() {
        if (typeof onStateChange === 'function') {
            try {
                onStateChange(getPublicState())
            } catch (error) {
                logError('推送状态回调失败：', error)
            }
        }
    }

    function updateConfig(patch = {}) {
        if (!patch || typeof patch !== 'object') {
            return getPublicState()
        }

        if (typeof patch.autoStart === 'boolean') {
            state.autoStart = patch.autoStart
        }

        if (patch.interval !== undefined) {
            const iv = Number(patch.interval)
            if (Number.isFinite(iv) && iv >= 500) {
                state.interval = Math.min(Math.round(iv), 300000)
            }
        }

        if (typeof patch.checkIfFull === 'boolean') {
            state.checkIfFull = patch.checkIfFull
        }

        if (patch.credentials && typeof patch.credentials === 'object') {
            let credentialsChanged = false
            if (patch.credentials.username !== undefined) {
                const nextUser = String(patch.credentials.username || '').trim()
                if (nextUser !== state.credentials.username) {
                    credentialsChanged = true
                }
                state.credentials.username = nextUser
            }
            if (patch.clearPassword === true) {
                state.credentials.password = ''
                credentialsChanged = true
            } else if (typeof patch.credentials.password === 'string' && patch.credentials.password.length > 0) {
                if (patch.credentials.password !== state.credentials.password) {
                    credentialsChanged = true
                }
                state.credentials.password = patch.credentials.password
            }
            if (credentialsChanged || patch.resetAuthError === true) {
                authCredentialsInvalid = false
                consecutiveReloginFailures = 0
                lastReloginAttempt = 0
            }
        } else if (patch.clearPassword === true) {
            state.credentials.password = ''
            authCredentialsInvalid = false
            consecutiveReloginFailures = 0
        }

        if (patch.cookie && typeof patch.cookie === 'object') {
            if (patch.cookie.JSESSIONID !== undefined) {
                state.cookie.JSESSIONID = String(patch.cookie.JSESSIONID || '').trim()
            }
            if (patch.cookie.array !== undefined) {
                state.cookie.array = String(patch.cookie.array || '').trim()
            }
        }

        if (Array.isArray(patch.targets)) {
            const seen = new Set()
            const sanitized = []
            for (const raw of patch.targets) {
                const t = sanitizeTarget(raw)
                if (t && !seen.has(t.id)) {
                    seen.add(t.id)
                    sanitized.push(t)
                }
            }
            state.targets = sanitized
        }

        saveConfig()
        emitState()
        return getPublicState()
    }

    function hasValidCookie() {
        return !!(state.cookie.JSESSIONID && state.cookie.array)
    }

    function hasCredentials() {
        return !!(state.credentials.username && state.credentials.password)
    }

    async function probeSession() {
        if (sessionProbePromise) {
            return sessionProbePromise
        }
        sessionProbePromise = (async () => {
            try {
                if (!hasValidCookie()) {
                    return false
                }
                const result = await dhuClient.initStudInfo(state.cookie)
                return !!(result && result.success)
            } catch {
                return false
            } finally {
                sessionProbePromise = null
            }
        })()
        return sessionProbePromise
    }

    function autoRelogin({ force = false } = {}) {
        if (reloginPromise) {
            return reloginPromise
        }
        reloginPromise = (async () => {
            try {
                if (!hasCredentials()) {
                    logWarn('未填写用户名或密码，无法自动重登录')
                    return false
                }
                if (authCredentialsInvalid && !force) {
                    logWarn('用户名或密码有误，已停止自动重登录')
                    return false
                }
                if (!force) {
                    const cooldown = consecutiveReloginFailures === 0
                        ? reloginCooldownMs
                        : Math.min(reloginCooldownMs * Math.pow(2, consecutiveReloginFailures - 1), maxReloginCooldownMs)
                    if (lastReloginAttempt > 0 && Date.now() - lastReloginAttempt < cooldown) {
                        logInfo(`自动重登录退避冷却中（当前间隔 ${Math.round(cooldown / 1000)} 秒）`)
                        return false
                    }
                }

                if (lastLoginTime) {
                    logInfo(`距上次登录约 ${Math.round((Date.now() - lastLoginTime) / 60000)} 分钟时检测到登录失效，尝试重新登录...`)
                } else {
                    logInfo('尝试使用账号密码登录 CAS 获取 Cookie...')
                }

                lastReloginAttempt = Date.now()
                const loginResult = await dhuClient.loginGetToken(state.credentials.username, state.credentials.password)
                if (loginResult && loginResult.DLSF_SUCCESS) {
                    state.cookie.JSESSIONID = loginResult.JSESSIONID
                    state.cookie.array = loginResult.array
                    consecutiveReloginFailures = 0
                    authCredentialsInvalid = false
                    lastLoginTime = Date.now()
                    saveConfig()
                    emitState()
                    logInfo('自动登录成功，已更新 Cookie')
                    return true
                }

                if (loginResult && loginResult.authError) {
                    authCredentialsInvalid = true
                    logError(`自动登录失败（凭据错误，已停止自动重试）：${loginResult.message || '用户名或密码错误'}`)
                    emitState()
                    return false
                }

                consecutiveReloginFailures++
                const nextCooldown = Math.min(
                    reloginCooldownMs * Math.pow(2, consecutiveReloginFailures - 1),
                    maxReloginCooldownMs
                )
                logWarn(`自动登录临时失败（连续 ${consecutiveReloginFailures} 次），将在 ${Math.round(nextCooldown / 1000)} 秒后重试：${(loginResult && loginResult.message) || ''}`)
                emitState()
                return false
            } finally {
                reloginPromise = null
            }
        })()
        return reloginPromise
    }

    async function callWithRelogin(fn) {
        let result
        try {
            result = await fn(state.cookie)
        } catch {
            result = null
        }

        if (!isSessionInvalidResult(result)) {
            return result
        }

        if (await probeSession()) {
            return result
        }

        if (!await autoRelogin()) {
            return result
        }

        try {
            return await fn(state.cookie)
        } catch {
            return null
        }
    }

    async function getAccLessonByCttId(courseCode, cttId) {
        const result = await callWithRelogin((cookie) => dhuClient.initACC(cookie, courseCode))
        if (!result || !Array.isArray(result.aaData)) {
            return null
        }
        return result.aaData.find(course => String(course.cttId) === String(cttId)) || null
    }

    async function getSelectedCourseList() {
        const result = await callWithRelogin((cookie) => dhuClient.initSelCourses(cookie))
        if (!result || !Array.isArray(result.enrollCourses)) {
            return null
        }
        return result.enrollCourses
    }

    async function getSelectedCourseByCttId(cttId) {
        const enrollCourses = await getSelectedCourseList()
        if (!enrollCourses) {
            return null
        }
        return enrollCourses.find(course => String(course.jxbdm) === String(cttId)) || null
    }

    async function cancelCourse(courseCode, classNo) {
        return dhuClient.cancelSC(state.cookie, { courseCode, classNo, cancelType: '1' })
    }

    async function selectCourse(cttId) {
        return callWithRelogin((cookie) => dhuClient.scSubmit(cookie, cttId))
    }

    async function resolveSelectSuccess(result, cttId) {
        if (isSelectSuccessResult(result)) {
            return true
        }
        if (isSelectRepeatResult(result)) {
            const selectedCourse = await getSelectedCourseByCttId(cttId)
            return !!selectedCourse
        }
        return false
    }

    async function resolveNormalModeSelectSuccess(result, target) {
        if (await resolveSelectSuccess(result, target.id)) {
            return true
        }
        if (!isSelectRepeatResult(result)) {
            return false
        }
        const enrollCourses = await getSelectedCourseList()
        if (!enrollCourses) {
            return false
        }
        return enrollCourses.some(course => String(course.courseCode) === String(target.courseCode))
    }

    async function cancelSwapFromCourse(target) {
        if (!target.swapFromId) {
            return { skipped: true, reason: 'no swapFromId' }
        }
        const selectedCourse = await getSelectedCourseByCttId(target.swapFromId)
        if (!selectedCourse) {
            return { skipped: true, reason: 'old course not selected' }
        }
        const oldLessonData = await getAccLessonByCttId(target.courseCode, target.swapFromId)
        if (!oldLessonData) {
            return { success: false, reason: 'old lesson data not found' }
        }
        if (!oldLessonData.classNo) {
            return { success: false, reason: 'classNo missing' }
        }
        const result = await cancelCourse(target.courseCode, oldLessonData.classNo)
        return {
            success: isCancelSuccessResult(result),
            didCancel: isCancelSuccessResult(result),
            raw: result
        }
    }

    async function rollbackSwapCourse(target) {
        if (!target.swapFromId) {
            return { skipped: true, reason: 'no swapFromId' }
        }
        const result = await selectCourse(target.swapFromId)
        return {
            success: await resolveSelectSuccess(result, target.swapFromId),
            raw: result
        }
    }

    function clearTimers() {
        for (const t of startTimeouts) {
            clearTimeout(t)
        }
        startTimeouts = []
        for (const handle of intervalHandles.values()) {
            clearInterval(handle)
        }
        intervalHandles.clear()
    }

    function stopWorker(workerObj, status, color, message) {
        const handle = intervalHandles.get(workerObj.index)
        if (handle) {
            clearInterval(handle)
            intervalHandles.delete(workerObj.index)
        }
        workerObj.active = false
        workerObj.status = status
        workerObj.color = color
        workerObj.message = message

        if (getActiveCount() === 0 && running) {
            running = false
            state.autoStart = false
            saveConfig()
            logInfo('所有 Worker 已结束，后端任务已停止')
        }
        emitState()
    }

    async function handleSwapRollback(workerObj, currentRunId, pendingMessage, successMessage, failureMessage) {
        try {
            workerObj.message = pendingMessage
            emitState()
            const rollbackResult = await rollbackSwapCourse(workerObj.target)
            if (currentRunId !== runId) {
                return { stopped: true }
            }
            if (rollbackResult.raw) {
                workerObj.rawText = formatRaw(rollbackResult.raw)
            }
            if (isCaptchaResult(rollbackResult.raw)) {
                logWarn(`Worker #${workerObj.index} (@${workerObj.target.id}) 回抢原课时触发验证码，已停止该线程`)
                stopWorker(workerObj, 'captcha', 'lightcoral', '回抢原课时出现验证码，本线程已停止！')
                return { stopped: true }
            }
            if (rollbackResult.success) {
                workerObj.color = 'lightsalmon'
                workerObj.message = successMessage
                logWarn(`Worker #${workerObj.index} (@${workerObj.target.id}) ${successMessage}`)
            } else {
                workerObj.color = 'lightcoral'
                workerObj.message = failureMessage
                logError(`Worker #${workerObj.index} (@${workerObj.target.id}) ${failureMessage}`)
            }
            emitState()
            return { stopped: false }
        } catch (error) {
            logError(`Worker #${workerObj.index} 尝试抢回原课时异常：`, error)
            workerObj.color = 'lightcoral'
            workerObj.message = '尝试抢回原课时请求异常！'
            emitState()
            return { stopped: false }
        }
    }

    async function runWorkerTick(workerObj, currentRunId) {
        if (!running || currentRunId !== runId || !workerObj.active || workerObj._busy) {
            return
        }
        workerObj._busy = true
        workerObj.checkCount++
        workerObj.lastCheckAt = Date.now()
        workerObj.color = 'lightgoldenrodyellow'
        workerObj.message = '正在发送请求'
        emitState()

        const target = workerObj.target
        try {
            const lessonData = await getAccLessonByCttId(target.courseCode, target.id)
            if (currentRunId !== runId || !workerObj.active) return

            if (!lessonData) {
                workerObj.color = 'lightgray'
                workerObj.message = '课程信息获取失败，即将重试...'
                emitState()
                return
            }

            if (state.checkIfFull && !hasAvailableSeat(lessonData)) {
                workerObj.rawText = `最大：${lessonData.maxCnt}\n已录：${lessonData.enrollCnt}\n申请：${lessonData.applyCnt}`
                workerObj.color = 'lightgray'
                workerObj.message = '课程人数已满，即将重试...'
                emitState()
                return
            }

            let didCancelOldCourse = false
            if (target.swapFromId) {
                workerObj.message = '发现目标课有余量，正在检查旧课...'
                emitState()
                const cancelResult = await cancelSwapFromCourse(target)
                if (currentRunId !== runId || !workerObj.active) return

                if (cancelResult.raw) {
                    workerObj.rawText = formatRaw(cancelResult.raw)
                }
                if (cancelResult.success === false) {
                    workerObj.color = 'lightgray'
                    workerObj.message = '退课失败，即将重试...'
                    emitState()
                    return
                }
                didCancelOldCourse = !!cancelResult.didCancel
                if (cancelResult.skipped && cancelResult.reason === 'old course not selected') {
                    workerObj.message = '旧课已不存在，直接尝试选择新老师...'
                } else if (!cancelResult.skipped) {
                    workerObj.message = '旧课退课成功，正在选择新老师...'
                    logInfo(`Worker #${workerObj.index} (@${target.id}) 已退旧课 @${target.swapFromId}`)
                }
                emitState()
            }

            let selectResult
            try {
                selectResult = await selectCourse(target.id)
            } catch (error) {
                if (currentRunId !== runId || !workerObj.active) return
                if (didCancelOldCourse) {
                    await handleSwapRollback(
                        workerObj,
                        currentRunId,
                        '目标课请求异常，正在尝试抢回原课...',
                        '目标课请求异常，已成功抢回原课，稍后继续重试...',
                        '目标课请求异常，原课回抢也失败了！'
                    )
                    return
                }
                throw error
            }
            if (currentRunId !== runId || !workerObj.active) return

            workerObj.rawText = formatRaw(selectResult)

            if (isCaptchaResult(selectResult)) {
                if (didCancelOldCourse) {
                    const rb = await handleSwapRollback(
                        workerObj,
                        currentRunId,
                        '目标课触发验证码，正在尝试抢回原课...',
                        '目标课触发验证码，已成功抢回原课，本线程已停止！',
                        '目标课触发验证码，原课回抢失败，本线程已停止！'
                    )
                    if (!rb.stopped) {
                        logWarn(`Worker #${workerObj.index} (@${target.id}) 触发验证码，已停止该线程`)
                        stopWorker(workerObj, 'captcha', 'lightcoral', workerObj.message)
                    }
                } else {
                    logWarn(`Worker #${workerObj.index} (@${target.id}) 出现验证码，已停止该线程`)
                    stopWorker(workerObj, 'captcha', 'lightcoral', '出现验证码，请降低请求速度，本线程已停止！')
                }
                return
            }

            const isSuccess = target.swapFromId
                ? await resolveSelectSuccess(selectResult, target.id)
                : await resolveNormalModeSelectSuccess(selectResult, target)
            if (currentRunId !== runId || !workerObj.active) return

            if (isSuccess) {
                const msg = target.swapFromId ? '换课成功！' : '抢课成功！'
                logInfo(`Worker #${workerObj.index} (@${target.id} ${target.name}) ${msg}`)
                stopWorker(workerObj, 'success', 'lightgreen', msg)
                return
            }

            if (didCancelOldCourse && isExplicitFailureResult(selectResult)) {
                await handleSwapRollback(
                    workerObj,
                    currentRunId,
                    '目标课未抢到，正在尝试抢回原课...',
                    '目标课未抢到，已成功抢回原课，稍后继续重试...',
                    '目标课未抢到，原课回抢也失败了！'
                )
            } else {
                workerObj.color = 'lightgray'
                workerObj.message = '抢课失败，即将重试...'
                emitState()
            }
        } catch (error) {
            if (currentRunId !== runId || !workerObj.active) return
            logError(`Worker #${workerObj.index} (@${target.id}) 请求异常：`, error && error.message ? error.message : error)
            workerObj.color = 'lightgray'
            workerObj.message = '请求异常，即将重试...'
            emitState()
        } finally {
            workerObj._busy = false
        }
    }

    async function start(optionalPatch) {
        if (optionalPatch && typeof optionalPatch === 'object' && Object.keys(optionalPatch).length > 0) {
            updateConfig(optionalPatch)
        }

        if (running) {
            return { ok: true, message: '后端任务已在运行中', state: getPublicState() }
        }

        if (!state.targets || state.targets.length === 0) {
            return { ok: false, message: '目标课程列表为空，请先添加课程', state: getPublicState() }
        }

        if (!hasValidCookie() && !hasCredentials()) {
            return { ok: false, message: '请先配置账号密码或 Cookie', state: getPublicState() }
        }

        const currentRunId = ++runId
        clearTimers()

        running = true
        state.autoStart = true
        saveConfig()

        workers = state.targets.map((target, i) => ({
            index: i + 1,
            target: { ...target },
            status: 'running',
            active: true,
            color: 'lightgoldenrodyellow',
            message: '即将开始抢课任务...',
            rawText: '...',
            checkCount: 0,
            lastCheckAt: null,
            _busy: false
        }))

        logInfo(`启动后端任务，共 ${workers.length} 门课程，轮询间隔 ${state.interval} ms，余量检测=${state.checkIfFull}`)
        emitState()

        if (!hasValidCookie() && hasCredentials()) {
            await autoRelogin({ force: true })
            if (currentRunId !== runId || !running) {
                return { ok: false, message: '任务启动已取消', state: getPublicState() }
            }
        }

        workers.forEach((workerObj, i) => {
            const timeoutId = setTimeout(() => {
                if (currentRunId !== runId || !running || !workerObj.active) {
                    return
                }
                const handle = setInterval(() => {
                    runWorkerTick(workerObj, currentRunId)
                }, state.interval)
                intervalHandles.set(workerObj.index, handle)
            }, 50 * i)
            startTimeouts.push(timeoutId)
        })

        return { ok: true, message: '后端任务已启动', state: getPublicState() }
    }

    function stop({ persistAutoStart = true } = {}) {
        runId++
        clearTimers()
        running = false
        workers = workers.map(w => ({
            ...w,
            active: false,
            status: w.status === 'running' ? 'stopped' : w.status
        }))
        if (persistAutoStart) {
            state.autoStart = false
            saveConfig()
        }
        logInfo('后端任务已停止')
        emitState()
        return getPublicState()
    }

    function shutdown() {
        runId++
        clearTimers()
        running = false
        logInfo('后端任务已随进程优雅关闭（保留 autoStart 配置）')
    }

    function shouldAutoStart() {
        return !!state.autoStart
    }

    loadConfig()

    return {
        shouldAutoStart,
        getPublicState,
        updateConfig,
        start,
        stop,
        shutdown
    }
}

module.exports = {
    createRunner,
    hasAvailableSeat,
    isSelectSuccessResult,
    isSelectRepeatResult,
    isCancelSuccessResult,
    isCaptchaResult,
    isExplicitFailureResult
}
