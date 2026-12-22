# Wastelle Backend

Express + TypeScript + Mongoose API for the Wastelle waste collection platform.
Auth is handled by **Better Auth** in the Next.js frontend; this API only verifies the JWT it issues.

## Setup

```bash
npm install
cp .env.example .env     # then fill in YOUR values (never commit .env)
npm run seed:data        # sample categories, areas, recycling centers (optional)
npm run seed:admin       # creates/promotes the first admin (needs the frontend running)
npm run dev              # http://localhost:5000/api
```

Required: `MONGODB_URI`, `FRONTEND_URL`, `BETTER_AUTH_URL`. Use the **same MongoDB database** as the frontend (`MONGODB_DB`).
Optional (feature is switched off when missing): Cloudinary (uploads), `GEMINI_API_KEY` (chatbot), SSLCommerz (payments).

## How auth works
1. The frontend gets a JWT from Better Auth and sends `Authorization: Bearer <token>`.
2. The API verifies the signature with Better Auth's public keys (`BETTER_AUTH_URL/api/auth/jwks`).
3. The user's **role and active state are read from the database on every request**, not from the token.
4. Ownership: customers only see their requests, operators only assigned ones (others return 404).

## Request lifecycle
`REQUESTED → APPROVED → SCHEDULED → COLLECTED → AWAITING_PAYMENT → PAID → COMPLETED` (also `REJECTED`, `CANCELLED`).
Every transition is one atomic database update that checks the current status, so double clicks or parallel calls cannot skip or repeat a step.
Fees are always computed on the server: final fee = Σ(actual weight × price saved at request time).
Recycling: recyclable + non-recyclable must equal the collected weight.

## Payments (SSLCommerz)
`POST /payments/session` creates a PENDING payment and returns the gateway URL. The gateway then calls
`/api/payments/sslcommerz/success|fail|cancel|ipn`. The server **re-validates with the gateway** (status, tran id, BDT, amount)
before marking PAID. A database unique index guarantees one PAID payment per request; duplicates are flagged `needsReview`.
For local testing, SSLCommerz must reach `BACKEND_URL` (use a tunnel like ngrok), use sandbox store credentials.

## Endpoints (all under `/api`)
| Area | Endpoints |
|---|---|
| Public | `GET /categories`, `GET /areas`, `POST /ai/chat`, `GET /health` |
| Any user | `GET/PATCH /users/me`, `GET /notifications`, `PATCH /notifications/read-all`, `PATCH /notifications/:id/read`, `POST /uploads/image`, `GET /recycling-centers` |
| Customer | `GET /customer/stats`, `POST /requests`, `GET /requests/my`, `GET /requests/:id`, `PATCH /requests/:id/cancel`, `POST /payments/session`, `GET /payments/my` |
| Operator | `GET /operator/stats`, `GET /operator/requests[/:id]`, `PATCH /operator/requests/:id/schedule\|collect\|recycling\|complete` |
| Admin | `GET /admin/stats`, `GET /admin/requests[/:id]`, `PATCH /admin/requests/:id/approve\|reassign\|reject\|cancel`, `/admin/operators` CRUD + `/status`, `/admin/categories` + `/categories` CRUD, `/admin/areas` + `/areas` CRUD |

List endpoints support `search`, `status`, `sort`, `page`, `limit` and return `{items, meta}`.

## Scripts
`dev`, `build`, `start`, `typecheck`, `test`, `seed:admin`, `seed:data`.
