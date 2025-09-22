import express from "express";
import cors from "cors";
import helmet from "helmet";
import dotenv from "dotenv";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { MongoClient, ObjectId } from "mongodb";
import { z } from "zod";

dotenv.config();

const app = express();
app.use(helmet());
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(cookieParser());

const mongoUri = process.env.MONGO_URI || "mongodb://localhost:27017";
const port = process.env.PORT || 3000;

const client = new MongoClient(mongoUri, {
  // sensible timeouts
  connectTimeoutMS: 10000,
  serverSelectionTimeoutMS: 10000,
});

let db;
let books;
let users;

async function connectToMongo() {
  await client.connect();
  db = client.db(process.env.MONGO_DB || "library");
  books = db.collection("books");
  users = db.collection("users");

  // indexes to support our queries
  await books.createIndex({ title: "text" });
  await books.createIndex({ author: 1, createdAt: -1 });
  await books.createIndex({ createdAt: -1 });
  await users.createIndex({ email: 1 }, { unique: true });
}

// health
app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

// --- Simple Auth Helpers ---
const jwtSecret = process.env.JWT_SECRET || "dev-secret-change-me";
const cookieOptions = {
  httpOnly: true,
  sameSite: "lax",
  secure: false,
  path: "/",
  maxAge: 7 * 24 * 3600 * 1000,
};

function createToken(payload) {
  return jwt.sign(payload, jwtSecret, { expiresIn: "7d" });
}

function authMiddleware(req, res, next) {
  const token = req.cookies?.token;
  if (!token) return res.status(401).json({ error: "unauthorized" });
  try {
    req.user = jwt.verify(token, jwtSecret);
    return next();
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
}

// Register
app.post("/auth/register", async (req, res) => {
  try {
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(3).max(100),
      name: z.string().min(1).max(100).nullable().optional(),
    });
    const { email, password, name } = schema.parse(req.body || {});
    const existing = await users.findOne({
      email: String(email).toLowerCase(),
    });
    if (existing)
      return res.status(409).json({ error: "email already registered" });
    const passwordHash = await bcrypt.hash(String(password), 10);
    const doc = {
      email: String(email).toLowerCase(),
      name: name ? String(name) : null,
      passwordHash,
      createdAt: new Date(),
    };
    const result = await users.insertOne(doc);
    const token = createToken({
      userId: result.insertedId.toString(),
      email: doc.email,
    });
    res.cookie("token", token, cookieOptions);
    return res
      .status(201)
      .json({ _id: result.insertedId, email: doc.email, name: doc.name });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res
        .status(400)
        .json({ error: "invalid input", issues: err.issues });
    }
    return res.status(500).json({ error: "failed to register" });
  }
});

// Login
app.post("/auth/login", async (req, res) => {
  try {
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(3).max(100),
    });
    const { email, password } = schema.parse(req.body || {});
    const user = await users.findOne({ email: String(email).toLowerCase() });
    if (!user) return res.status(401).json({ error: "invalid credentials" });
    const ok = await bcrypt.compare(String(password), user.passwordHash);
    if (!ok) return res.status(401).json({ error: "invalid credentials" });
    const token = createToken({
      userId: user._id.toString(),
      email: user.email,
    });
    res.cookie("token", token, cookieOptions);
    return res.json({
      _id: user._id,
      email: user.email,
      name: user.name ?? null,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res
        .status(400)
        .json({ error: "invalid input", issues: err.issues });
    }
    return res.status(500).json({ error: "failed to login" });
  }
});

// Current user
app.get("/auth/me", authMiddleware, async (req, res) => {
  const user = await users.findOne(
    { _id: new ObjectId(req.user.userId) },
    { projection: { passwordHash: 0 } }
  );
  if (!user) return res.status(404).json({ error: "not found" });
  return res.json(user);
});

// Logout
app.post("/auth/logout", (_req, res) => {
  res.clearCookie("token", { ...cookieOptions, maxAge: 0 });
  return res.status(204).end();
});

// Create a book
app.post("/books", async (req, res) => {
  try {
    const { title, author, price } = req.body || {};
    if (!title || !author)
      return res.status(400).json({ error: "title and author required" });
    const doc = {
      title: String(title),
      author: String(author),
      price: Number(price ?? 0),
      createdAt: new Date(),
    };
    const result = await books.insertOne(doc);
    return res.status(201).json({ _id: result.insertedId, ...doc });
  } catch (err) {
    return res
      .status(500)
      .json({ error: "failed to create", details: String(err) });
  }
});

// Get a book by id
app.get("/books/:id", async (req, res) => {
  try {
    const id = req.params.id;
    const book = await books.findOne({ _id: new ObjectId(id) });
    if (!book) return res.status(404).json({ error: "not found" });
    return res.json(book);
  } catch (err) {
    return res.status(400).json({ error: "invalid id" });
  }
});

// List with search and cursor pagination
app.get("/books", async (req, res) => {
  try {
    const { q, author, after, limit } = req.query;
    const max = Math.max(1, Math.min(Number(limit) || 10, 100));
    const filter = {};
    if (q) filter.$text = { $search: String(q) };
    if (author) filter.author = String(author);
    if (after) filter.createdAt = { $lt: new Date(String(after)) };

    const cursor = books.find(filter).sort({ createdAt: -1 }).limit(max);
    const items = await cursor.toArray();
    const nextCursor = items.length
      ? items[items.length - 1].createdAt.toISOString()
      : null;
    return res.json({ items, nextCursor });
  } catch (err) {
    return res
      .status(500)
      .json({ error: "failed to list", details: String(err) });
  }
});

// Update partial
app.patch("/books/:id", async (req, res) => {
  try {
    const id = req.params.id;
    const update = {};
    if (req.body.title !== undefined) update.title = String(req.body.title);
    if (req.body.author !== undefined) update.author = String(req.body.author);
    if (req.body.price !== undefined) update.price = Number(req.body.price);

    const result = await books.findOneAndUpdate(
      { _id: new ObjectId(id) },
      { $set: update },
      { returnDocument: "after" }
    );
    if (!result) return res.status(404).json({ error: "not found" });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: "invalid id or body" });
  }
});

// Delete
app.delete("/books/:id", async (req, res) => {
  try {
    const id = req.params.id;
    const result = await books.deleteOne({ _id: new ObjectId(id) });
    if (!result.deletedCount)
      return res.status(404).json({ error: "not found" });
    return res.status(204).end();
  } catch (err) {
    return res.status(400).json({ error: "invalid id" });
  }
});

// Aggregation example
app.get("/stats/avg-price-by-author", async (_req, res) => {
  try {
    const pipeline = [
      {
        $group: {
          _id: "$author",
          avgPrice: { $avg: "$price" },
          count: { $sum: 1 },
        },
      },
      { $sort: { avgPrice: -1 } },
    ];
    const data = await books.aggregate(pipeline).toArray();
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: "failed to aggregate" });
  }
});

// Start server once DB is ready
connectToMongo()
  .then(() => {
    app.listen(port, () => {
      // eslint-disable-next-line no-console
      console.log(`API running on http://localhost:${port}`);
    });
  })
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error("Failed to connect to MongoDB:", err);
    process.exit(1);
  });

process.on("SIGINT", async () => {
  try {
    await client.close();
  } catch {}
  process.exit(0);
});
