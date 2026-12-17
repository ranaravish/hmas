/******************************************************************

* PROJECT       : HMAS - AMAS
* FILE          : amas_server_3001.js
* VERSION       : 1.0.0
* AUTHOR        : Rana Ravish + Jarvis
* CREATED DATE  : 2026-12-17
* MODIFIED DATE : 2026-12-17
* PURPOSE       : Main REST API server for HMAS Universal WhatsApp Server

******************************************************************/

const express = require("express");

const settings = require("./config/settings.json");

const whatsapp = require("./services/whatsapp");
const message = require("./services/message");

const authentication = require("./services/authentication");
const serverMapping = require("./services/serverMapping");

const app = express();

const PORT = settings.server.port;

app.use(express.json({ limit: "1mb" }));

/**
 * Validate server identity and target WhatsApp number.
 */
/**
 * Health check.
 */
app.get("/", (req, res) => {
    res.json({
        success: true,
        server: "HMAS AMAS Universal WhatsApp Server",
        port: PORT,
        whatsapp: whatsapp.getConnectionStatus()
    });
});

/**============================================================================
 Receive pairing code and deliver it to the configured alternate number.
===============================================================================
 */
app.post("/auth/request", async (req, res) => {
    try {
        const {
            serverId,
            requestId,
            targetNumber,
            pairingCode,
            attempt
        } = req.body;

        if (
            typeof pairingCode !== "string" ||
            !/^[A-Z0-9]{8}$/.test(pairingCode)
        ) {
            return res.status(400).json({
                success: false,
                error: "Invalid pairing code"
            });
        }

        const server = await serverMapping.getServerMapping(serverId);

        if (
             String(server.targetNumber).replace(/\D/g, "") !==
             String(targetNumber).replace(/\D/g, "")
            ) {
                throw new Error("Target number does not match ODS mapping");
            }

        const existing = authentication.getAuthRequestStatus(requestId);

        let request;

        if (existing) {
            if (
                existing.serverId !== serverId ||
                existing.targetNumber !== targetNumber
            ) {
                return res.status(409).json({
                    success: false,
                    error: "Request identity mismatch"
                });
            }

            request = await authentication.updateAuthAttempt(
                requestId,
                attempt
            );
        } else {
            request = await authentication.createAuthRequest({
                requestId,
                serverId,
                targetNumber,
                attempt
            });
        }

        await message.sendPairingCode(
            server.notificationNumber,
            pairingCode,
            serverId
        );

        return res.json({
            success: true,
            message: "Pairing code delivered",
            requestId: request.requestId,
            attempt: request.attempt
        });

    } catch (error) {
        console.error("Authentication request failed:", error.message);

        return res.status(400).json({
            success: false,
            error: error.message
        });
    }
});

/**
 * Report successful WhatsApp authentication.
 */
app.post("/auth/success", async (req, res) => {
    try {
        const { requestId } = req.body;

        if (typeof requestId !== "string" || !requestId.trim()) {
            return res.status(400).json({
                success: false,
                error: "requestId is required"
            });
        }

        const request = await authentication.completeAuthRequest(requestId);

        return res.json({
            success: true,
            message: "Authentication completed",
            request
        });

    } catch (error) {
        return res.status(400).json({
            success: false,
            error: error.message
        });
    }
});

/**
 * Cancel an authentication request.
 */
app.post("/auth/cancel", async (req, res) => {
    try {
        const { requestId } = req.body;

        if (typeof requestId !== "string" || !requestId.trim()) {
            return res.status(400).json({
                success: false,
                error: "requestId is required"
            });
        }

        const request = await authentication.cancelAuthRequest(requestId);

        return res.json({
            success: true,
            message: "Authentication request cancelled",
            request
        });

    } catch (error) {
        return res.status(400).json({
            success: false,
            error: error.message
        });
    }
});

/**
 * Retrieve authentication request status.
 */
app.get("/auth/status/:requestId", (req, res) => {
    const request = authentication.getAuthRequestStatus(
        req.params.requestId
    );

    if (!request) {
        return res.status(404).json({
            success: false,
            error: "Authentication request not found"
        });
    }

    return res.json({
        success: true,
        request
    });
});

/**
 * Existing individual WhatsApp message API.
 * Accepts mobile and data.message payload fields.
 */
app.post("/send", async (req, res) => {
    try {
        const { mobile, data, message: messageText } = req.body;

        const text = data?.message || messageText;

        if (!mobile || !text) {
            return res.status(400).json({
                success: false,
                error: "mobile and data.message are required"
            });
        }

        const result = await message.sendMessage(mobile, text);

        return res.json({
            success: true,
            message: "WhatsApp message sent",
            messageId: result?.key?.id || null
        });

    } catch (error) {
        return res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

/**
 * Unknown route handler.
 */
app.use((req, res) => {
    res.status(404).json({
        success: false,
        error: "API endpoint not found"
    });
});

/**
 * Start AMAS application.
 */
async function startServer() {
    try {
        await whatsapp.startWhatsApp();

        app.listen(PORT, settings.server.host, () => {
            console.log("========================================");
            console.log("HMAS AMAS Universal WhatsApp Server");
            console.log("HTTP Server:", PORT);
            console.log("Environment:", settings.server.environment);
            console.log("========================================");
        });

    } catch (error) {
        console.error("AMAS startup failed:", error.message);
        process.exitCode = 1;
    }
}

startServer();

