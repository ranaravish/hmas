
'use strict';

const { parseMessage } = require('./parser');
const { processAttachment } = require('./attachment');
const fs = require('fs');
const path = require('path');

// =========================================================
// CONFIGURATION
// =========================================================

const STARTUP_NOTIFICATION_MOBILE = '9204040424';

// Session stored beside this file
const SESSION_DIR = path.join(__dirname, 'session');

// Reconnection settings
const RECONNECT_BASE_DELAY_MS = 5000;
const RECONNECT_MAX_DELAY_MS = 60000;

let sock = null;
let connectedNumber = '-';
let groupCache = {};

let reconnectTimer = null;
let reconnectAttempts = 0;
let startInProgress = false;
let manuallyStopped = false;
let activeSocketGeneration = 0;

// =========================================================
// WHATSAPP LOG FILE
// =========================================================

const whatsappLogFile = path.join(
    __dirname,
    'WhatsApp_Log.txt'
);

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
    try {
        if (!fs.existsSync(whatsappLogFile)) {
            fs.writeFileSync(
                whatsappLogFile,
                'Timestamp\tWay\tMode\tType\tSender\tReceiver\tMessageID\tAttachment\tParse\n',
                'utf8'
            );
        }

        const timestamp = new Date()
            .toLocaleString('en-IN', {
                timeZone: 'Asia/Kolkata',
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false
            })
            .replace(',', '');

        const attachmentInfo = attachment
            ? `${attachment.filename || '-'} | ${attachment.mimeType || '-'} | ${attachment.size || 0}`
            : '-';

        let parseStatus = '-';

        if (parseResult?.success === true) {
            parseStatus = 'SUCCESS';
        } else if (parseResult?.success === false) {
            parseStatus = 'FAILED';
        }

        const logEntry = [
            timestamp,
            direction || '-',
            mode || '-',
            type || '-',
            sender || '-',
            receiver || '-',
            messageId || '-',
            attachmentInfo,
            parseStatus
        ].join('\t') + '\n';

        fs.appendFileSync(
            whatsappLogFile,
            logEntry,
            'utf8'
        );

    } catch (error) {
        console.error(
            'WhatsApp log write failed:',
            error.message
        );
    }
}


// =========================================================
// BAILEYS IMPORTS - COMMONJS COMPATIBILITY
// =========================================================

let makeWASocket;
let useMultiFileAuthState;
let DisconnectReason;
let fetchLatestWaWebVersion;

let baileysLoadPromise = null;

async function loadBaileys() {

    if (!baileysLoadPromise) {

        baileysLoadPromise = import('@whiskeysockets/baileys')
            .then(baileys => {

                makeWASocket = baileys.default;
                useMultiFileAuthState = baileys.useMultiFileAuthState;
                DisconnectReason = baileys.DisconnectReason;
                fetchLatestWaWebVersion = baileys.fetchLatestWaWebVersion;

                console.log('✅ Baileys 7.x loaded successfully.');

            })
            .catch(error => {

                baileysLoadPromise = null;
                throw error;

            });
    }

    return baileysLoadPromise;
}

const P = require('pino');
const qrcode = require('qrcode-terminal');


// =========================================================
// HELPERS
// =========================================================

function isSocketReady() {
    return Boolean(sock && sock.user);
}

// =========================================================
// MOBILE NUMBER NORMALIZATION
// =========================================================

function normalizeMobileNumber(value) {

    let mobile = String(value ?? '').replace(/\D/g, '');

    // Default India country code
    if (mobile.length === 10) {
        mobile = '91' + mobile;
    }

    // International E.164 maximum 15 digits
    if (mobile.length < 11 || mobile.length > 15) {
        throw new Error(
            `Invalid mobile number: ${mobile || '(empty)'}`
        );
    }

    return mobile;
}

// =========================================================
// FETCH LATEST WHATSAPP WEB VERSION
// =========================================================

async function getWhatsAppWebVersion() {

    if (typeof fetchLatestWaWebVersion !== 'function') {
        console.warn(
            'Live WhatsApp Web version function unavailable.'
        );

        return undefined;
    }

    try {

        console.log(
            '\n🌐 Fetching latest WhatsApp Web version...\n'
        );

        const result = await fetchLatestWaWebVersion();

        if (
            result?.version &&
            Array.isArray(result.version) &&
            result.version.length >= 3
        ) {

            console.log(
                '✅ WhatsApp Web Version:',
                result.version.join('.')
            );

            console.log(
                'Version Status:',
                result.isLatest ? 'Latest' : 'Available'
            );

            return result.version;
        }

        console.warn(
            '⚠️ Live version unavailable. Using Baileys default version.'
        );

        if (result?.error) {
            console.error(
                'Version fetch error:',
                result.error.message || result.error
            );
        }

    } catch (error) {

        console.error(
            '⚠️ WhatsApp version fetch failed:',
            error.message
        );
    }

    return undefined;
}

// =========================================================
// RECONNECT HANDLER
// =========================================================

function scheduleReconnect(reason = 'Connection closed') {

    if (manuallyStopped || reconnectTimer) {
        return;
    }

    reconnectAttempts++;

    const delay = Math.min(
        RECONNECT_BASE_DELAY_MS *
        (2 ** Math.min(reconnectAttempts - 1, 5)),
        RECONNECT_MAX_DELAY_MS
    );

    console.log(
        `\n🔄 ${reason}. Reconnecting in ${Math.round(delay / 1000)} seconds...\n`
    );

    reconnectTimer = setTimeout(async () => {

        reconnectTimer = null;

        try {

            await startWhatsApp();

        } catch (error) {

            console.error(
                'Reconnect failed:',
                error.message
            );

            scheduleReconnect('Reconnect attempt failed');
        }

    }, delay);
}

// =========================================================
// LOAD GROUP CACHE
// =========================================================

async function loadGroupCache() {

    if (!isSocketReady()) {
        throw new Error(
            'WhatsApp is not connected.'
        );
    }

    const groups = await sock.groupFetchAllParticipating();

    const newCache = {};

    Object.keys(groups || {}).forEach(id => {

        const groupName = groups[id]?.subject;

        if (groupName) {
            newCache[groupName.toUpperCase()] = id;
        }

    });

    groupCache = newCache;

    console.log(
        `✅ Group Cache Loaded (${Object.keys(groupCache).length} Groups)\n`
    );

    return groupCache;
}

// =========================================================
// START WHATSAPP
// =========================================================

async function startWhatsApp() {

    if (startInProgress) {

        console.log(
            'WhatsApp startup already in progress.'
        );

        return;
    }

    if (isSocketReady()) {

        console.log(
            'WhatsApp is already connected.'
        );

        return;
    }

    startInProgress = true;
    manuallyStopped = false;

    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }

    const generation = ++activeSocketGeneration;

    try {
        await loadBaileys();    
        console.log(
            '\n🚀 Starting WhatsApp...\n'
        );

        fs.mkdirSync(
            SESSION_DIR,
            { recursive: true }
        );

        const {
            state,
            saveCreds
        } = await useMultiFileAuthState(SESSION_DIR);

        // Fetch live WhatsApp Web version
        const version = await getWhatsAppWebVersion();

        const socketConfig = {

            auth: state,

            logger: P({
                level: 'silent'
            }),

            printQRInTerminal: false,

            markOnlineOnConnect: false,

            syncFullHistory: false
        };

        // Apply explicit version only when available
        if (version) {
            socketConfig.version = version;
        }

        console.log(
            '\n🔌 Initializing WhatsApp Socket...\n'
        );

        const newSocket = makeWASocket(socketConfig);

        sock = newSocket;

        // Save authentication credentials
        newSocket.ev.on(
            'creds.update',
            saveCreds
        );

        // =================================================
        // CONNECTION UPDATE
        // =================================================

        newSocket.ev.on(
            'connection.update',
            async ({
                connection,
                qr,
                lastDisconnect
            }) => {

                if (
                    generation !== activeSocketGeneration ||
                    newSocket !== sock
                ) {
                    return;
                }

                // QR GENERATION
                if (qr) {

                    console.log(
                        '\n📱 SCAN THIS WHATSAPP QR CODE\n'
                    );

                    qrcode.generate(qr, {
                        small: true
                    });
                }

                // CONNECTING
                if (connection === 'connecting') {

                    console.log(
                        '⏳ WhatsApp Connecting...'
                    );
                }

                // CONNECTED
                if (connection === 'open') {

                    reconnectAttempts = 0;

                    connectedNumber =
                        newSocket.user?.id?.split(':')[0] || '-';

                    console.log(
                        '\n✅ WhatsApp Connected Successfully:',
                        connectedNumber
                    );

                    // Load groups
                    try {

                        await loadGroupCache();

                    } catch (error) {

                        console.error(
                            'Group cache loading failed:',
                            error.message
                        );
                    }

                    // Startup notification
                    try {

                        await sendToMobile(
                            STARTUP_NOTIFICATION_MOBILE,
                            `🚀 Captain...DAV_HZBG Server Started.
Date : ${new Date().toLocaleString()}`
                        );

                        console.log(
                            '✅ Startup notification sent:',
                            STARTUP_NOTIFICATION_MOBILE
                        );

                    } catch (error) {

                        console.error(
                            'Startup notification failed:',
                            error.message
                        );
                    }
                }

                // DISCONNECTED
                if (connection === 'close') {

                    const statusCode =
                        lastDisconnect?.error?.output?.statusCode;

                    const disconnectMessage =
                        lastDisconnect?.error?.message ||
                        'Unknown reason';

                    console.log(
                        '\n❌ WhatsApp Disconnected.'
                    );

                    console.log(
                        'Status Code:',
                        statusCode ?? 'Unavailable'
                    );

                    console.log(
                        'Reason:',
                        disconnectMessage
                    );

                    if (lastDisconnect?.error) {

                        console.dir(
                            lastDisconnect.error,
                            { depth: 4 }
                        );
                    }

                    sock = null;
                    connectedNumber = '-';
                    groupCache = {};

                    // Logged out
                    if (
                        statusCode === DisconnectReason.loggedOut
                    ) {

                        console.log(
                            '\n⛔ WhatsApp logged out. Session retained. New QR may be required.\n'
                        );

                        return;
                    }

                    // Other errors: controlled reconnect
                    scheduleReconnect(
                        `Connection closed (status ${statusCode ?? 'unknown'})`
                    );
                }

            }
        );

        // =================================================
        // INCOMING MESSAGES
        // =================================================

        newSocket.ev.on('messages.upsert',async ({ messages, type }) => {
        
        //Incomming error check
         console.log('\n📩 MESSAGES UPSERT EVENT');
         console.log('Event Type:', type);
         console.log('Message Count:', messages?.length || 0);
                
           for (const msg of messages || []) 
            {
                console.log('📨 MESSAGE DETAILS:', 
                {
                remoteJid: msg.key?.remoteJid,
                fromMe: msg.key?.fromMe,
                messageId: msg.key?.id,
                messageType: Object.keys(msg.message || {})
                });
            }        
                
                
                
                
                if (
                    generation !== activeSocketGeneration ||
                    newSocket !== sock
                ) {
                    return;
                }

                if (
                    type !== 'notify' ||
                    !Array.isArray(messages) ||
                    messages.length === 0
                ) {
                    return;
                }

                for (const msg of messages) {

                    try {

                        if (
                            !msg?.message ||
                            msg.key?.fromMe
                        ) {
                            continue;
                        }

                        const from = msg.key?.remoteJid;

                        if (!from) {
                            continue;
                        }

                        // SENDER NUMBER
                        const senderJid =
                            msg.key?.participantAlt ||
                            msg.key?.remoteJidAlt ||
                            msg.key?.participant ||
                            msg.key?.remoteJid ||
                            '-';

                        const senderNumber = String(senderJid)
                            .replace(/@(s\.whatsapp\.net|lid|g\.us)$/i, '')
                            .replace(/:\d+$/, '');

                        // MESSAGE MODE
                        const isGroup = from.endsWith('@g.us');

                        const mode = isGroup
                            ? 'GROUP'
                            : 'INDIV';

                        const receiverNumber = connectedNumber;

                        const messageId =
                            msg.key?.id || '-';

                        // MESSAGE TYPE
                        let typeLabel = 'TEXT';

                        if (msg.message.documentMessage) {
                            typeLabel = 'DOCU';
                        } else if (msg.message.imageMessage) {
                            typeLabel = 'IMAGE';
                        } else if (msg.message.videoMessage) {
                            typeLabel = 'VIDEO';
                        } else if (msg.message.audioMessage) {
                            typeLabel = 'AUDIO';
                        }

                        // EXTRACT TEXT
                        const messageContent = msg.message;

                        const text =
                            messageContent.conversation ||
                            messageContent.extendedTextMessage?.text ||
                            messageContent.imageMessage?.caption ||
                            messageContent.videoMessage?.caption ||
                            messageContent.documentMessage?.caption ||
                            '';

                        if (!text.trim()) {

                            console.log(
                                `Non-text message received (${typeLabel}) from ${senderNumber}`
                            );

                            writeWhatsAppLog(
                                'IN',
                                mode,
                                typeLabel,
                                senderNumber,
                                receiverNumber,
                                messageId
                            );

                            continue;
                        }

                        console.log(
                            '\n=============================='
                        );

                        console.log(
                            'NEW MESSAGE RECEIVED'
                        );

                        console.log(
                            '=============================='
                        );

                        console.log(
                            'FROM:',
                            from
                        );

                        console.log(
                            'SENDER:',
                            senderNumber
                        );

                        console.log(
                            'TEXT:',
                            text
                        );

                        // PARSER
                        const parserResult = await parseMessage({

                            key: text,

                            sender: senderNumber

                        });

                        // SERVICE DISABLED
                        if (
                            !parserResult?.success &&
                            parserResult?.code === 'SERVICE_DISABLED'
                        ) {

                            await sendToMobile(
                                senderNumber,
                                parserResult.error
                            );
                        }

                        console.log(
                            'PARSER RESULT:',
                            parserResult
                        );

                        console.log(
                            '==============================\n'
                        );

                        // LOG MESSAGE
                        writeWhatsAppLog(
                            'IN',
                            mode,
                            typeLabel,
                            senderNumber,
                            receiverNumber,
                            messageId,
                            null,
                            parserResult
                        );

                    } catch (error) {

                        console.error(
                            'Incoming message processing error:',
                            error
                        );
                    }
                }
            }
        );

    } catch (error) {

        console.error(
            '\n❌ WhatsApp startup error:',
            error
        );

        sock = null;

        scheduleReconnect(
            'WhatsApp startup failed'
        );

    } finally {

        startInProgress = false;
    }
}

// =========================================================
// SEND GROUP MESSAGE
// =========================================================

async function sendGroupMessage(
    groupName,
    message,
    attachment = null
) {

    if (!isSocketReady()) {
        throw new Error('WhatsApp not connected.');
    }

    if (!groupName) {
        throw new Error('Group name is missing.');
    }

    let file = null;

    if (attachment) {

        console.log(
            'Attachment Received:',
            attachment
        );

        file = await processAttachment(attachment);
    }

    // GROUP CACHE
    let groupId =
        groupCache[String(groupName).toUpperCase()];

    if (!groupId) {

        console.log(
            `Group '${groupName}' not found. Reloading cache...`
        );

        await loadGroupCache();

        groupId =
            groupCache[String(groupName).toUpperCase()];

        if (!groupId) {

            throw new Error(
                `Group Not Found: ${groupName}`
            );
        }
    }

    // SEND MESSAGE
    const sentMessage = file

        ? await sock.sendMessage(
            groupId,
            {
                document: file.buffer,
                mimetype: file.mimeType,
                fileName: file.filename,
                caption: message
            }
        )

        : await sock.sendMessage(
            groupId,
            {
                text: message
            }
        );

    // LOG
    writeWhatsAppLog(
        'OUT',
        'GROUP',
        file ? 'DOCU' : 'TEXT',
        connectedNumber,
        groupName,
        sentMessage?.key?.id,
        file || null
    );

    console.log(
        `\n✅ WhatsApp Group Message Sent: ${groupName}\n`
    );

    return sentMessage;
}

// =========================================================
// SEND INDIVIDUAL WHATSAPP MESSAGE
// =========================================================

async function sendToMobile(
    mobile,
    message,
    attachment = null
) {

    if (!mobile) {
        throw new Error('Mobile number is missing.');
    }

    if (!isSocketReady()) {
        throw new Error('WhatsApp not connected.');
    }

    // NORMALIZE NUMBER
    const normalizedMobile =
        normalizeMobileNumber(mobile);

    const chatId =
        `${normalizedMobile}@s.whatsapp.net`;

    // ATTACHMENT
    let file = null;

    if (attachment) {

        console.log(
            'Attachment Received:',
            attachment
        );

        file = await processAttachment(attachment);
    }

    // SEND
    const sentMessage = file

        ? await sock.sendMessage(
            chatId,
            {
                document: file.buffer,
                mimetype: file.mimeType,
                fileName: file.filename,
                caption: message
            }
        )

        : await sock.sendMessage(
            chatId,
            {
                text: message
            }
        );

    // LOG
    writeWhatsAppLog(
        'OUT',
        'INDIV',
        file ? 'DOCU' : 'TEXT',
        connectedNumber,
        normalizedMobile,
        sentMessage?.key?.id,
        file || null
    );

    console.log(
        `\n✅ WhatsApp Sent To: ${normalizedMobile}\n`
    );

    return sentMessage;
}

// =========================================================
// STOP WHATSAPP
// =========================================================

async function stopWhatsApp() {

    manuallyStopped = true;

    if (reconnectTimer) {

        clearTimeout(reconnectTimer);

        reconnectTimer = null;
    }

    activeSocketGeneration++;

    const currentSocket = sock;

    sock = null;

    connectedNumber = '-';

    groupCache = {};

    if (currentSocket) {

        try {

            currentSocket.end(undefined);

        } catch (error) {

            console.warn(
                'WhatsApp socket stop warning:',
                error.message
            );
        }
    }

    console.log(
        '🛑 WhatsApp stopped.'
    );
}

// =========================================================
// EXPORTS
// =========================================================

module.exports = {

    startWhatsApp,

    stopWhatsApp,

    sendGroupMessage,

    sendToMobile

};
