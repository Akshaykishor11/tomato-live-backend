
const { Queue } = require("bullmq");
const Redis = require("ioredis");

const connection = new Redis(process.env.REDIS_URL, {
    maxRetriesPerRequest: null
});

const dispatchQueue = new Queue("order-dispatch", {
    connection,
    defaultJobOptions: {
        attempts: 5,
        backoff: {
            type: "exponential",
            delay: 2000
        },
        removeOnComplete: true,
        removeOnFail: 1000
    }
});

async function enqueueDispatch(orderId, delay = 0) {
    await dispatchQueue.add(
        "dispatch-order",
        { orderId },
        { delay }
    );
}

module.exports = {
    connection,
    dispatchQueue,
    enqueueDispatch
};