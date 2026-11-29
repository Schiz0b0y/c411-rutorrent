/* ====================
   REWRITE ORIGIN & FETCH HEADERS (Extensions -> Seedbox)
==================== */
browser.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
        if (details.tabId === -1 && details.originUrl && details.originUrl.startsWith("moz-extension://")) {
            const targetOrigin = new URL(details.url).origin;
            const requestHeaders = details.requestHeaders.filter(
                (header) => !["origin", "referer", "sec-fetch-mode", "sec-fetch-site", "sec-fetch-dest"].includes(header.name.toLowerCase())
            );
            requestHeaders.push({ name: "Origin", value: targetOrigin });
            requestHeaders.push({ name: "Referer", value: targetOrigin + "/" });
            return { requestHeaders };
        }
    },
    { urls: ["<all_urls>"] },
    ["blocking", "requestHeaders"]
);

browser.runtime.onMessage.addListener(async (msg) => {

    const config = await browser.storage.local.get([
        "clientType",
        "rutorrentUrl",
        "login",
        "password"
    ]);

    if (!config.rutorrentUrl || !config.login || !config.password) {
        return { success: false, error: "Configuration manquante" };
    }

    const clientType = config.clientType || "rutorrent";

    function sanitizeUrl(baseUrl){
        if(!baseUrl) return null;
        baseUrl = baseUrl.trim().replace(/\/+$/, "");
        return baseUrl;
    }

    function buildRutorrentAddUrl(baseUrl){
        baseUrl = baseUrl.replace(/\/php\/addtorrent\.php$/, "");
        return baseUrl + "/php/addtorrent.php";
    }

    const baseUrl = sanitizeUrl(config.rutorrentUrl);

    /* ====================
        TEST CONNEXION
    ==================== */
    if(msg.type === "TEST_CONNECTION"){
        if (clientType === "qbittorrent") {
            return await testQbittorrent(baseUrl, config.login, config.password);
        } else {
            return await testConnection(
                buildRutorrentAddUrl(baseUrl),
                config.login,
                config.password
            );
        }
    }

    /* ====================
        ENVOI TORRENT
    ==================== */
    if(msg.type === "SEND_TORRENT"){
        try {
            const res = await fetch(msg.torrentURL, { credentials: "include" });
            if (!res.ok) {
                return { success: false, error: `Échec téléchargement C411 (HTTP ${res.status})` };
            }
            const buffer = await res.arrayBuffer();
            const blob = new Blob([buffer], { type: "application/x-bittorrent" });

            if (clientType === "qbittorrent") {
                return await uploadQbittorrent(baseUrl, blob, msg.label, config.login, config.password);
            } else {
                const form = new FormData();
                form.append("torrent_file", blob, "file.torrent");
                form.append("label", msg.label);

                return await uploadTorrent(
                    buildRutorrentAddUrl(baseUrl),
                    form,
                    config.login,
                    config.password
                );
            }
        } catch(e){
            return { success: false, error: e.message };
        }
    }

});

/* ====================
    QBITTORRENT API
==================== */

async function testQbittorrent(url, login, password) {
    try {
        // 1. Vérifier si la session cookie QBT_SID existante est déjà valide
        const checkRes = await fetch(`${url}/api/v2/app/version`, {
            method: 'GET',
            credentials: 'include'
        });
        if (checkRes.ok) {
            return { success: true, status: 200 };
        }

        // 2. Sinon, authentification via FormData (contourne le blocage x-www-form-urlencoded du proxy)
        const formData = new FormData();
        formData.append('username', login);
        formData.append('password', password);

        const res = await fetch(`${url}/api/v2/auth/login`, {
            method: 'POST',
            credentials: 'include',
            body: formData
        });

        const text = await res.text();
        if (res.ok && text === 'Ok.') {
            return { success: true, status: 200 };
        }
        return { success: false, error: `Identifiants qBittorrent incorrects (HTTP ${res.status})` };
    } catch (e) {
        return { success: false, error: "Erreur réseau qBittorrent" };
    }
}

async function uploadQbittorrent(url, blob, label, login, password) {
    try {
        const buildForm = () => {
            const form = new FormData();
            form.append("torrents", blob, "file.torrent");
            if (label) form.append("category", label);
            return form;
        };

        // 1. Tentative directe avec la session existante
        let res = await fetch(`${url}/api/v2/torrents/add`, {
            method: 'POST',
            credentials: 'include',
            body: buildForm()
        });

        // 2. Ré-authentification si la session a expiré (403)
        if (res.status === 403) {
            const authRes = await testQbittorrent(url, login, password);
            if (!authRes.success) return authRes;

            res = await fetch(`${url}/api/v2/torrents/add`, {
                method: 'POST',
                credentials: 'include',
                body: buildForm()
            });
        }

        const text = await res.text();
        let isSuccess = res.ok && text === 'Ok.';

        // Support du format JSON de qBittorrent v5.2+
        if (res.ok && !isSuccess) {
            try {
                const json = JSON.parse(text);
                if (json.success_count > 0 || (Array.isArray(json.added_torrent_ids) && json.added_torrent_ids.length > 0)) {
                    isSuccess = true;
                }
            } catch (_) {}
        }

        return {
            success: isSuccess,
            status: res.status,
            error: isSuccess ? null : `Erreur ajout qBittorrent (HTTP ${res.status} : ${text})`
        };
    } catch (e) {
        return { success: false, error: "Erreur réseau lors de l'upload : " + e.message };
    }
}

/* ====================
    RUTORRENT API (Original)
==================== */

function uploadTorrent(url, form, login, password){
    return new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", url, true, login, password);
        xhr.onload = () => {
            resolve({
                success: xhr.status === 200,
                status: xhr.status,
                response: xhr.responseText
            });
        };
        xhr.onerror = () => {
            resolve({ success: false, error: "Erreur réseau" });
        };
        xhr.send(form);
    });
}

function testConnection(url, login, password){
    return new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open("GET", url, true, login, password);
        xhr.onload = () => {
            resolve({
                success: xhr.status !== 401,
                status: xhr.status
            });
        };
        xhr.onerror = () => {
            resolve({ success: false, error: "Erreur réseau" });
        };
        xhr.send();
    });
}