const axios = require('axios')
const forge = require('node-forge')

const JWGL_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36'

function createDhuClient({ logger, requestTimeoutMs = 15000 } = {}) {
    const timeoutMs = Number(requestTimeoutMs) || 15000

    async function fetchWithTimeout(url, options = {}, customTimeoutMs = timeoutMs) {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), customTimeoutMs)
        try {
            return await fetch(url, { ...options, signal: controller.signal })
        } finally {
            clearTimeout(timer)
        }
    }

    function buildJwglHeaders(cookie = {}, extraHeaders = {}) {
        const jsessionId = cookie.JSESSIONID || ''
        const newjwgl = cookie.array || ''
        return {
            'Cookie': `JSESSIONID=${jsessionId};newjwgl=${newjwgl};`,
            'User-Agent': JWGL_USER_AGENT,
            'Host': 'jwgl.dhu.edu.cn',
            ...extraHeaders
        }
    }

    async function requestJwglJson(url, routeLabel, fetchOptions, okLogMeta) {
        try {
            const response = await fetchWithTimeout(url, fetchOptions)
            const result = await response.text()
            try {
                const j = JSON.parse(result)
                if (logger) {
                    if (okLogMeta) {
                        logger.info(`API OK ${routeLabel}`, okLogMeta)
                    } else {
                        logger.info(`API OK ${routeLabel}`)
                    }
                }
                return j
            } catch (error) {
                if (logger) {
                    logger.error(`${routeLabel} 解析 JSON 失败：`)
                }
                console.log(error)
                return { "DLSF_SUCCESS": false }
            }
        } catch (error) {
            if (logger) {
                logger.error(`${routeLabel} 请求失败：`)
            }
            console.log(error)
            return { "DLSF_SUCCESS": false }
        }
    }

    async function initStudInfo(cookie) {
        return requestJwglJson(
            "https://jwgl.dhu.edu.cn/dhu/studentui/initstudinfo",
            "/api/studentui/initstudinfo",
            { method: 'POST', headers: buildJwglHeaders(cookie) }
        )
    }

    async function initACC(cookie, courseCode) {
        return requestJwglJson(
            "https://jwgl.dhu.edu.cn/dhu/selectcourse/initACC?courseCode=" + courseCode,
            "/api/selectcourse/initACC",
            { method: 'POST', headers: buildJwglHeaders(cookie) },
            { "courseCode": courseCode }
        )
    }

    async function scSubmit(cookie, cttId) {
        return requestJwglJson(
            "https://jwgl.dhu.edu.cn/dhu/selectcourse/scSubmit?cttId=" + cttId,
            "/api/selectcourse/scSubmit",
            { method: 'POST', headers: buildJwglHeaders(cookie) },
            { "cttId": cttId }
        )
    }

    async function cancelSC(cookie, { courseCode, classNo, cancelType = "1" } = {}) {
        const body = new URLSearchParams({
            courseCode: courseCode,
            classNo: classNo,
            cancelType: cancelType || "1"
        }).toString()

        return requestJwglJson(
            "https://jwgl.dhu.edu.cn/dhu/selectcourse/cancelSC",
            "/api/selectcourse/cancelSC",
            {
                method: 'POST',
                headers: buildJwglHeaders(cookie, {
                    'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
                    'X-Requested-With': 'XMLHttpRequest',
                    'Origin': 'https://jwgl.dhu.edu.cn',
                    'Referer': 'https://jwgl.dhu.edu.cn/dhu/selectcourse/toSSC'
                }),
                body: body
            },
            {
                "courseCode": courseCode,
                "classNo": classNo
            }
        )
    }

    async function semesterSS(cookie) {
        return requestJwglJson(
            "https://jwgl.dhu.edu.cn/dhu/common/semesterSS?ordered=true&sortType=desc",
            "/api/common/semesterSS",
            { method: 'POST', headers: buildJwglHeaders(cookie) }
        )
    }

    async function getCourseTable(cookie, { studentCode, yearTermId, yearTermName } = {}) {
        return requestJwglJson(
            `https://jwgl.dhu.edu.cn/dhu/StudentCourseTable/getData?studentCode=${studentCode}&yearTermId=${yearTermId}&yearTermName=${yearTermName}`,
            "/api/StudentCourseTable/getData",
            { method: 'POST', headers: buildJwglHeaders(cookie) },
            { "studentCode": studentCode, "yearTermId": yearTermId, "yearTermName": yearTermName }
        )
    }

    async function getSelectCourseTermList(cookie, termId) {
        return requestJwglJson(
            `https://jwgl.dhu.edu.cn/dhu/PublicQuery/getSelectCourseTermList?termId=${termId}&iDisplayStart=${0}&iDisplayLength=${10000}`,
            "/api/PublicQuery/getSelectCourseTermList",
            { method: 'POST', headers: buildJwglHeaders(cookie) },
            { "termId": termId }
        )
    }

    async function initSelCourses(cookie) {
        return requestJwglJson(
            `https://jwgl.dhu.edu.cn/dhu/selectcourse/initSelCourses`,
            "/api/selectcourse/initSelCourses",
            { method: 'POST', headers: buildJwglHeaders(cookie) }
        )
    }

    async function loginGetToken(rawUsername, rawPassword) {
        const username = typeof rawUsername === 'string' ? rawUsername.trim() : ''
        const password = typeof rawPassword === 'string' ? rawPassword : ''

        if (!username || !password) {
            return { "DLSF_SUCCESS": false, "authError": true, "message": "用户名或密码为空" }
        }

        try {
            // STEP 1
            if (logger) logger.debug("CAS STEP 1")
            const casApp = "gateway"
            const ts1 = Date.now()
            if (logger) logger.debug(`GET Policy PROCESS: https://cas.dhu.edu.cn/esc-sso/authn/policy?_=${ts1}&app=${casApp}`)
            const policyResp = await axios.get(`https://cas.dhu.edu.cn/esc-sso/authn/policy?_=${ts1}&app=${casApp}`, {
                timeout: timeoutMs
            })
            const policy = policyResp.data
            const param = policy && policy.data && policy.data.param
            if (!param || !param.publicKey || !param.publicKeyId) {
                if (logger) logger.error("GET Policy 响应缺少公钥参数")
                return { "DLSF_SUCCESS": false, "authError": false, "message": "CAS 登录响应异常，稍后重试" }
            }
            if (logger) logger.info(`GET Policy OK`)
            const { publicKey, publicKeyId } = param
            if (logger) {
                logger.debug(`Public Key: ${publicKey}`)
                logger.debug(`Public Key ID: ${publicKeyId}`)
            }

            // STEP 2
            if (logger) logger.debug("CAS STEP 2")
            const pem = `-----BEGIN PUBLIC KEY-----\n${publicKey.match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----`
            if (logger) logger.debug(`PEM:\n`, pem)
            const pubKey = forge.pki.publicKeyFromPem(pem)
            const encryptedBytes = pubKey.encrypt(password, 'RSAES-PKCS1-V1_5')
            const encryptedBase64 = forge.util.encode64(encryptedBytes)
            if (logger) logger.info("Encrypted Password: ", encryptedBase64)

            // STEP 3
            if (logger) logger.debug("CAS STEP 3")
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
                timeout: timeoutMs
            })
            const result = loginResp.data
            if (logger) logger.info(`POST Login Result: `, result)

            if (result && result.code == "IAM031006") {
                if (logger) logger.error("Wrong Username or Password")
                return { "DLSF_SUCCESS": false, "authError": true, "message": "用户名或密码错误" }
            }

            let cookieHeader = ''
            if (Array.isArray(loginResp.headers['set-cookie'])) {
                cookieHeader = loginResp.headers['set-cookie']
                    .map(cookie => cookie.split(';')[0])
                    .join('; ')
            }
            if (logger) logger.debug(`Cookies: ${cookieHeader}`)

            // STEP 4
            const casResp = await axios.get('https://cas.dhu.edu.cn/esc-sso/login', {
                maxRedirects: 0,
                validateStatus: () => true,
                timeout: timeoutMs,
                params: {
                    'service': 'https://jwgl.dhu.edu.cn/dhu/casLogin'
                },
                headers: {
                    'Cookie': cookieHeader
                }
            })

            const ticketLocation = casResp.headers && casResp.headers.location
            if (!ticketLocation) {
                if (logger) logger.error("CAS 未返回重定向 Ticket")
                return { "DLSF_SUCCESS": false, "authError": false, "message": "自动登陆失败，请手动填写 Cookie。" }
            }
            if (logger) logger.debug(`Ticket: ${ticketLocation}`)

            // STEP 5
            const finalResp = await axios.get(ticketLocation, {
                maxRedirects: 0,
                validateStatus: () => true,
                timeout: timeoutMs
            })
            const setCookie = finalResp.headers && finalResp.headers['set-cookie']
            if (logger) logger.debug(`Final Cookies: ${setCookie}`)

            if (Array.isArray(setCookie)) {
                const jsessionMatch = setCookie.map(c => c.match(/JSESSIONID=([^;]+)/)).find(Boolean)
                const newjwglMatch = setCookie.map(c => c.match(/newjwgl=([^;]+)/)).find(Boolean)
                if (jsessionMatch && newjwglMatch) {
                    const JSESSIONID = jsessionMatch[1]
                    const array = newjwglMatch[1]
                    if (logger) {
                        logger.debug(`JSESSIONID: ${JSESSIONID}`)
                        logger.debug(`Array(newjwgl): ${array}`)
                        logger.info(`Login Success!`)
                    }
                    return { "DLSF_SUCCESS": true, "JSESSIONID": JSESSIONID, "array": array }
                }
            }

            if (logger) logger.error("获取 JSESSIONID 或 newjwgl 失败")
            return { "DLSF_SUCCESS": false, "authError": false, "message": "自动登陆失败，请手动填写 Cookie。" }
        } catch (error) {
            if (logger) {
                logger.error(`CAS LOGIN ERROR: ${error && error.message ? error.message : error}`)
            }
            return { "DLSF_SUCCESS": false, "authError": false, "message": "CAS 登录请求异常，稍后重试" }
        }
    }

    return {
        fetchWithTimeout,
        buildJwglHeaders,
        initStudInfo,
        initACC,
        scSubmit,
        cancelSC,
        semesterSS,
        getCourseTable,
        getSelectCourseTermList,
        initSelCourses,
        loginGetToken
    }
}

module.exports = { createDhuClient }
