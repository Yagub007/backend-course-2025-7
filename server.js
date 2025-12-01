import "dotenv/config"; // Підключаємо .env одразу
import express from "express";
import fs from "fs/promises";
import path from "path";
import formidable from "formidable";
import pg from "pg";

// Отримуємо налаштування з .env
const {
  PORT,
  HOST,
  CACHE_DIR,
  DB_HOST,
  DB_PORT,
  DB_USER,
  DB_PASSWORD,
  DB_NAME,
} = process.env;

const PUBLIC = path.join(process.cwd(), "public");
const PHOTOS_DIR = path.join(CACHE_DIR, "photos");

// Налаштування бази даних
const pool = new pg.Pool({
  host: DB_HOST,
  port: DB_PORT,
  user: DB_USER,
  password: DB_PASSWORD,
  database: DB_NAME,
});

// Функція ініціалізації папок
const initFileSystem = async () => {
  await fs.mkdir(PHOTOS_DIR, { recursive: true });
};

const item2res = (i) => ({
  id: i.id,
  name: i.name,
  description: i.description,
  photo_url: i.photo_file ? `/inventory/${i.id}/photo` : null,
});

(async () => {
  await initFileSystem();
  
  // Перевірка з'єднання з БД
  try {
    await pool.query("SELECT 1");
    console.log("✅ Database connected successfully");
  } catch (err) {
    console.error("❌ Database connection error:", err);
    process.exit(1);
  }

  const app = express();

  // --- CREATE ---
  app.post("/register", (req, res) => {
    formidable({ uploadDir: PHOTOS_DIR, keepExtensions: true }).parse(
      req,
      async (err, fields, files) => {
        if (err) return res.status(500).json({ error: "Upload error" });
        
        const name = (fields.inventory_name?.[0] || "").trim();
        const description = (fields.description?.[0] || "").trim();
        
        if (!name) return res.status(400).json({ error: "inventory_name required" });

        const f = files.photo?.[0];
        const photoFile = f ? path.basename(f.filepath) : null;

        try {
          const result = await pool.query(
            "INSERT INTO items (name, description, photo_file) VALUES ($1, $2, $3) RETURNING *",
            [name, description, photoFile]
          );
          res.status(201).json(item2res(result.rows[0]));
        } catch (e) {
          res.status(500).json({ error: e.message });
        }
      }
    );
  });

  // --- READ ALL ---
  app.get("/inventory", async (req, res) => {
    try {
      const result = await pool.query("SELECT * FROM items ORDER BY id");
      res.json(result.rows.map(item2res));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // --- READ ONE ---
  app.get("/inventory/:id", async (req, res) => {
    try {
      const result = await pool.query("SELECT * FROM items WHERE id = $1", [req.params.id]);
      if (result.rows.length === 0) return res.status(404).json({ error: "Not Found" });
      res.json(item2res(result.rows[0]));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // --- UPDATE ---
  app.put("/inventory/:id", express.json(), async (req, res) => {
    try {
        // Спочатку перевіримо, чи існує запис
        const check = await pool.query("SELECT * FROM items WHERE id = $1", [req.params.id]);
        if (check.rows.length === 0) return res.status(404).json({ error: "Not Found" });
        
        const currentItem = check.rows[0];
        const name = req.body.name !== undefined ? req.body.name : currentItem.name;
        const description = req.body.description !== undefined ? req.body.description : currentItem.description;

        const result = await pool.query(
            "UPDATE items SET name = $1, description = $2 WHERE id = $3 RETURNING *",
            [name, description, req.params.id]
        );
        res.json(item2res(result.rows[0]));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
  });

  // --- GET PHOTO ---
  app.get("/inventory/:id/photo", async (req, res) => {
    try {
        const result = await pool.query("SELECT photo_file FROM items WHERE id = $1", [req.params.id]);
        if (result.rows.length === 0 || !result.rows[0].photo_file) {
            return res.status(404).json({ error: "Photo not found" });
        }
        
        const fp = path.join(PHOTOS_DIR, result.rows[0].photo_file);
        try {
            await fs.access(fp);
            res.sendFile(fp);
        } catch {
            res.status(404).json({ error: "File missing on disk" });
        }
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
  });

  // --- UPDATE PHOTO ---
  app.put("/inventory/:id/photo", (req, res) => {
    formidable({ uploadDir: PHOTOS_DIR, keepExtensions: true }).parse(req, async (err, _, files) => {
        if (err) return res.status(500).json({ error: "Upload error" });
        
        const f = files.photo?.[0];
        if (!f) return res.status(400).json({ error: "No photo uploaded" });

        try {
            // Отримуємо стару інфу, щоб видалити старий файл
            const oldRes = await pool.query("SELECT photo_file FROM items WHERE id = $1", [req.params.id]);
            if (oldRes.rows.length === 0) return res.status(404).json({ error: "Item not found" });

            const oldFile = oldRes.rows[0].photo_file;
            if (oldFile) {
                try { await fs.unlink(path.join(PHOTOS_DIR, oldFile)); } catch {}
            }

            const newFileName = path.basename(f.filepath);
            const updateRes = await pool.query(
                "UPDATE items SET photo_file = $1 WHERE id = $2 RETURNING *",
                [newFileName, req.params.id]
            );
            res.json(item2res(updateRes.rows[0]));

        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
  });

  // --- DELETE ---
  app.delete("/inventory/:id", async (req, res) => {
    try {
        const result = await pool.query("DELETE FROM items WHERE id = $1 RETURNING photo_file", [req.params.id]);
        if (result.rows.length === 0) return res.status(404).json({ error: "Not found" });
        
        const file = result.rows[0].photo_file;
        if (file) {
            try { await fs.unlink(path.join(PHOTOS_DIR, file)); } catch {}
        }
        res.json({ ok: true, deleted_id: Number(req.params.id) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
  });

  // --- STATIC ---
  app.get(["/RegisterForm.html", "/SearchForm.html"], async (req, res) => {
    try { res.sendFile(path.join(PUBLIC, req.url.slice(1))); }
    catch { res.status(404).send("Not found"); }
  });

  app.get("/docs", (req, res) => res.redirect("/docs/ui"));
  app.get("/docs/swagger.json", (req, res) => res.sendFile(path.join(PUBLIC, "swagger.json")));
  app.get("/docs/ui", (req, res) => res.sendFile(path.join(PUBLIC, "swagger.html")));

  app.post("/search", express.urlencoded({ extended: true }), async (req, res) => {
    const id = Number(req.body.id);
    if (!id) return res.status(400).json({ error: "Invalid ID" });
    
    try {
        const result = await pool.query("SELECT * FROM items WHERE id = $1", [id]);
        if (result.rows.length === 0) return res.status(404).json({ error: "Not Found" });
        res.json(result.rows[0]);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
  });

  app.get("/", (req, res) => res.send(`Server: http://${HOST}:${PORT}\nDB: Connected`));

  app.listen(PORT, HOST, () => console.log(`🚀 http://${HOST}:${PORT}`));
})();
