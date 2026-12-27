
const BASE = "http://localhost:5000";

async function api(path, method = "GET", body, token, key) {
    const response = await fetch(BASE + path, {
        method,
        headers: {
            "Content-Type": "application/json",
            ...(token && { Authorization: `Bearer ${token}` }),
            ...(key && { "Idempotency-Key": key })
        },
        body: body ? JSON.stringify(body) : undefined
    });

    const data = await response.json();

    if (!response.ok) {
        throw new Error(`${response.status}: ${JSON.stringify(data)}`);
    }

    return data;
}

async function test() {
    const actors = await api("/api/eval/actors", "POST", {
        customers: 1,
        restaurants: 1,
        riders: 1,
        rider_capacity: 2
    });

    console.log("PASS: Actor creation");

    const customer = actors.customers[0];
    const restaurant = actors.restaurants[0];
    const rider = actors.riders[0];

    await api(`/api/riders/${rider.id}/location`, "POST", {
        lat: 18.52,
        lng: 73.85
    }, rider.token);

    console.log("PASS: Rider location");

    const body = {
        restaurant_id: restaurant.id,
        total: 500,
        delivery_latitude: 18.53,
        delivery_longitude: 73.86
    };

    const key = require("crypto").randomUUID();

    const order = await api("/api/orders", "POST",
        body, customer.token, key);

    console.log("PASS: Order creation");

    const duplicate = await api("/api/orders", "POST",
        body, customer.token, key);

    if (order.id !== duplicate.id) {
        throw new Error("Idempotency failed");
    }

    console.log("PASS: Idempotency");

    const details = await api(`/api/orders/${order.id}`,
        "GET", null, customer.token);

    if (details.id !== order.id) {
        throw new Error("Order lookup failed");
    }

    console.log("PASS: Order retrieval");

    let offer;

    for (let i = 0; i < 10; i++) {
        await new Promise(r => setTimeout(r, 1000));

        const result = await api(`/api/riders/${rider.id}/offers`,
            "GET", null, rider.token);

        offer = result.offers.find(o => o.order_id === order.id);

        if (offer) break;
    }

    if (!offer) {
        throw new Error("Dispatch offer not received");
    }

    console.log("PASS: Dispatch worker");

    const results = await Promise.allSettled(
    Array.from({ length: 10 }, () =>
        api(
            `/api/riders/${rider.id}/offers/${offer.offer_id}/accept`,
            "POST", null, rider.token
        )
    )
);

const accepted = results.filter(
    r => r.status === "fulfilled"
).length;

console.log("Successful requests:", accepted);
console.log("Rejected requests:", 10 - accepted);

if (accepted !== 1) {
    throw new Error("Unexpected acceptance response count");
}

console.log("PASS: Concurrent acceptance");

    console.log("PASS: Rider acceptance");

    console.log("All basic tests passed!");
}

test().catch(error => {
    console.error("FAIL:", error.message);
    process.exitCode = 1;
});
