/******************************************************************

* PROJECT       : HMAS - AMAS
* FILE          : authentication.js
* VERSION       : 1.0.0
* AUTHOR        : Rana Ravish + Jarvis
* CREATED DATE  : 2026-12-17
* MODIFIED DATE : 2026-12-17
* PURPOSE       : Manage and persist WhatsApp authentication requests

******************************************************************/

const fs = require("fs");
const path = require("path");

const SETTINGS_FILE = path.join(__dirname, "../config/settings.json");
const REQUESTS_FILE = path.join(__dirname, "../data/auth_requests.json");

const settings = JSON.parse(
    fs.readFileSync(SETTINGS_FILE, "utf8")
);

const MAX_ATTEMPTS = settings.authentication.maxAttempts;

if (!Number.isInteger(MAX_ATTEMPTS) || MAX_ATTEMPTS < 1) {
    throw new Error("Invalid authentication.maxAttempts in settings.json");
}

/**
 * Load persisted authentication requests.
 */
function loadAuthRequests() {
    const data = JSON.parse(
        fs.readFileSync(REQUESTS_FILE, "utf8")
    );

    if (!data.requests || typeof data.requests !== "object") {
        throw new Error("Invalid auth_requests.json structure");
    }

    return data;
}

let authStore = loadAuthRequests();

const authenticationRequests = new Map(
    Object.entries(authStore.requests)
);

/**
 * Persist request metadata using an atomic file replacement.
 */
function saveAuthRequests() {
    const today = new Date().toISOString().slice(0, 10);

    authStore._fileInfo.modifiedDate = today;
    authStore.requests = Object.fromEntries(authenticationRequests);

    const tempFile = `${REQUESTS_FILE}.tmp`;

    fs.writeFileSync(
        tempFile,
        JSON.stringify(authStore, null, 2) + "\n",
        { mode: 0o600 }
    );

    fs.renameSync(tempFile, REQUESTS_FILE);
}

/**
 * Return a safe copy of request data.
 */
function safeCopy(request) {
    return JSON.parse(JSON.stringify(request));
}

/**
 * Create and persist a new authentication request.
 * Pairing codes must never be passed or stored here.
 */
async function createAuthRequest(requestData) {
    if (!requestData || typeof requestData !== "object") {
        throw new Error("Invalid request data");
    }

    const { requestId, serverId, targetNumber, attempt } = requestData;

    if (
        typeof requestId !== "string" || !requestId.trim() ||
        typeof serverId !== "string" || !serverId.trim() ||
        typeof targetNumber !== "string" ||
        !/^\d{10,15}$/.test(targetNumber) ||
        !Number.isInteger(attempt) ||
        attempt < 1 ||
        attempt > MAX_ATTEMPTS
    ) {
        throw new Error("Invalid authentication request fields");
    }

    if (authenticationRequests.has(requestId)) {
        throw new Error("Request ID already exists");
    }

    const now = new Date().toISOString();

    const request = {
        requestId,
        serverId,
        targetNumber,
        attempt,
        status: "pending",
        createdAt: now,
        updatedAt: now
    };

    authenticationRequests.set(requestId, request);
    saveAuthRequests();

    return safeCopy(request);
}

/**
 * Update the pairing attempt number.
 */
async function updateAuthAttempt(requestId, attempt) {
    const request = authenticationRequests.get(requestId);

    if (!request) {
        throw new Error("Authentication request not found");
    }

    if (request.status !== "pending") {
        throw new Error("Authentication request is not pending");
    }

    if (
        !Number.isInteger(attempt) ||
        attempt <= request.attempt ||
        attempt > MAX_ATTEMPTS
    ) {
        throw new Error("Invalid authentication attempt number");
    }

    request.attempt = attempt;
    request.updatedAt = new Date().toISOString();

    saveAuthRequests();

    return safeCopy(request);
}

/**
 * Mark an authentication request as successful.
 */
async function completeAuthRequest(requestId) {
    const request = authenticationRequests.get(requestId);

    if (!request) {
        throw new Error("Authentication request not found");
    }

    if (request.status !== "pending") {
        throw new Error("Authentication request is not pending");
    }

    request.status = "success";
    request.updatedAt = new Date().toISOString();

    saveAuthRequests();

    return safeCopy(request);
}

/**
 * Cancel an authentication request.
 */
async function cancelAuthRequest(requestId) {
    const request = authenticationRequests.get(requestId);

    if (!request) {
        throw new Error("Authentication request not found");
    }

    if (request.status !== "pending") {
        throw new Error("Authentication request is not pending");
    }

    request.status = "cancelled";
    request.updatedAt = new Date().toISOString();

    saveAuthRequests();

    return safeCopy(request);
}

/**
 * Retrieve authentication request status.
 */
function getAuthRequestStatus(requestId) {
    const request = authenticationRequests.get(requestId);

    return request ? safeCopy(request) : null;
}

module.exports = {
    MAX_ATTEMPTS,
    authenticationRequests,
    createAuthRequest,
    updateAuthAttempt,
    completeAuthRequest,
    cancelAuthRequest,
    getAuthRequestStatus
};
