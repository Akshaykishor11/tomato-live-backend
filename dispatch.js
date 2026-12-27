
const { pool } = require("./db");

// Find and offer an order to the nearest rider
async function dispatchOrder(orderId) {

    const client = await pool.connect();

    try {

        await client.query("BEGIN");

        // Lock order to prevent duplicate dispatch
        const result = await client.query(
            `SELECT o.*,
                    r.latitude AS restaurant_lat,
                    r.longitude AS restaurant_lng
             FROM orders o
             JOIN restaurants r
             ON o.restaurant_id = r.id
             WHERE o.id = $1
             FOR UPDATE OF o`,
            [orderId]
        );

        if (result.rows.length === 0) {
            await client.query("COMMIT");
            return null;
        }

        const order = result.rows[0];

        // Stop dispatch for assigned or completed orders
        if (
            order.rider_id ||
            !["PLACED", "ACCEPTED", "READY"].includes(order.status)
        ) {
            await client.query("COMMIT");
            return null;
        }

        // Expire old offers
        await client.query(
            `UPDATE rider_offers
             SET status = 'EXPIRED'
             WHERE order_id = $1
             AND status = 'PENDING'
             AND expires_at <= NOW()`,
            [orderId]
        );

        // Check whether an active offer already exists
        const pending = await client.query(
            `SELECT id, expires_at
             FROM rider_offers
             WHERE order_id = $1
             AND status = 'PENDING'`,
            [orderId]
        );

        if (pending.rows.length > 0) {
            await client.query("COMMIT");

            return Math.max(
                100,
                new Date(pending.rows[0].expires_at).getTime()
                - Date.now()
            );
        }

        // Find nearest available rider
        const riders = await client.query(
            `SELECT rd.id,
                (
                    POWER(rd.latitude - $1, 2) +
                    POWER(
                        (rd.longitude - $2) *
                        COS(RADIANS($1::double precision)),
                        2
                    )
                ) AS distance
             FROM riders rd
             WHERE rd.is_online = TRUE
             AND rd.last_seen > NOW() - INTERVAL '60 seconds'
             AND rd.latitude IS NOT NULL
             AND rd.longitude IS NOT NULL
             AND rd.active_orders < rd.capacity
             AND NOT EXISTS (
                 SELECT 1 FROM rider_offers ro
                 WHERE ro.order_id = $3
                 AND ro.rider_id = rd.id
             )
             ORDER BY distance ASC, rd.id
             LIMIT 1`,
            [
                order.restaurant_lat,
                order.restaurant_lng,
                orderId
            ]
        );

        // No eligible rider available
        if (riders.rows.length === 0) {

            // Allow previously tried riders in a later round
            await client.query(
                `DELETE FROM rider_offers
                 WHERE order_id = $1
                 AND status IN ('EXPIRED', 'REJECTED')`,
                [orderId]
            );

            await client.query("COMMIT");

            return 5000;
        }

        const riderId = riders.rows[0].id;

        // Create a 30-second offer
        const offer = await client.query(
            `INSERT INTO rider_offers
             (order_id, rider_id, expires_at)
             VALUES (
                 $1, $2,
                 NOW() + INTERVAL '30 seconds'
             )
             RETURNING id`,
            [orderId, riderId]
        );

        await client.query("COMMIT");

        console.log(
            `Order ${orderId} offered to rider ${riderId}`
        );

        return 30000;

    } catch (error) {

        await client.query("ROLLBACK");
        throw error;

    } finally {

        client.release();

    }
}

module.exports = { dispatchOrder };