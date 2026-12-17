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
    const requestKey = target + JSON.stringify(params || null)
    if (cancelTokens[requestKey]) {
        cancelTokens[requestKey]()
    }

    let source = axios.CancelToken.source()
    cancelTokens[requestKey] = source.cancel
    const queryParams = params
        ? { ...params, j: cookie.JSESSIONID, a: cookie.array }
        : { j: cookie.JSESSIONID, a: cookie.array }

    let queryString = Object.keys(queryParams).map(key => key + '=' + encodeURIComponent(queryParams[key])).join('&')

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
        "/selectcourse/initSelCourses": "GET"
    }

    let config = {
        method: methodMap[target],
        url: baseURL + target + "?" + queryString,
        timeout: target === "/dlsf/loginGetToken" ? 30000 : 20000,
        cancelToken: source.token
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