
const { pool } = require("./db");

async function checkOfflineRiders() {
    try {
        await pool.query(
            `UPDATE riders
             SET is_online = FALSE
             WHERE is_online = TRUE
             AND (
                 last_seen IS NULL
                 OR last_seen <= NOW() - INTERVAL '60 seconds'
             )`
        );
    } catch (error) {
        console.error(error.message);
    }
}

function startAvailabilityMonitor() {
    checkOfflineRiders();
    setInterval(checkOfflineRiders, 5000);

    console.log("Rider availability monitor started");
}

module.exports = { startAvailabilityMonitor };
