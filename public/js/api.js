// API
let lastApiErrorToastTime = 0
const API_ERROR_TOAST_COOLDOWN = 15000

async function apiPing() {

    const baseURL = window.location.origin + "/api/dlsf"

    let config = {
        method: "GET",
        url: baseURL + "/ping",
        timeout: 2000
    }

    return new Promise((resolve, reject) => {
        axios(config)
            .then(function () {
                resolve(true)
            })
            .catch(function () {
                reject(false)
            })
    })


}

async function api(target, params) {
    const isRunnerRoute = target.startsWith("/dlsf/runner/")
    const requestKey = isRunnerRoute
        ? target
        : target + JSON.stringify(params || null)
    if (cancelTokens[requestKey]) {
        cancelTokens[requestKey]()
    }

    let source = axios.CancelToken.source()
    cancelTokens[requestKey] = source.cancel

    const baseURL = window.location.origin + "/api"

    const methodMap = {
        "/studentui/initstudinfo": "GET",
        "/dlsf/loginGetToken": "GET",
        "/selectcourse/initACC": "GET",
        "/selectcourse/scSubmit": "POST",
        "/selectcourse/cancelSC": "POST",
        "/common/semesterSS": "GET",
        "/StudentCourseTable/getData": "GET",
        "/dlsf/version": "GET",
        "/PublicQuery/getSelectCourseTermList": "GET",
        "/selectcourse/initSelCourses": "GET",
        "/dlsf/runner/status": "GET",
        "/dlsf/runner/config": "POST",
        "/dlsf/runner/start": "POST",
        "/dlsf/runner/stop": "POST"
    }

    const method = methodMap[target]
    let config = {
        method: method,
        url: baseURL + target,
        timeout: target === "/dlsf/loginGetToken" ? 30000 : 20000,
        cancelToken: source.token
    }

    if (isRunnerRoute && method === "POST") {
        config.data = params || {}
        config.headers = { "Content-Type": "application/json" }
    } else if (!isRunnerRoute) {
        const queryParams = params
            ? { ...params, j: cookie.JSESSIONID, a: cookie.array }
            : { j: cookie.JSESSIONID, a: cookie.array }
        const queryString = Object.keys(queryParams).map(key => key + '=' + encodeURIComponent(queryParams[key])).join('&')
        config.url = baseURL + target + "?" + queryString
    }

    return new Promise((resolve, reject) => {
        axios(config)
            .then(function (response) {
                resolve(response.data)
            })
            .catch(function (error) {
                console.warn(target, error && error.message ? error.message : error)
                if (error && error.code !== "ERR_CANCELED") {
                    const now = Date.now()
                    if (now - lastApiErrorToastTime >= API_ERROR_TOAST_COOLDOWN) {
                        lastApiErrorToastTime = now
                        mdui.snackbar({
                            message: target + " API 请求出现了错误，请检查网络或后端状态",
                            closeable: true,
                            placement: "bottom-end"
                        })
                    }
                }
                reject(null)
            })
            .finally(function () {
                if (cancelTokens[requestKey] === source.cancel) {
                    delete cancelTokens[requestKey]
                }
            })
    })

}