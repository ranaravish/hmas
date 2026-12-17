/******************************************************************

* PROJECT       : HMAS - AMAS
* FILE          : serverMapping.js
* VERSION       : 1.0.0
* AUTHOR        : Rana Ravish + Jarvis
* CREATED DATE  : 2026-12-17
* MODIFIED DATE : 2026-12-17
* PURPOSE       : Read and validate server mappings from ODS workbook

******************************************************************/

const fs = require("fs");
const path = require("path");

const ODS_FILE = path.join(__dirname, "../auth_numbers.ods");

async function readServerMappings() {
    if (!fs.existsSync(ODS_FILE)) {
        throw new Error("auth_numbers.ods file not found");
    }

    const { parseWorkbook } = await import("@office-open/ods");

    const workbook = await parseWorkbook(fs.readFileSync(ODS_FILE));

    const sheet = workbook.worksheets.find(
        item => item.name === "Server_Mapping"
    );

    if (!sheet || !Array.isArray(sheet.rows)) {
        throw new Error("Server_Mapping sheet not found or invalid");
    }

    const mappings = {};

    const getCell = (row, reference) =>
        row.cells?.find(cell => cell.reference === reference)?.value;

    const header = sheet.rows.find(row => row.rowNumber === 1);

    if (
        getCell(header, "A1") !== "Server_ID" ||
        getCell(header, "B1") !== "Target_Number" ||
        getCell(header, "C1") !== "Notification_Number" ||
        getCell(header, "D1") !== "Enabled"
    ) {
        throw new Error("Invalid Server_Mapping column headers");
    }

    for (const row of sheet.rows) {
        if (row.rowNumber === 1) continue;

        const serverId = getCell(row, `A${row.rowNumber}`);

        if (typeof serverId !== "string" || !serverId.trim()) {
            continue;
        }

        if (mappings[serverId]) {
            throw new Error(`Duplicate server ID: ${serverId}`);
        }

        mappings[serverId] = {
             targetNumber: String(
                getCell(row, `B${row.rowNumber}`) ?? ""
             ).replace(/\D/g, ""),

             notificationNumber: String(
                getCell(row, `C${row.rowNumber}`) ?? ""
             ).replace(/\D/g, ""),

             enabled: getCell(row, `D${row.rowNumber}`) === true
    };
    }

    return mappings;
}

async function getServerMapping(serverId) {
    const mappings = await readServerMappings();
    const mapping = mappings[serverId];

    if (!mapping) {
        throw new Error("Server is not registered in auth_numbers.ods");
    }

    if (!mapping.enabled) {
        throw new Error("Server authentication is disabled");
    }

    if (
        !/^\d{10,15}$/.test(mapping.targetNumber) ||
        !/^\d{10,15}$/.test(mapping.notificationNumber)
    ) {
        throw new Error("Server number mapping is incomplete or invalid");
    }

    return { ...mapping };
}

module.exports = {
    readServerMappings,
    getServerMapping
};
