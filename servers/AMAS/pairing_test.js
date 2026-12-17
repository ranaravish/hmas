
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason
} = require("@whiskeysockets/baileys");

const path = require("path");
const pino = require("pino");

const PHONE_NUMBER = "919204040424";
const SESSION_DIR = path.join(__dirname, "pairing_test_session");

async function startPairingTest() {
    console.log("Starting isolated WhatsApp pairing test...");

    const { state, saveCreds } =
        await useMultiFileAuthState(SESSION_DIR);

    const sock = makeWASocket({
        auth: state,
        logger: pino({ level: "silent" }),
        printQRInTerminal: false,
        browser: ["HMAS Pairing Test", "Chrome", "1.0.0"]
    });

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", (update) => {
        const { connection, lastDisconnect } = update;

        if (connection === "connecting") {
            console.log("WhatsApp connecting...");
        }

        if (connection === "open") {
            console.log("\nSUCCESS: WhatsApp connected!");
            console.log("Connected account:", sock.user?.id);
        }

        if (connection === "close") {
            const statusCode =
                lastDisconnect?.error?.output?.statusCode;

            console.log("Connection closed. Status:", statusCode);

            if (statusCode === DisconnectReason.loggedOut) {
                console.log("Session logged out.");
            }
        }
    });

    if (state.creds.registered) {
        console.log("Existing registered session found.");
        console.log("Pairing request skipped.");
        return;
    }

    try {
        console.log("Waiting for WhatsApp server handshake...");

        await sock.waitForConnectionUpdate(
            update => Boolean(update.qr),
            60000
        );

        console.log("WhatsApp server handshake received.");
        console.log("Requesting phone-number pairing code...");

        const code = await sock.requestPairingCode(PHONE_NUMBER);

        console.log("\n================================");
        console.log("WHATSAPP PAIRING CODE:", code);
        console.log("================================\n");

        console.log("Enter the code on your target phone:");
        console.log(
            "WhatsApp > Linked Devices > Link a Device > Link with phone number instead"
        );

    } catch (error) {
        console.error("\nPairing test failed:", error.message);
    }
}

startPairingTest().catch(error => {
    console.error("Test startup failed:", error);
});

