// routes/assignments.js
const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");

const Assignment = require("../models/Assignment");
const Topic = require("../models/Topic");
const Block = require("../models/Block");
const Question = require("../models/Question");
const { logActivity } = require("../utils/activityLogger");

const isValidId = (id) => mongoose.Types.ObjectId.isValid(id);

function onlyAdmin(req, res, next) {
  if (req.user?.role !== "admin")
    return res.status(403).json({ message: "Yalnız admin icazəlidir" });
  next();
}
function allowGetForAll(_req, _res, next) {
  return next();
}

async function exampleForBlock(blockId) {
  const ex = await Question.findOne({
    blockId,
    $or: [{ type: "example" }, { group: "örnek" }],
  })
    .select(
      "_id blockId questionImage imageUrl answerImageUrl answerImage_A answerImage_B answerImage_C answerImage_D answerImage_E type"
    )
    .lean();

  if (!ex) return null;

  let correctLetter = null;
  for (const k of ["A", "B", "C", "D", "E"]) {
    if (
      ex[`answerImage_${k}`] &&
      ex.answerImageUrl &&
      ex[`answerImage_${k}`] === ex.answerImageUrl
    ) {
      correctLetter = k;
      break;
    }
  }

  return {
    _id: String(ex._id),
    blockId: String(ex.blockId),
    imageUrl: ex.questionImage || ex.imageUrl || null,
    answerImageUrl: ex.answerImageUrl || null,
    correctLetter,
  };
}

// LIST
router.get("/", allowGetForAll, async (req, res) => {
  try {
    let { group, active } = req.query;
    if (req.user?.role !== "admin") group = req.user?.group || group;

    const q = {};
    if (group) q.group = String(group).trim();
    if (typeof active !== "undefined") q.active = String(active) === "true";

    const items = await Assignment.find(q).sort("-createdAt").lean();
    const allTopicIds = [...new Set(items.flatMap((a) => a.topicIds.map(String)))];
    const topics = await Topic.find({ _id: { $in: allTopicIds } })
      .select("_id name")
      .lean();
    const nameById = new Map(topics.map((t) => [String(t._id), t.name]));

    const out = items.map((a) => ({
      ...a,
      _id: String(a._id),
      topicNames: a.topicIds.map(
        (id) => nameById.get(String(id)) || "(silinmiş konu)"
      ),
    }));
    res.json(out);
  } catch (e) {
    console.error("assignments list error:", e);
    res.status(500).json({ message: "Server xətası" });
  }
});

// CREATE (admin)
router.post("/", onlyAdmin, async (req, res) => {
  try {
    const {
      group,
      topicIds,
      title = "",
      note = "",
      dueDate = "",
      category = "sayisal",
    } = req.body;
    if (!group?.trim())
      return res.status(400).json({ message: "group lazımdır" });
    if (!Array.isArray(topicIds) || topicIds.length === 0)
      return res.status(400).json({ message: "topicIds boş ola bilməz" });

    const validIds = topicIds.filter(isValidId);
    if (!validIds.length)
      return res.status(400).json({ message: "topicIds düzgün deyil" });

    const doc = await Assignment.create({
      group: group.trim(),
      topicIds: validIds,
      title,
      note,
      dueDate,
      category,
      active: true,
      createdBy: req.user?.id,
    });

    await logActivity(req, {
      type: "Ödev",
      text: `Ödev aktiv edildi: Grup ${doc.group} • ${validIds.length} konu`,
      entity: {
        model: "Assignment",
        id: doc._id,
        title: doc.title || `Grup ${doc.group}`,
      },
    });

    res.json({ message: "✅ Ödev aktiv edildi", assignment: doc });
  } catch (e) {
    console.error("assignment create error:", e);
    res.status(500).json({ message: "Server xətası" });
  }
});

// TOGGLE
async function toggleImpl(req, res) {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ message: "Yanlış id" });
  try {
    const doc = await Assignment.findById(id);
    if (!doc) return res.status(404).json({ message: "Ödev tapılmadı" });
    doc.active = !doc.active;
    await doc.save();
    await logActivity(req, {
      type: "Ödev",
      text: `Ödev ${doc.active ? "aktifleştirildi" : "pasifleştirildi"}: ${
        doc.title || doc.group
      }`,
      entity: {
        model: "Assignment",
        id: doc._id,
        extra: { active: doc.active },
      },
    });
    res.json({ message: "✅ Durum güncellendi", assignment: doc });
  } catch (e) {
    console.error("assignment toggle error:", e);
    res.status(500).json({ message: "Server xətası" });
  }
}
router.post("/:id/toggle", onlyAdmin, toggleImpl);
router.put("/:id/toggle", onlyAdmin, toggleImpl);

// UPDATE
router.put("/:id", onlyAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: "Yanlış id" });

    const payload = {};
    ["active", "title", "note", "dueDate", "category"].forEach((k) => {
      if (typeof req.body[k] !== "undefined") payload[k] = req.body[k];
    });
    if (Array.isArray(req.body.topicIds))
      payload.topicIds = req.body.topicIds.filter(isValidId);

    const updated = await Assignment.findByIdAndUpdate(id, payload, { new: true });
    if (!updated) return res.status(404).json({ message: "Ödev tapılmadı" });

    await logActivity(req, {
      type: "Ödev",
      text: `Ödev güncellendi: ${updated.title || updated.group}`,
      entity: { model: "Assignment", id: updated._id },
    });

    res.json({ message: "✅ Güncellendi", assignment: updated });
  } catch (e) {
    console.error("assignment update error:", e);
    res.status(500).json({ message: "Server xətası" });
  }
});

// DELETE
router.delete("/:id", onlyAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: "Yanlış id" });

    const deleted = await Assignment.findByIdAndDelete(id);
    if (!deleted) return res.status(404).json({ message: "Ödev tapılmadı" });

    await logActivity(req, {
      type: "Ödev",
      text: `Ödev silindi: ${deleted.title || deleted.group}`,
      entity: { model: "Assignment", id: deleted._id },
    });

    res.json({ message: "🗑️ Silindi" });
  } catch (e) {
    console.error("assignment delete error:", e);
    res.status(500).json({ message: "Server xətası" });
  }
});

// DETAIL
router.get("/:id", allowGetForAll, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ message: "Yanlış id" });

    const a = await Assignment.findById(id).lean();
    if (!a) return res.status(404).json({ message: "Ödev tapılmadı" });

    const topics = await Topic.find({ _id: { $in: a.topicIds } })
      .select("_id name")
      .lean();
    res.json({ ...a, _id: String(a._id), topics });
  } catch (e) {
    console.error("assignment read error:", e);
    res.status(500).json({ message: "Server xətası" });
  }
});

/**
 * QUESTIONS (+ örnekler)
 * GET /api/assignments/:id/questions?includeExamples=1
 */
router.get("/:id/questions", allowGetForAll, async (req, res) => {
  try {
    const { id } = req.params;
    const includeExamples = String(req.query.includeExamples || "1") === "1";
    if (!isValidId(id)) return res.status(400).json({ message: "Yanlış id" });

    const a = await Assignment.findById(id).lean();
    if (!a) return res.status(404).json({ message: "Ödev tapılmadı" });

    // 1) topicId ile bloklar
    let blocks = await Block.find({ topicId: { $in: a.topicIds } })
      .select("_id blockNumber topicId topic number")
      .lean();

    // 2) legacy fallback
    if (!blocks.length) {
      const topics = await Topic.find({ _id: { $in: a.topicIds } })
        .select("name")
        .lean();
      const names = topics.map((t) => t.name);
      if (names.length) {
        blocks = await Block.find({ topic: { $in: names } })
          .select("_id blockNumber topic number")
          .lean();
      }
    }

    const blockIds = blocks.map((b) => b._id);

    // 3) kategori eşleme — legacy + yeni değerler birlikte kabul
    const CAT = {
      sayisal: ["math", "sayisal", "riyaziyyat"],
      geometri: ["geometry", "geometri"],
      math: ["math", "sayisal", "riyaziyyat"],
      geometry: ["geometry", "geometri"],
    };
    const catSet = a.category ? (CAT[a.category] || [a.category]) : null;

    const qFilter = {
      blockId: { $in: blockIds },
      $or: [{ type: "homework" }, { group: "ev ödevi" }], // “homework” olarak kaydediyoruz
      ...(catSet ? { category: { $in: catSet } } : {}),
    };

    const questions = await Question.find(qFilter)
      .select(
        "_id blockId questionImage imageUrl answerImageUrl answerImage_A answerImage_B answerImage_C answerImage_D answerImage_E type difficulty category correctMulti"
      )
      .lean();

    // örnekler
    let exampleMap = new Map();
    if (includeExamples) {
      const uniqBlockIds = [...new Set(questions.map((q) => String(q.blockId)))];
      await Promise.all(
        uniqBlockIds.map(async (bid) => {
          const ex = await exampleForBlock(bid);
          exampleMap.set(String(bid), ex);
        })
      );
    }

    // format (test / open / multi3) türet
    const isNumeric = (s) => {
      if (typeof s !== "string" && typeof s !== "number") return false;
      const n = Number(s);
      return Number.isFinite(n);
    };

    const payload = questions.map((q) => {
      let format = "test";
      if (q?.correctMulti && (q.correctMulti.q1 || q.correctMulti.q2 || q.correctMulti.q3)) {
        format = "multi3";
      } else if (isNumeric(q.answerImageUrl) && !q.answerImage_A && !q.answerImage_B) {
        format = "open";
      } else {
        format = "test";
      }

      return {
        _id: String(q._id),
        blockId: String(q.blockId),
        type: q.type || "test",
        format, // ✅ frontende net format
        imageUrl: q.questionImage || q.imageUrl || null,
        answerImage_A: q.answerImage_A || null,
        answerImage_B: q.answerImage_B || null,
        answerImage_C: q.answerImage_C || null,
        answerImage_D: q.answerImage_D || null,
        answerImage_E: q.answerImage_E || null,
        correctMulti: q.correctMulti || { q1: [], q2: [], q3: [] },
        difficulty: q.difficulty || null,
        category: q.category || null,
        helpExample: includeExamples ? exampleMap.get(String(q.blockId)) : null,
      };
    });

    res.json({ count: payload.length, items: payload });
  } catch (e) {
    console.error("assignment questions error:", e);
    res.status(500).json({ message: "Server xətası" });
  }
});

module.exports = router;
