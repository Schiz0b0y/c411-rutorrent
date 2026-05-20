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
            const res = await fetch(msg.torrentURL);
            const buffer = await res.arrayBuffer();
            const blob = new Blob([buffer]);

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
        const formData = new URLSearchParams();
        formData.append('username', login);
        formData.append('password', password);

        const res = await fetch(`${url}/api/v2/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: formData
        });

        const text = await res.text();
        if (res.ok && text === 'Ok.') {
            return { success: true, status: 200 };
        }
        return { success: false, error: "Identifiants qBittorrent incorrects" };
    } catch (e) {
        return { success: false, error: "Erreur réseau qBittorrent" };
    }
}

async function uploadQbittorrent(url, blob, label, login, password) {
    try {
        // 1. Authentification pour forcer/renouveler le cookie
        const authRes = await testQbittorrent(url, login, password);
        if (!authRes.success) return authRes;

        // 2. Ajout du torrent
        const form = new FormData();
        form.append("torrents", blob, "file.torrent");
        if (label) form.append("category", label);

        const res = await fetch(`${url}/api/v2/torrents/add`, {
            method: 'POST',
            body: form
        });

        const text = await res.text();
        return {
            success: res.ok && text === 'Ok.',
            status: res.status,
            response: text
        };
    } catch (e) {
        return { success: false, error: "Erreur réseau lors de l'upload" };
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