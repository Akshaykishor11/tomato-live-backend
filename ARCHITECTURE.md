
# System Architecture

## Architecture Diagram

```mermaid
flowchart TD
    A[Customer / Restaurant / Rider] --> B[Express API]
    B --> C[JWT Authentication]
    B --> D[PostgreSQL]
    B --> E[Redis]
    B --> F[BullMQ Queue]
    F --> G[Dispatch Worker]
    G --> D
    G --> E
    B --> H[Gemini AI]
    B --> I[SSE Live Tracking]
```

## Database Design

| Table | Purpose |
|---|---|
| users | User accounts and roles |
| restaurants | Restaurant details and location |
| riders | Rider location and capacity |
| orders | Order details and status |
| rider_offers | Rider assignment offers |
| payments | Payment events |

## Dispatch Workflow

1. Customer creates an order.
2. Order is stored in PostgreSQL.
3. BullMQ receives a dispatch job.
4. Worker selects the nearest available rider.
5. Rider receives a 30-second offer.
6. Rider accepts or the offer expires.
7. PostgreSQL transactions prevent duplicate assignment.

## Design Decisions

- PostgreSQL provides transactional consistency.
- Redis stores temporary rider location data.
- BullMQ handles asynchronous dispatch.
- SSE provides one-way live tracking updates.
- JWT provides role-based access control.
- Gemini uses database-backed order information.

## Trade-offs

- Single-server deployment reduces infrastructure complexity.
- ETA is approximate rather than road-based.
- Database writes and queue publication are not atomic.
- Advanced monitoring and high availability are not implemented.
