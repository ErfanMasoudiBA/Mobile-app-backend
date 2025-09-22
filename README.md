# Backend API (MongoDB + Node.js)

## Setup

1. Create `.env` (see keys below)
2. Install deps and run

```bash
npm install
npm run dev
```

## Environment variables

- `MONGO_URI` (e.g. `mongodb://localhost:27017` or Atlas connection string)
- `MONGO_DB` (default: `library`)
- `PORT` (default: `3000`)

## Endpoints

- `GET /health` – health check
- `POST /books` – create book `{ title, author, price }`
- `GET /books/:id` – get by id
- `GET /books?q=term&author=Name&after=ISO&limit=10` – list
- `PATCH /books/:id` – partial update
- `DELETE /books/:id` – delete
- `GET /stats/avg-price-by-author` – aggregation example

## Notes

- Text search requires the created text index on `title` (done at startup).
- Pagination uses `createdAt` cursor.
