
const { randomUUID } = require("crypto");

const BASE = "http://localhost:5000";

async function api(path, body, token, key) {
    const response = await fetch(BASE + path, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...(token && { Authorization: `Bearer ${token}` }),
            ...(key && { "Idempotency-Key": key })
        },
        body: JSON.stringify(body)
    });

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }

    return response.json();
}

async function run() {
    const start = Date.now();

    const actors = await api("/api/eval/actors", {
        customers: 10,
        restaurants: 5,
        riders: 100,
        rider_capacity: 3
    });

    console.log("Created 100 riders");

    async function pingRiders() {
        await Promise.allSettled(
            actors.riders.map(rider =>
                api(`/api/riders/${rider.id}/location`, {
                    lat: 18.52,
                    lng: 73.85
                }, rider.token)
            )
        );
    }

    await pingRiders();

    const timer = setInterval(pingRiders, 5000);

    let success = 0;
    let failed = 0;

    try {
        for (let i = 0; i < 300; i += 20) {
            const results = await Promise.allSettled(
                Array.from({ length: 20 }, (_, j) => {
                    const n = i + j;

                    return api("/api/orders", {
                        restaurant_id:
                            actors.restaurants[n % 5].id,
                        total: 500,
                        delivery_latitude: 18.53,
                        delivery_longitude: 73.86
                    }, actors.customers[n % 10].token,
                    randomUUID());
                })
            );

            for (const result of results) {
                if (result.status === "fulfilled") success++;
                else failed++;
            }

            console.log(`Orders created: ${success}`);
        }

        const seconds = (Date.now() - start) / 1000;

        console.log("\n--- LOAD TEST RESULTS ---");
        console.log("Riders: 100");
        console.log("Successful orders:", success);
        console.log("Failed orders:", failed);
        console.log("Time:", seconds.toFixed(2), "seconds");
        console.log("Result:",
            success === 300 && seconds <= 120
                ? "PASS" : "FAIL");

    } finally {
        clearInterval(timer);
    }
}

run().catch(console.error);
