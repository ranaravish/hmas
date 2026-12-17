/******************************************************************

* PROJECT       : HMAS - AMAS
* FILE          : message.js
* VERSION       : 1.0.0
* AUTHOR        : Rana Ravish + Jarvis
* CREATED DATE  : 2026-12-17
* MODIFIED DATE : 2026-12-17
* PURPOSE       : Centralized WhatsApp message delivery service

******************************************************************/

const whatsapp = require("./whatsapp");

/**
 * Send a text message to a mobile number.
 */
async function sendMessage(mobile, message) {
    return whatsapp.sendToMobile(mobile, message);
}

/**
 * Deliver a temporary WhatsApp pairing code.
 */
async function sendPairingCode(mobile, pairingCode, serverId) {
    if (
        typeof pairingCode !== "string" ||
        !/^[A-Z0-9]{8}$/.test(pairingCode)
    ) {
        throw new Error("Invalid WhatsApp pairing code");
    }

    const message = [
        "HMAS WhatsApp Authentication",
        "",
        `Server: ${serverId}`,
        `Pairing Code: ${pairingCode}`,
        "",
        "Enter this code on the original WhatsApp account.",
        "Do not share this code with anyone else."
    ].join("\n");

    return whatsapp.sendToMobile(mobile, message);
}

module.exports = {
    sendMessage,
    sendPairingCode
};
