/******************************************************************

* PROJECT       : HMAS - AMAS
* FILE          : messageStore.js
* VERSION       : 1.0.0
* AUTHOR        : Rana Ravish + Jarvis
* CREATED DATE  : 2026-12-17
* MODIFIED DATE : 2026-12-17
* PURPOSE       : Persistent WhatsApp message metadata storage

******************************************************************/

const fs = require("fs");
const path = require("path");

const STORE_FILE = path.join(__dirname, "../data/message_store.json");

let messageStore = {
    _fileInfo: {
        project: "HMAS - AMAS",
        file: "message_store.json",
        version: "1.0.0",
        author: "Rana Ravish + Jarvis",
        createdDate: "2026-12-17",
        modifiedDate: "2026-12-17",
        purpose: "Persistent WhatsApp message metadata"
    },
    messages: {}
};

/**
 * Load message records from disk.
 */
function loadMessageStore() {
    if (!fs.existsSync(STORE_FILE)) {
        saveMessageStore();
        return messageStore;
    }

    const storedData = JSON.parse(
        fs.readFileSync(STORE_FILE, "utf8")
    );

    if (!storedData.messages || typeof storedData.messages !== "object") {
        throw new Error("Invalid message_store.json structure");
    }

    messageStore = storedData;
    return messageStore;
}

/**
 * Save message records atomically.
 */
function saveMessageStore() {
    messageStore._fileInfo.modifiedDate =
        new Date().toISOString().slice(0, 10);

    const tempFile = `${STORE_FILE}.tmp`;

    fs.writeFileSync(
        tempFile,
        JSON.stringify(messageStore, null, 2) + "\n",
        { mode: 0o600 }
    );

    fs.renameSync(tempFile, STORE_FILE);
}

/**
 * Store outgoing WhatsApp message metadata.
 */
function storeOutgoingMessage(messageData) {
    if (!messageData || typeof messageData !== "object") {
        throw new Error("Invalid message data");
    }

    const { messageId, chatId, messageType } = messageData;

    if (
        typeof messageId !== "string" || !messageId.trim() ||
        typeof chatId !== "string" || !chatId.trim()
    ) {
        throw new Error("Message ID and chat ID are required");
    }

    if (messageStore.messages[messageId]) {
        throw new Error("Message ID already exists");
    }

    const record = {
        messageId,
        chatId,
        messageType: messageType || "text",
        direction: "outgoing",
        createdAt: new Date().toISOString()
    };

    messageStore.messages[messageId] = record;
    saveMessageStore();

    return { ...record };
}

/**
 * Retrieve a stored message by WhatsApp message ID.
 */
function getStoredMessage(messageId) {
    const record = messageStore.messages[messageId];

    return record ? { ...record } : null;
}

/**
 * Retrieve all stored message records.
 */
function getAllStoredMessages() {
    return Object.values(messageStore.messages).map(
        record => ({ ...record })
    );
}

module.exports = {
    loadMessageStore,
    saveMessageStore,
    storeOutgoingMessage,
    getStoredMessage,
    getAllStoredMessages
};

// Load existing records when the module starts.
loadMessageStore();
