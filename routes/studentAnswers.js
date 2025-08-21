// routes/studentAnswers.js
const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");

const StudentAnswer = require("../models/StudentAnswer");
const Question = require("../models/Question");
const User = require("../models/User");

// ---- Yardımcı: Upsert anahtarı kur (assignmentId varsa dahil et) ----
function upsertFilter(userId, questionId, assignmentId) {
  if (assignmentId && mongoose.Types.ObjectId.isValid(assignmentId)) {
    return { studentId: userId, questionId, assignmentId };
  }
  return { studentId: userId, questionId, assignmentId: { $exists: false } };
}

// ---- Çoklu yardımcılar (multi3) ----
const VALID = new Set(["A", "B", "C", "D", "E"]);
const cleanPick = (arr) =>
  Array.from(new Set((Array.isArray(arr) ? arr : []).filter((x) => VALID.has(x)))).slice(0, 2);

function arrEqSet(a = [], b = []) {
  if (a.length !== b.length) return false;
  const A = new Set(a), B = new Set(b);
  if (A.size !== B.size) return false;
  for (const x of A) if (!B.has(x)) return false;
  return true;
}

function hasOverlap(allArrays) {
  const seen = new Set();
  for (const arr of allArrays) {
    for (const x of arr) {
      if (seen.has(x)) return true;
      seen.add(x);
    }
  }
  return false;
}

async function evaluateCorrectness(questionId, choice, numeric, isBlank, selectedMulti) {
  if (isBlank) return { isBlank: true, isCorrect: null };

  const q = await Question.findById(questionId).lean();
  if (!q) return { isBlank: false, isCorrect: null };

  // ✅ multi3: correctMulti alanı varsa buna göre değerlendir
  if (q.correctMulti && (q.correctMulti.q1 || q.correctMulti.q2 || q.correctMulti.q3)) {
    const sel = selectedMulti || {};
    const p1 = cleanPick(sel.q1);
    const p2 = cleanPick(sel.q2);
    const p3 = cleanPick(sel.q3);

    const blank = p1.length === 0 && p2.length === 0 && p3.length === 0;

    // kural: her alt soruda 1..2 işaret; alt sorular arası overlap olmasın
    const invalidCount =
      p1.length < 1 || p1.length > 2 ||
      p2.length < 1 || p2.length > 2 ||
      p3.length < 1 || p3.length > 2;
    const overlap = hasOverlap([p1, p2, p3]);

    const isCorrect =
      !blank &&
      !invalidCount &&
      !overlap &&
      arrEqSet(p1, cleanPick(q.correctMulti.q1 || [])) &&
      arrEqSet(p2, cleanPick(q.correctMulti.q2 || [])) &&
      arrEqSet(p3, cleanPick(q.correctMulti.q3 || []));

    return { isBlank: blank, isCorrect };
  }

  // klasik test: şık görseli == answerImageUrl ?
  if (choice) {
    const url = q[`answerImage_${choice}`];
    const isCorrect = !!url && !!q.answerImageUrl && url === q.answerImageUrl;
    return { isBlank: false, isCorrect };
  }

  // açık uçlu: sayısal eşitlik (yaklaşık)
  if (numeric != null && numeric !== "") {
    const expected = Number(q.answerImageUrl); // open için doğru sayı burada tutuluyor
    const got = Number(numeric);
    const isCorrect =
      Number.isFinite(expected) &&
      Number.isFinite(got) &&
      Math.abs(expected - got) < 1e-9;
    return { isBlank: false, isCorrect };
  }

  return { isBlank: true, isCorrect: null };
}

// ---- Yardımcı: sorunun doğru şıkkını hesapla (admin raporu için) ----
function correctLetterOf(q) {
  if (!q || !q.answerImageUrl) return null;
  for (const k of ["A", "B", "C", "D", "E"]) {
    if (q[`answerImage_${k}`] && q[`answerImage_${k}`] === q.answerImageUrl) {
      return k;
    }
  }
  return null;
}

/**
 * (Öğrenci) Tek cevap kaydet (UPSERT)
 * body: {
 *   questionId, assignmentId?,
 *   choice?, numeric?, isBlank?,
 *   selectedMulti? | multi3? { q1:[], q2:[], q3:[] }   // ✅ multi3 için (iki isimden birini kabul eder)
 * }
 */
async function submitHandler(req, res) {
  try {
    // frontend hem "selectedMulti" hem "multi3" ismiyle gelebilir -> ikisini de destekle
    const {
      questionId,
      assignmentId,
      isBlank = false,
      choice,
      numeric,
      selectedMulti,
      multi3,
    } = req.body;

    if (!req.user?.id) return res.status(401).json({ message: "Giriş lazımdır" });
    if (!mongoose.Types.ObjectId.isValid(questionId))
      return res.status(400).json({ message: "Yanlış questionId" });
    if (assignmentId && !mongoose.Types.ObjectId.isValid(assignmentId))
      return res.status(400).json({ message: "Yanlış assignmentId" });

    const pickedMulti = selectedMulti || multi3 || null;

    const evalRes = await evaluateCorrectness(
      questionId, choice, numeric, isBlank, pickedMulti
    );
    const filter = upsertFilter(
      req.user.id,
      new mongoose.Types.ObjectId(questionId),
      assignmentId
    );

    const payload = {
      studentId: req.user.id,
      questionId,
      assignmentId: assignmentId || undefined,
      isBlank: !!evalRes.isBlank,
      isCorrect: evalRes.isBlank ? null : !!evalRes.isCorrect,
      choice: evalRes.isBlank ? null : choice ?? null,
      numeric: evalRes.isBlank ? null : numeric ?? null,
      // İsterseniz şemaya eklerseniz burada da saklayabilirsiniz:
      // selectedMulti: evalRes.isBlank ? null : (pickedMulti || null),
    };

    const doc = await StudentAnswer.findOneAndUpdate(
      filter,
      { $set: payload },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    res.json({ message: "✅ Kaydedildi", answer: doc });
  } catch (e) {
    console.error("student-answers submit error:", e);
    res.status(500).json({ message: "Server xətası", error: e.message });
  }
}
router.post("/", submitHandler);
router.post("/submit", submitHandler);

/**
 * (Öğrenci) TOPLU gönderim
 * body: {
 *   assignmentId,
 *   items: [{
 *     questionId, choice?, numeric?, isBlank?,
 *     selectedMulti? | multi3? { q1:[], q2:[], q3:[] }   // ✅ multi3 için
 *   }, ...]
 * }
 */
router.post("/batch", async (req, res) => {
  try {
    if (!req.user?.id) return res.status(401).json({ message: "Giriş lazımdır" });
    const { assignmentId, items } = req.body;
    if (assignmentId && !mongoose.Types.ObjectId.isValid(assignmentId))
      return res.status(400).json({ message: "Yanlış assignmentId" });
    if (!Array.isArray(items) || !items.length)
      return res.status(400).json({ message: "items boş ola bilməz" });

    const results = [];
    for (const it of items) {
      const {
        questionId,
        choice,
        numeric,
        isBlank = false,
        selectedMulti,
        multi3,
      } = it || {};
      if (!mongoose.Types.ObjectId.isValid(questionId)) continue;

      const pickedMulti = selectedMulti || multi3 || null;

      const evalRes = await evaluateCorrectness(
        questionId, choice, numeric, isBlank, pickedMulti
      );
      const filter = upsertFilter(
        req.user.id,
        new mongoose.Types.ObjectId(questionId),
        assignmentId
      );
      const payload = {
        studentId: req.user.id,
        questionId,
        assignmentId: assignmentId || undefined,
        isBlank: !!evalRes.isBlank,
        isCorrect: evalRes.isBlank ? null : !!evalRes.isCorrect,
        choice: evalRes.isBlank ? null : choice ?? null,
        numeric: evalRes.isBlank ? null : numeric ?? null,
        // selectedMulti: evalRes.isBlank ? null : (pickedMulti || null),
      };

      const doc = await StudentAnswer.findOneAndUpdate(
        filter,
        { $set: payload },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      results.push({
        questionId: String(doc.questionId),
        isCorrect: doc.isCorrect,
        isBlank: doc.isBlank,
      });
    }

    res.json({ message: "✅ Toplu kaydedildi", results });
  } catch (e) {
    console.error("student-answers batch error:", e);
    res.status(500).json({ message: "Server xətası", error: e.message });
  }
});

/**
 * Özet (mevcut)
 * GET /api/student-answers/summary?group=11/C&assignmentId=...
 */
router.get("/summary", async (req, res) => {
  try {
    const { group, assignmentId } = req.query;
    if (!group?.trim())
      return res.status(400).json({ message: "group lazımdır" });

    const students = await User.find({
      role: { $ne: "admin" },
      group: group.trim(),
    })
      .select("_id firstName lastName username")
      .lean();

    if (!students.length) return res.json([]);

    const ids = students.map((s) => s._id);
    const q = { studentId: { $in: ids } };
    if (assignmentId && mongoose.Types.ObjectId.isValid(assignmentId))
      q.assignmentId = new mongoose.Types.ObjectId(assignmentId);
    q.$or = [{ isBlank: true }, { isCorrect: false }];

    const list = await StudentAnswer.find(q)
      .select("studentId isBlank isCorrect questionId createdAt")
      .lean();

    const map = new Map();
    for (const a of list) {
      const k = String(a.studentId);
      if (!map.has(k)) map.set(k, { wrong: 0, blank: 0, latest: a.createdAt });
      const stat = map.get(k);
      if (a.isBlank) stat.blank++;
      else if (a.isCorrect === false) stat.wrong++;
      if (!stat.latest || a.createdAt > stat.latest) stat.latest = a.createdAt;
    }

    const out = students.map((s) => {
      const k = String(s._id);
      const stat = map.get(k) || { wrong: 0, blank: 0, latest: null };
      return {
        student: {
          id: s._id,
          name: `${s.firstName} ${s.lastName}`,
          username: s.username,
        },
        wrong: stat.wrong,
        blank: stat.blank,
        latest: stat.latest,
      };
    });

    res.json(out);
  } catch (e) {
    console.error("student-answers summary error:", e);
    res.status(500).json({ message: "Server xətası", error: e.message });
  }
});

/**
 * (ADMIN) Hatalar ve boşlar listesi (detay)
 * GET /api/student-answers/mistakes?assignmentId=...&group=11/C
 */
router.get("/mistakes", async (req, res) => {
  try {
    if (req.user?.role !== "admin") {
      return res.status(403).json({ message: "Yalnız admin icazəlidir" });
    }

    const { assignmentId, group } = req.query;
    if (!assignmentId || !mongoose.Types.ObjectId.isValid(assignmentId)) {
      return res.status(400).json({ message: "assignmentId lazımdır və düzgün olmalıdır" });
    }
    if (!group?.trim()) {
      return res.status(400).json({ message: "group lazımdır" });
    }

    // Grup öğrencileri
    const students = await User.find({
      role: { $ne: "admin" },
      group: group.trim(),
    })
      .select("_id firstName lastName username")
      .lean();

    if (!students.length) return res.json([]);

    const studentIds = students.map((s) => s._id);

    // Bu assignment’a ait BOS veya YANLIŞ cevaplar
    const answers = await StudentAnswer.find({
      assignmentId: new mongoose.Types.ObjectId(assignmentId),
      studentId: { $in: studentIds },
      $or: [{ isBlank: true }, { isCorrect: false }],
    })
      .select("studentId questionId isBlank isCorrect choice numeric")
      .lean();

    if (!answers.length) {
      return res.json(
        students.map((s) => ({
          student: {
            id: s._id,
            name: `${s.firstName} ${s.lastName}`,
            username: s.username,
          },
          items: [],
        }))
      );
    }

    // İlgili tüm soruları fetch et (tek seferde)
    const questionIds = [...new Set(answers.map((a) => String(a.questionId)))];
    const questions = await Question.find({
      _id: { $in: questionIds.map((id) => new mongoose.Types.ObjectId(id)) },
    })
      .select(
        "_id imageUrl type answerImageUrl answerImage_A answerImage_B answerImage_C answerImage_D answerImage_E"
      )
      .lean();

    const qById = new Map(questions.map((q) => [String(q._id), q]));

    // Öğrenci bazlı grupla
    const bucket = new Map(); // sid -> { student, items[] }
    const sById = new Map(
      students.map((s) => [
        String(s._id),
        { id: s._id, name: `${s.firstName} ${s.lastName}`, username: s.username },
      ])
    );

    for (const a of answers) {
      const sid = String(a.studentId);
      if (!bucket.has(sid)) bucket.set(sid, { student: sById.get(sid), items: [] });

      const q = qById.get(String(a.questionId)) || null;
      const correct = q ? correctLetterOf(q) : null;

      bucket.get(sid).items.push({
        questionId: String(a.questionId),
        type: q?.type || "test",
        isBlank: !!a.isBlank,
        isCorrect: a.isCorrect,
        selectedChoice: a.choice || null,
        numeric: a.numeric ?? null,
        correctLetter: correct,
        questionImage: q?.imageUrl || null,
        answers: q
          ? {
              A: q.answerImage_A || null,
              B: q.answerImage_B || null,
              C: q.answerImage_C || null,
              D: q.answerImage_D || null,
              E: q.answerImage_E || null,
            }
          : { A: null, B: null, C: null, D: null, E: null },
      });
    }

    const out = Array.from(bucket.values()).sort((a, b) =>
      (a.student?.name || "").localeCompare(b.student?.name || "", "tr")
    );

    res.json(out);
  } catch (e) {
    console.error("student-answers mistakes error:", e);
    res.status(500).json({ message: "Server xətası", error: e.message });
  }
});

module.exports = router;
