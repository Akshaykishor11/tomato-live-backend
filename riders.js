
const express = require("express");
const { z } = require("zod");
const { pool, redis } = require("./db");
const { authenticate, authorize } = require("./auth");

const router = express.Router();

const locationSchema = z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180)
});

// Update rider location
router.post("/:id/location", authenticate,
    authorize("rider"), async (req, res) => {

    const riderId = req.params.id;

    if (!z.string().uuid().safeParse(riderId).success) {
        return res.status(400).json({
            error: "Invalid rider ID"
        });
    }

    const validation = locationSchema.safeParse(req.body);

    if (!validation.success) {
        return res.status(400).json({
            error: "Invalid GPS coordinates"
        });
    }

    const { lat, lng } = validation.data;

    try {
        const result = await pool.query(
            `UPDATE riders
             SET latitude = $1,
                 longitude = $2,
                 last_seen = NOW(),
                 is_online = TRUE
             WHERE id = $3 AND user_id = $4
             RETURNING *`,
            [lat, lng, riderId, req.user.id]
        );

        if (result.rows.length === 0) {
            return res.status(403).json({
                error: "Access denied"
            });
        }

        const rider = result.rows[0];

        await redis.set(
            `rider:location:${riderId}`,
            JSON.stringify({
                lat,
                lng,
                updated_at: rider.last_seen
            }),
            "EX",
            60
        );

        return res.json({
            message: "Location updated successfully",
            rider_id: riderId,
            lat,
            lng,
            is_online: true,
            capacity: rider.capacity,
            active_orders: rider.active_orders,
            available_capacity:
                rider.capacity - rider.active_orders
        });

    } catch (error) {
        console.error(error.message);

        return res.status(500).json({
            error: "Location update failed"
        });
    }
});

// Get pending rider offers
router.get("/:id/offers", authenticate,
    authorize("rider"), async (req, res) => {

    const riderId = req.params.id;

    if (!z.string().uuid().safeParse(riderId).success) {
        return res.status(400).json({
            error: "Invalid rider ID"
        });
    }

    try {
        const rider = await pool.query(
            `SELECT id FROM riders
             WHERE id = $1 AND user_id = $2`,
            [riderId, req.user.id]
        );

        if (rider.rows.length === 0) {
            return res.status(403).json({
                error: "Access denied"
            });
        }

        const offers = await pool.query(
            `SELECT id AS offer_id,
                    order_id,
                    status,
                    expires_at
             FROM rider_offers
             WHERE rider_id = $1
             AND status = 'PENDING'
             AND expires_at > NOW()
             ORDER BY created_at ASC`,
            [riderId]
        );

        return res.json({
            offers: offers.rows
        });

    } catch (error) {
        console.error(error.message);

        return res.status(500).json({
            error: "Unable to retrieve offers"
        });
    }
});

// Accept a rider offer
router.post("/:id/offers/:offerId/accept",
    authenticate,
    authorize("rider"),
    async (req, res) => {

    const { id: riderId, offerId } = req.params;

    if (
        !z.string().uuid().safeParse(riderId).success ||
        !z.string().uuid().safeParse(offerId).success
    ) {
        return res.status(400).json({
            error: "Invalid rider or offer ID"
        });
    }

    let client;

    try {
        client = await pool.connect();
        await client.query("BEGIN");

        // Verify offer ownership
        const lookup = await client.query(
            `SELECT ro.order_id
             FROM rider_offers ro
             JOIN riders rd ON ro.rider_id = rd.id
             WHERE ro.id = $1
             AND ro.rider_id = $2
             AND rd.user_id = $3`,
            [offerId, riderId, req.user.id]
        );

        if (!lookup.rows.length) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                error: "Offer not found"
            });
        }

        const orderId = lookup.rows[0].order_id;

        // Lock the order
        const result = await client.query(
            `SELECT * FROM orders
             WHERE id = $1 FOR UPDATE`,
            [orderId]
        );

        const order = result.rows[0];

        if (
            !order ||
            order.rider_id ||
            !["PLACED", "ACCEPTED", "READY"]
                .includes(order.status)
        ) {
            await client.query("ROLLBACK");
            return res.status(409).json({
                error: "Order unavailable"
            });
        }

        // Atomically reserve rider capacity
        const rider = await client.query(
            `UPDATE riders
             SET active_orders = active_orders + 1
             WHERE id = $1
             AND user_id = $2
             AND active_orders < capacity
             AND is_online = TRUE
             AND last_seen >
                 clock_timestamp() - INTERVAL '60 seconds'
             RETURNING active_orders, capacity`,
            [riderId, req.user.id]
        );

        if (!rider.rows.length) {
            await client.query("ROLLBACK");
            return res.status(409).json({
                error: "Rider offline or capacity reached"
            });
        }

        // Accept only valid, unexpired offers
        const offer = await client.query(
            `UPDATE rider_offers
             SET status = 'ACCEPTED'
             WHERE id = $1
             AND rider_id = $2
             AND order_id = $3
             AND status = 'PENDING'
             AND expires_at > clock_timestamp()
             RETURNING id`,
            [offerId, riderId, orderId]
        );

        if (!offer.rows.length) {
            await client.query("ROLLBACK");
            return res.status(409).json({
                error: "Offer expired or unavailable"
            });
        }

        // Assign rider to order
        await client.query(
            `UPDATE orders
             SET rider_id = $1,
                 updated_at = NOW()
             WHERE id = $2`,
            [riderId, orderId]
        );

        // Reject remaining pending offers
        await client.query(
            `UPDATE rider_offers
             SET status = 'REJECTED'
             WHERE order_id = $1
             AND status = 'PENDING'`,
            [orderId]
        );

        await client.query("COMMIT");

        return res.json({
            message: "Offer accepted successfully",
            order_id: orderId,
            rider_id: riderId,
            offer_id: offerId,
            active_orders: rider.rows[0].active_orders,
            capacity: rider.rows[0].capacity
        });

    } catch (error) {
        if (client) await client.query("ROLLBACK");

        console.error(error.message);

        return res.status(500).json({
            error: "Offer acceptance failed"
        });

    } finally {
        if (client) client.release();
    }
});


module.exports = router;
