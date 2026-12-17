
/******************************************************************
 * PROJECT       : HMAS
 * FILE          : whatsapp.js
 * VERSION       : 2.0.0
 * AUTHOR        : Rana Ravish + Jarvis
 * CREATED DATE  : Original file date
 * MODIFIED DATE : 2026-12-17
 * PURPOSE       : School WhatsApp Gateway with AMAS Pairing Code
 *                 Authentication
 ******************************************************************/

const { parseMessage } = require("./parser");
const { processAttachment } = require("./attachment");

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason
} = require("@whiskeysockets/baileys");

const P = require("pino");

//-------------------------------------------------------
// AUTHENTICATION CONFIGURATION
//-------------------------------------------------------

const SERVER_ID = "SCHOOL";
const TARGET_NUMBER = "919835313220";

const AMAS_URL = "http://127.0.0.1:3001";

const MAX_ATTEMPTS = 10;

const PAIRING_RETRY_DELAY = 60000;
const RECONNECT_DELAY = 5000;

const SESSION_DIR = path.join(__dirname, "session");

const AUTH_REQUEST_ID = crypto.randomUUID();

//-------------------------------------------------------
// GLOBAL STATE
//-------------------------------------------------------

let sock = null;
let connectedNumber = "-";

let groupCache = {};

let pairingAttempt = 0;
let pairingInProgress = false;
let pairingCodeIssued = false;

let authenticationCompleted = false;
let authenticationCancelled = false;
let successNotificationInProgress = false;

let pairingTimer = null;
let reconnectTimer = null;

let startInProgress = false;

//-------------------------------------------------------
// WHATSAPP LOG FILE
//-------------------------------------------------------

const whatsappLogFile = path.join(
    __dirname,
    "WhatsApp_Log.txt"
);

//-------------------------------------------------------
// WRITE WHATSAPP LOG
//-------------------------------------------------------

function writeWhatsAppLog(
    direction,
    mode,
    type,
    sender,
    receiver,
    messageId,
    attachment = null,
    parseResult = null
) {

    if (!fs.existsSync(whatsappLogFile)) {

        const header =
            "Timestamp\t\tWay\t\tMode\t\tType\t\tSender\t\tReceiver\t\tMessageID\t\tAttachment\tParse\n";

        fs.writeFileSync(
            whatsappLogFile,
            header,
            "utf8"
        );
    }

    const now = new Date();

    const timestamp = now.toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false
    }).replace(",", "");

    let attachmentInfo = "-";

    if (attachment) {

        attachmentInfo =
            `${attachment.filename || "-"} | ` +
            `${attachment.mimeType || "-"} | ` +
            `${attachment.size || 0}`;
    }

    const logEntry = [
        timestamp,
        direction,
        mode,
        type,
        sender || "-",
        receiver || "-",
        messageId || "-",
        attachmentInfo,
        parseResult?.success === true
            ? "SUCCESS"
            : parseResult?.success === false
                ? "FAILED"
                : "-"
    ].join("\t") + "\n";

    fs.appendFileSync(
        whatsappLogFile,
        logEntry,
        "utf8"
    );
}

//-------------------------------------------------------
// LOAD WHATSAPP GROUP CACHE
//-------------------------------------------------------

async function loadGroupCache() {

    if (!sock || !sock.user) {
        throw new Error("WhatsApp socket is not connected.");
    }

    const groups = await sock.groupFetchAllParticipating();

    groupCache = {};

    Object.keys(groups).forEach((id) => {

        groupCache[
            groups[id].subject.toUpperCase()
        ] = id;

    });

    console.log(
        `Group Cache Loaded (${Object.keys(groupCache).length} Groups)`
    );
}

//-------------------------------------------------------
// AMAS API COMMUNICATION
//-------------------------------------------------------

async function sendToAMAS(endpoint, payload) {

    const response = await fetch(
        `${AMAS_URL}${endpoint}`,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(15000)
        }
    );

    const result = await response.json().catch(() => ({}));

    if (!response.ok || result.success !== true) {

        throw new Error(
            result.error ||
            result.message ||
            `AMAS HTTP Error: ${response.status}`
        );
    }

    return result;
}

//-------------------------------------------------------
// REQUEST PAIRING CODE
//-------------------------------------------------------

async function requestPairingCode(socket, state) {

    if (
        authenticationCompleted ||
        authenticationCancelled ||
        state.creds.registered ||
        pairingInProgress ||
        pairingCodeIssued
    ) {
        return;
    }

    if (pairingAttempt >= MAX_ATTEMPTS) {

        await cancelAuthentication(
            "Maximum pairing attempts reached."
        );

        return;
    }

    pairingInProgress = true;
    pairingAttempt++;

    console.log(
        `\nPairing Attempt: ${pairingAttempt}/${MAX_ATTEMPTS}`
    );

    try {

        //---------------------------------------------------
        // GENERATE PAIRING CODE
        //---------------------------------------------------

        const pairingCode =
            await socket.requestPairingCode(TARGET_NUMBER);

        if (
            typeof pairingCode !== "string" ||
            !/^[A-Z0-9]{8}$/.test(pairingCode)
        ) {
            throw new Error("Invalid pairing code generated.");
        }

        //---------------------------------------------------
        // SEND CODE TO AMAS
        //---------------------------------------------------

        const payload = {
            serverId: SERVER_ID,
            requestId: AUTH_REQUEST_ID,
            targetNumber: TARGET_NUMBER,
            pairingCode,
            attempt: pairingAttempt
        };

        await sendToAMAS(
            "/auth/request",
            payload
        );

        pairingCodeIssued = true;

        console.log(
            `Pairing code successfully delivered to AMAS. Attempt: ${pairingAttempt}`
        );

        //---------------------------------------------------
        // WAIT FOR AUTHENTICATION
        //---------------------------------------------------

        clearTimeout(pairingTimer);

        pairingTimer = setTimeout(() => {

            if (
                !authenticationCompleted &&
                !authenticationCancelled &&
                sock === socket
            ) {

                console.log(
                    "\nPairing attempt timed out. Reconnecting..."
                );

                pairingCodeIssued = false;

                try {
                    socket.end(
                        new Error("Pairing attempt timeout")
                    );
                } catch (err) {
                    console.error(
                        "Socket close error:",
                        err.message
                    );
                }
            }

        }, PAIRING_RETRY_DELAY);

    } catch (err) {

        console.error("Pairing request failed:");
        console.error("Error name:", err.name);
        console.error("Error message:", err.message);
        console.error("Error stack:", err.stack);
        console.error("Target number length:", String(TARGET_NUMBER).length);

        pairingCodeIssued = false;

        if (sock === socket) {

            try {
                socket.end(
                    new Error("Pairing request failed")
                );
            } catch (_) {}

        }

    } finally {

        pairingInProgress = false;

    }
}

//-------------------------------------------------------
// REPORT AUTHENTICATION SUCCESS TO AMAS
//-------------------------------------------------------

async function notifyAuthenticationSuccess() {

    if (
        authenticationCompleted ||
        successNotificationInProgress
    ) {
        return;
    }

    successNotificationInProgress = true;

    try {

        await sendToAMAS(
            "/auth/success",
            {
                requestId: AUTH_REQUEST_ID
            }
        );

        authenticationCompleted = true;

        clearTimeout(pairingTimer);

        console.log(
            "Authentication success reported to AMAS."
        );

    } catch (err) {

        console.error(
            "AMAS success notification failed:",
            err.message
        );

    } finally {

        successNotificationInProgress = false;

    }
}

//-------------------------------------------------------
// CANCEL AUTHENTICATION
//-------------------------------------------------------

async function cancelAuthentication(reason) {

    if (
        authenticationCancelled ||
        authenticationCompleted
    ) {
        return;
    }

    authenticationCancelled = true;

    clearTimeout(pairingTimer);
    clearTimeout(reconnectTimer);

    console.log(
        "\nAuthentication cancelled:",
        reason
    );

    try {

        await sendToAMAS(
            "/auth/cancel",
            {
                requestId: AUTH_REQUEST_ID
            }
        );

        console.log(
            "Authentication cancellation reported to AMAS."
        );

    } catch (err) {

        console.error(
            "AMAS cancellation notification failed:",
            err.message
        );

    }
}

//-------------------------------------------------------
// START WHATSAPP
//-------------------------------------------------------

async function startWhatsApp() {

    if (
        startInProgress ||
        authenticationCancelled
    ) {
        return;
    }

    startInProgress = true;

    try {

        const { state, saveCreds } =
            await useMultiFileAuthState(SESSION_DIR);

        sock = makeWASocket({

            auth: state,

            logger: P({
                level: "silent"
            }),

            printQRInTerminal: false,

            browser: [
                "HMAS SCHOOL",
                "Chrome",
                "1.0.0"
            ]

        });

        const currentSocket = sock;

        //---------------------------------------------------
        // CONNECTION UPDATE
        //---------------------------------------------------

        currentSocket.ev.on(
            "connection.update",
            async ({
                connection,
                qr,
                lastDisconnect
            }) => {

                //---------------------------------------------------
                // PAIRING CODE READINESS
                //---------------------------------------------------

                if (
                    qr &&
                    !state.creds.registered &&
                    !authenticationCompleted &&
                    !authenticationCancelled
                ) {

                    /*
                     * Baileys QR event is used only as a
                     * handshake-readiness signal.
                     *
                     * QR is never displayed or scanned.
                     */

                    await requestPairingCode(
                        currentSocket,
                        state
                    );
                }

                //---------------------------------------------------
                // WHATSAPP CONNECTED
                //---------------------------------------------------

                if (connection === "open") {

                    clearTimeout(pairingTimer);

                    connectedNumber =
                        currentSocket.user?.id?.split(":")[0] || "-";

                    console.log(
                        "\nWhatsApp Connected Successfully:",
                        connectedNumber
                    );

                    await notifyAuthenticationSuccess();

                    try {

                        await loadGroupCache();

                    } catch (err) {

                        console.error(
                            "Group cache loading failed:",
                            err.message
                        );

                    }

                    //---------------------------------------------------
                    // STARTUP TEST MESSAGE
                    //---------------------------------------------------

                    try {

                        await currentSocket.sendMessage(
                            "120363426678265149@g.us",
                            {
                                text:
                                    `🚀 Captain...HMIT Server Started.\nDate: ${new Date().toLocaleString()}`
                            }
                        );

                        console.log(
                            "Startup test message sent successfully."
                        );

                    } catch (err) {

                        console.error(
                            "Startup test message failed:",
                            err.message
                        );

                    }

                }

                //---------------------------------------------------
                // WHATSAPP DISCONNECTED
                //---------------------------------------------------

                if (connection === "close") {

                    clearTimeout(pairingTimer);

                    const statusCode =
                        lastDisconnect?.error?.output?.statusCode;

                    const shouldReconnect =
                        statusCode !== DisconnectReason.loggedOut;

                    console.log(
                        "\nWhatsApp Disconnected."
                    );

                    console.log(
                        "Disconnect status:",
                        statusCode || "Unknown"
                    );

                    if (
                        shouldReconnect &&
                        !authenticationCancelled
                    ) {

                        if (
                            !authenticationCompleted &&
                            !state.creds.registered &&
                            pairingAttempt >= MAX_ATTEMPTS
                        ) {

                            await cancelAuthentication(
                                "Maximum pairing attempts reached."
                            );

                            return;
                        }

                        console.log(
                            `Reconnecting in ${RECONNECT_DELAY / 1000} seconds...`
                        );

                        clearTimeout(reconnectTimer);

                        reconnectTimer = setTimeout(() => {

                            startInProgress = false;
                            pairingCodeIssued = false;

                            startWhatsApp();

                        }, RECONNECT_DELAY);

                    } else if (
                        statusCode === DisconnectReason.loggedOut
                    ) {

                        console.error(
                            "WhatsApp session logged out. Manual intervention required."
                        );

                    }

                }

            }
        );

        //-------------------------------------------------------
        // CREDENTIALS UPDATE
        //-------------------------------------------------------

        currentSocket.ev.on(
            "creds.update",
            saveCreds
        );

        //-------------------------------------------------------
        // INCOMING MESSAGES
        //-------------------------------------------------------

        currentSocket.ev.on(
            "messages.upsert",
            async ({ messages }) => {

                const msg = messages[0];

                if (!msg || !msg.message) {
                    return;
                }

                //---------------------------------------------------
                // IGNORE OWN MESSAGES
                //---------------------------------------------------

                if (msg.key.fromMe) {
                    return;
                }

                const from = msg.key.remoteJid;

                const senderNumber = (
                    msg.key.participantAlt ||
                    msg.key.remoteJidAlt ||
                    msg.key.participant ||
                    msg.key.remoteJid ||
                    "-"
                )
                    .replace("@s.whatsapp.net", "")
                    .replace("@lid", "");

                const isGroup = from.endsWith("@g.us");

                const mode = isGroup ? "GROUP" : "INDIV";

                const receiverNumber = connectedNumber;

                const messageId = msg.key.id || "-";

                let type = "TEXT";

                if (msg.message.documentMessage) {
                    type = "DOCU";
                } else if (msg.message.imageMessage) {
                    type = "IMAGE";
                } else if (msg.message.videoMessage) {
                    type = "VIDEO";
                } else if (msg.message.audioMessage) {
                    type = "AUDIO";
                }

                let text = "";

                if (msg.message.conversation) {

                    text = msg.message.conversation;

                } else if (msg.message.extendedTextMessage) {

                    text = msg.message.extendedTextMessage.text;

                } else {

                    return;

                }

                console.log(
                    "\n=============================="
                );

                console.log("NEW MESSAGE RECEIVED");
                console.log("==============================");

                console.log("FROM :", from);
                console.log("NAME :", senderNumber);
                console.log("TEXT :", text);

                const parserPayload = {
                    key: text,
                    sender: senderNumber
                };

                const parserResult =
                    await parseMessage(parserPayload);

                //---------------------------------------------------
                // PARSER SERVICE DISABLED
                //---------------------------------------------------

                if (
                    !parserResult.success &&
                    parserResult.code === "SERVICE_DISABLED"
                ) {

                    await sendToMobile(
                        senderNumber,
                        parserResult.error
                    );

                    return;
                }

                console.log(
                    "PARSER RESULT :",
                    parserResult
                );

                console.log(
                    "==============================\n"
                );

                writeWhatsAppLog(
                    "IN",
                    mode,
                    type,
                    senderNumber,
                    receiverNumber,
                    messageId,
                    null,
                    parserResult
                );

            }
        );

    } catch (err) {

        startInProgress = false;

        console.error(
            "WhatsApp startup error:",
            err.message
        );

        throw err;

    }
}

//-------------------------------------------------------
// SEND WHATSAPP GROUP MESSAGE
//-------------------------------------------------------

async function sendGroupMessage(
    groupName,
    message,
    attachment = null
) {

    if (!sock || !sock.user) {
        throw new Error("WhatsApp not connected.");
    }

    let file = null;

    if (attachment) {

        console.log(
            "Attachment Received:",
            attachment
        );

        file = await processAttachment(attachment);

    }

    let groupId =
        groupCache[groupName.toUpperCase()];

    if (!groupId) {

        console.log(
            `Group '${groupName}' not found in cache. Reloading...`
        );

        await loadGroupCache();

        groupId =
            groupCache[groupName.toUpperCase()];

        if (!groupId) {

            throw new Error(
                `Group Not Found: ${groupName}`
            );

        }

    }

    let sentMessage = null;

    if (file) {

        sentMessage = await sock.sendMessage(
            groupId,
            {
                document: file.buffer,
                mimetype: file.mimeType,
                fileName: file.filename,
                caption: message
            }
        );

    } else {

        sentMessage = await sock.sendMessage(
            groupId,
            {
                text: message
            }
        );

    }

    writeWhatsAppLog(
        "OUT",
        "GROUP",
        file ? "DOCU" : "TEXT",
        connectedNumber,
        groupName,
        sentMessage?.key?.id,
        file || null
    );

    console.log(
        `\nWhatsApp Group Message Sent: ${groupName}\n`
    );

    return sentMessage;
}

//-------------------------------------------------------
// SEND WHATSAPP TO MOBILE NUMBER
//-------------------------------------------------------

async function sendToMobile(
    mobile,
    message,
    attachment = null
) {

    if (!sock || !sock.user) {
        throw new Error("WhatsApp not connected.");
    }

    let file = null;
    let sentMessage = null;

    if (attachment) {

        console.log(
            "Attachment Received:",
            attachment
        );

        file = await processAttachment(attachment);

    }

    mobile = String(mobile).replace(/\D/g, "");

    if (mobile.length === 10) {
        mobile = "91" + mobile;
    }

    const chatId =
        mobile + "@s.whatsapp.net";

    if (file) {

        sentMessage = await sock.sendMessage(
            chatId,
            {
                document: file.buffer,
                mimetype: file.mimeType,
                fileName: file.filename,
                caption: message
            }
        );

    } else {

        sentMessage = await sock.sendMessage(
            chatId,
            {
                text: message
            }
        );

    }

    writeWhatsAppLog(
        "OUT",
        "INDIV",
        file ? "DOCU" : "TEXT",
        connectedNumber,
        mobile,
        sentMessage?.key?.id,
        file || null
    );

    console.log(
        `\nWhatsApp Sent To: ${mobile}\n`
    );

    return sentMessage;
}

//-------------------------------------------------------
// EXPORTS
//-------------------------------------------------------

module.exports = {

    startWhatsApp,

    sendGroupMessage,

    sendToMobile

};

