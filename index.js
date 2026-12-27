
require("dotenv").config();
const supportRoutes = require("./support");
const { swaggerUi, spec } = require("./swagger");
const paymentRoutes = require("./payments");
const riderRoutes = require("./riders");
const { startAvailabilityMonitor } = require("./availability");
const express = require("express");
const cors = require("cors");

const { pool, redis, connectDB } = require("./db");
const actorRoutes = require("./actors");
const orderRoutes = require("./orders");

const app = express();

app.use(cors());

app.use("/api/payments", express.raw({
    type: "application/json"
}), paymentRoutes);

app.use(express.json());

app.use(express.json());

app.use("/api/eval", actorRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/riders", riderRoutes);
app.use("/api/support", supportRoutes);

app.use("/docs", swaggerUi.serve, swaggerUi.setup(spec));
app.get("/openapi.json", (req, res) => res.json(spec));

const PORT = process.env.PORT || 3000;


// Home route
app.get("/", (req, res) => {
    res.json({
        message: "Tomato Live Backend is running"
    });
});

// Health check route
app.get("/health", async (req, res) => {
    try {
        await pool.query("SELECT 1");
        await redis.ping();

        res.status(200).json({
            status: "healthy",
            postgres: "connected",
            redis: "connected"
        });
    } catch (error) {
        res.status(503).json({
            status: "unhealthy"
        });
    }
});

// Start server
async function startServer() {
    try {
        await connectDB();
        startAvailabilityMonitor();

        app.listen(PORT, () => {
            console.log(`Server running on port ${PORT}`);
        });
    } catch (error) {
        console.error("Server startup failed:", error.message);
        process.exit(1);
    }
}

startServer();