// routes/questions.js
const express = require("express");
const router = express.Router();
const multer = require("multer");
const { v4: uuidv4 } = require("uuid");
const streamifier = require("streamifier");
const mongoose = require("mongoose");

const cloudinary = require("../utils/cloudinary");
const Question = require("../models/Question");
const Block = require("../models/Block");
const { logActivity } = require("../utils/activityLogger"); // ✅

const storage = multer.memoryStorage();
const upload = multer({ storage });

const uploadStreamAsync = (buffer, options) =>
  new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(options, (err, result) => {
      if (err) return reject(err);
      resolve(result);
    });
    streamifier.createReadStream(buffer).pipe(stream);
  });

// ---- Helpers ----
async function ensureBlockIdFromLegacy(topic, blockNumber) {
  let blk = await Block.findOne({ topic, number: blockNumber });
  if (blk) return blk._id;
  blk = await Block.create({ topic, number: blockNumber, position: 0 });
  return blk._id;
}

function convertDifficulty(val) {
  const map = {
    kolay: "easy",
    orta: "medium",
    çətin: "hard",
    zor: "hard",
    hard: "hard",
    medium: "medium",
    easy: "easy",
  };
  return map[val] || "easy";
}

// 🔧 MODEL ENUM'U: ["sayisal","geometri"]
// dışarıdan gelebilecek tüm varyasyonları buraya eşledik
function convertCategory(val) {
  const s = String(val || "").toLowerCase();
  if (["sayisal", "riyaziyyat", "math", "matematik"].includes(s)) return "sayisal";
  if (["geometri", "geometry"].includes(s)) return "geometri";
  return "sayisal";
}

// multi3 doğrulama
const LETTERS_SET = new Set(["A", "B", "C", "D", "E"]);
function cleanTwo(arr) {
  return Array.from(
    new Set((Array.isArray(arr) ? arr : []).filter((x) => LETTERS_SET.has(x)))
  ).slice(0, 2);
}
function validateCorrectMulti(cm) {
  const q1 = cleanTwo(cm?.q1);
  const q2 = cleanTwo(cm?.q2);
  const q3 = cleanTwo(cm?.q3);
  if (q1.length < 1 || q2.length < 1 || q3.length < 1) {
    return "Her alt soru için en az 1 harf seçin.";
  }
  if (q1.length > 2 || q2.length > 2 || q3.length > 2) {
    return "Her alt soru için en fazla 2 harf seçilebilir.";
  }
  const global = new Set();
  for (const arr of [q1, q2, q3]) {
    for (const l of arr) {
      if (global.has(l)) return `Harf ${l} birden fazla alt soruda kullanılamaz.`;
      global.add(l);
    }
  }
  return ""; // ok
}

router.post("/upload", upload.any(), async (req, res) => {
  try {
    const {
      questionType,            // "test" | "open" | "multi3"
      difficulty,
      category,
      topic,
      group,                   // "örnek" | "ev ödevi"
      blockNumber,
      correctAnswer,           // test
      numericAnswer,           // open
      blockId,                 // yeni sistem
      subAnswers,              // multi3 JSON string
    } = req.body;

    if (!["test", "open", "multi3"].includes(questionType)) {
      return res.status(400).json({ message: "Yanlış sual tipi!" });
    }

    // ---- blockId tespiti (yeni sistem; legacy fallback) ----
    let usedBlockId = null;
    if (blockId) {
      if (!mongoose.Types.ObjectId.isValid(blockId))
        return res.status(400).json({ message: "Yanlış blockId" });
      usedBlockId = blockId;
    } else {
      if (!topic || topic.trim() === "")
        return res.status(400).json({ message: "Mövzu (topic) boş ola bilməz." });
      const parsed = parseInt(blockNumber);
      if (isNaN(parsed))
        return res.status(400).json({ message: "Blok nömrəsi düzgün deyil." });
      usedBlockId = await ensureBlockIdFromLegacy(topic.trim(), parsed);
    }

    // ✅ SADECE "örnek" sorusunu tekilleştir.
    // "ev ödevi" için birden fazla soru (test/open/multi3) yüklenebilir.
    if (group === "örnek") {
      const existingExample = await Question.findOne({
        blockId: usedBlockId,
        type: "example",
      });
      if (existingExample) {
        return res
          .status(400)
          .json({ message: "Bu blokda artıq 'örnek' sualı var." });
      }
    }

    // ---- Soru görseli zorunlu ----
    const qFile = (req.files || []).find((f) => f.fieldname === "questionImage");
    if (!qFile) return res.status(400).json({ message: "Sual şəkli yoxdur!" });

    const uploadedQuestion = await uploadStreamAsync(qFile.buffer, {
      folder: "questions",
      public_id: `q-${uuidv4()}`,
    });

    // ---- Ortak alanlar ----
    const legacyTopic = topic?.trim();
    const legacyBlock = parseInt(blockNumber);
    const baseDoc = {
      blockId: usedBlockId,
      topic: legacyTopic || "legacy",
      blockNumber: isNaN(legacyBlock) ? 0 : legacyBlock,
      imageUrl: uploadedQuestion.secure_url,
      type: group === "örnek" ? "example" : "homework",
      difficulty: convertDifficulty(difficulty),
      category: convertCategory(category), // <-- MODEL ENUM: "sayisal" | "geometri"
    };

    // ---- QUESTION TYPE BRANCHES ----
    if (questionType === "test") {
      // Şık görselleri zorunlu
      const answerUrls = {};
      for (const key of ["A", "B", "C", "D", "E"]) {
        const file = (req.files || []).find((f) => f.fieldname === `answerImage_${key}`);
        if (!file) return res.status(400).json({ message: `Variant ${key} şəkli yoxdur!` });
        const up = await uploadStreamAsync(file.buffer, {
          folder: "answers",
          public_id: `a-${uuidv4()}-${key}`,
        });
        answerUrls[key] = up.secure_url;
      }

      const doc = await Question.create({
        ...baseDoc,
        answerImageUrl: answerUrls[correctAnswer],
        answerImage_A: answerUrls.A,
        answerImage_B: answerUrls.B,
        answerImage_C: answerUrls.C,
        answerImage_D: answerUrls.D,
        answerImage_E: answerUrls.E,
      });

      await logActivity(req, {
        type: "Soru",
        text: `“${legacyTopic || "Mövzu"} – Blok ${isNaN(legacyBlock) ? "?" : legacyBlock}” TEST sorusu eklendi.`,
        entity: { model: "Question", id: doc._id, title: legacyTopic, extra: { blockNumber: legacyBlock } },
      });

      return res.json({ message: "✅ Sual əlavə edildi", id: doc._id });
    }

    if (questionType === "open") {
      const doc = await Question.create({
        ...baseDoc,
        // Açık uçlu: doğru sayı answerImageUrl alanında string olarak saklanıyordu
        answerImageUrl: String(numericAnswer ?? ""),
      });

      await logActivity(req, {
        type: "Soru",
        text: `“${legacyTopic || "Mövzu"} – Blok ${isNaN(legacyBlock) ? "?" : legacyBlock}” AÇIK-UÇLU sorusu eklendi.`,
        entity: { model: "Question", id: doc._id, title: legacyTopic, extra: { blockNumber: legacyBlock } },
      });

      return res.json({ message: "✅ Sual əlavə edildi", id: doc._id });
    }

    // ✅ MULTI3 (sadece soru görseli; şık görseli yok)
    if (questionType === "multi3") {
      let parsed;
      try {
        parsed = JSON.parse(subAnswers || "{}");
      } catch {
        return res.status(400).json({ message: "subAnswers JSON olmalıdır" });
      }

      const cm = {
        q1: cleanTwo(parsed.q1),
        q2: cleanTwo(parsed.q2),
        q3: cleanTwo(parsed.q3),
      };

      const err = validateCorrectMulti(cm);
      if (err) return res.status(400).json({ message: err });

      const doc = await Question.create({
        ...baseDoc,
        // multi3’te doğru görsel yok, sadece doğru kümeler var
        answerImageUrl: null,
        correctMulti: cm,
        // şık görsel alanları null kalsın
      });

      await logActivity(req, {
        type: "Soru",
        text: `“${legacyTopic || "Mövzu"} – Blok ${isNaN(legacyBlock) ? "?" : legacyBlock}” MULTI3 sorusu eklendi.`,
        entity: { model: "Question", id: doc._id, title: legacyTopic, extra: { blockNumber: legacyBlock } },
      });

      return res.json({ message: "✅ Sual əlavə edildi", id: doc._id });
    }
  } catch (err) {
    if (err?.code === 11000)
      return res.status(400).json({ message: "Bu blokda bu tipdən artıq sual var" });
    console.error("❌ Upload error:", err);
    res.status(500).json({ message: "Server xətası", error: err.message });
  }
});

// List (debug amaçlı)
router.get("/", async (_req, res) => {
  try {
    const questions = await Question.find().sort({ createdAt: -1 });
    res.json(questions);
  } catch (err) {
    console.error("❌ Sualları çəkmək mümkün olmadı:", err);
    res.status(500).json({ message: "Server xətası" });
  }
});

// Delete topic
router.delete("/delete-topic/:topic", async (req, res) => {
  try {
    const { topic } = req.params;
    const r = await Question.deleteMany({ topic });
    await logActivity(req, {
      type: "Soru",
      text: `“${topic}” mövzusu ve ${r.deletedCount} soru silindi.`,
      entity: { model: "Question", id: undefined, title: topic },
    });
    res.json({ message: `Mövzu '${topic}' və bütün sualları silindi` });
  } catch (err) {
    console.error("❌ Mövzu silinərkən xəta:", err);
    res.status(500).json({ error: "Mövzu silinərkən xəta baş verdi" });
  }
});

// Delete block (legacy)
router.delete("/delete-block/:topic/:blockNumber", async (req, res) => {
  try {
    const { topic, blockNumber } = req.params;
    const r = await Question.deleteMany({ topic, blockNumber: parseInt(blockNumber) });
    await logActivity(req, {
      type: "Soru",
      text: `“${topic} – Blok ${blockNumber}” içindeki ${r.deletedCount} soru silindi.`,
      entity: { model: "Question", id: undefined, title: topic, extra: { blockNumber } },
    });
    res.json({ message: `Mövzu '${topic}' içindəki Blok ${blockNumber} silindi` });
  } catch (err) {
    console.error("❌ Blok silinərkən xəta:", err);
    res.status(500).json({ error: "Blok silinərkən xəta baş verdi" });
  }
});

// Delete by id
router.delete("/:id", async (req, res) => {
  try {
    const q = await Question.findByIdAndDelete(req.params.id);
    if (q) {
      await logActivity(req, {
        type: "Soru",
        text: `Soru silindi: “${q.topic || "Mövzu"} – Blok ${q.blockNumber}”.`,
        entity: { model: "Question", id: q._id, title: q.topic, extra: { blockNumber: q.blockNumber } },
      });
    }
    res.json({ message: "Sual silindi" });
  } catch (err) {
    console.error("❌ Sual silinərkən xəta:", err);
    res.status(500).json({ error: "Sual silinərkən xəta baş verdi" });
  }
});

module.exports = router;
