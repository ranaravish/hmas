/******************************************************************

* PROJECT       : HMAS - AMAS
* FILE          : whatsapp.js
* VERSION       : 1.0.0
* AUTHOR        : Rana Ravish + Jarvis
* CREATED DATE  : 2026-12-17
* MODIFIED DATE : 2026-12-17
* PURPOSE       : Manage AMAS WhatsApp connection and message delivery

******************************************************************/

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason
} = require("@whiskeysockets/baileys");

const path = require("path");
const pino = require("pino");
const QRCode = require("qrcode");

const SESSION_DIR = path.join(__dirname, "../sessions");

const RECONNECT_DELAY = 5000;

let sock = null;
let isStarting = false;
let reconnectTimer = null;
let connectionStatus = "disconnected";
let loggedOut = false;

/**
 * Start AMAS WhatsApp connection.
 */
async function startWhatsApp() {
    if (isStarting || connectionStatus === "connected") {
        return sock;
    }

    isStarting = true;

    try {
        const { state, saveCreds } =
            await useMultiFileAuthState(SESSION_DIR);

        const newSocket = makeWASocket({
            auth: state,
            logger: pino({ level: "silent" }),
            printQRInTerminal: false,
            browser: ["HMAS AMAS", "Chrome", "1.0.0"]
        });

        sock = newSocket;
        connectionStatus = "connecting";
        loggedOut = false;

        newSocket.ev.on("creds.update", saveCreds);

        newSocket.ev.on("connection.update", async (update) => {
            const { connection, lastDisconnect, qr } = update;

            if (qr) {
                console.log("\nAMAS WhatsApp QR Code:\n");

                try {
                    const terminalQR = await QRCode.toString(qr, {
                         type: "terminal",
                         small: true
                    });

                    console.log(terminalQR);
                } catch (error) {
                    console.error("QR display failed:", error.message);
                }
            }

            if (connection === "open") {
                connectionStatus = "connected";

                console.log("AMAS WhatsApp connected.");
                console.log("Connected account:", newSocket.user?.id);
            }

            if (connection === "close") {
                connectionStatus = "disconnected";

                const statusCode =
                    lastDisconnect?.error?.output?.statusCode;

                console.log("AMAS WhatsApp disconnected.");
                console.log("Disconnect status:", statusCode);

                if (statusCode === DisconnectReason.loggedOut) {
                    loggedOut = true;
                    console.error("AMAS session logged out. Manual relinking required.");
                } else {
                    scheduleReconnect();
                }
            }
        });

        return newSocket;

    } catch (error) {
        connectionStatus = "disconnected";
        console.error("AMAS WhatsApp startup failed:", error.message);
        scheduleReconnect();
        throw error;

    } finally {
        isStarting = false;
    }
}

/**
 * Schedule a controlled reconnection.
 */
function scheduleReconnect() {
    if (loggedOut || reconnectTimer) {
        return;
    }

    console.log(`Reconnecting AMAS WhatsApp in ${RECONNECT_DELAY / 1000} seconds...`);

    reconnectTimer = setTimeout(async () => {
        reconnectTimer = null;

        try {
            await startWhatsApp();
        } catch (error) {
            console.error("Reconnection attempt failed:", error.message);
        }
    }, RECONNECT_DELAY);
}

/**
 * Send a text message to a WhatsApp JID.
 */
async function sendTextMessage(jid, message) {
    if (!sock || connectionStatus !== "connected") {
        throw new Error("AMAS WhatsApp is not connected");
    }

    if (typeof jid !== "string" || !jid.trim()) {
        throw new Error("Invalid WhatsApp JID");
    }

    if (typeof message !== "string" || !message.trim()) {
        throw new Error("Message cannot be empty");
    }

    return await sock.sendMessage(jid, {
        text: message
    });
}

/**
 * Send a message to an individual mobile number.
 */
async function sendToMobile(mobile, message) {
    if (typeof mobile !== "string" || !/^\d{10,15}$/.test(mobile)) {
        throw new Error("Invalid mobile number");
    }

    return sendTextMessage(
        `${mobile}@s.whatsapp.net`,
        message
    );
}

/**
 * Return current WhatsApp connection status.
 */
function getConnectionStatus() {
    return {
        status: connectionStatus,
        loggedOut
    };
}

module.exports = {
    startWhatsApp,
    sendTextMessage,
    sendToMobile,
    getConnectionStatus
};
