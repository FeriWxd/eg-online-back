// models/Question.js
const mongoose = require("mongoose");

const LETTERS = ["A", "B", "C", "D", "E"];

// Çoklu alt soru (multi3) – her alt soru için en fazla 2 doğru harf.
// Ayrıca toplamda harfler alt sorular arasında çakışmamalı.
const CorrectMultiSchema = new mongoose.Schema(
  {
    q1: [{ type: String, enum: LETTERS }],
    q2: [{ type: String, enum: LETTERS }],
    q3: [{ type: String, enum: LETTERS }],
  },
  { _id: false }
);

// Toplam doğrulama (opsiyonel ama faydalı)
CorrectMultiSchema.path("q1").validate(function () {
  const a = new Set(this.q1 || []);
  return a.size <= 2;
}, "q1 en fazla iki doğru içerebilir.");

CorrectMultiSchema.path("q2").validate(function () {
  const a = new Set(this.q2 || []);
  return a.size <= 2;
}, "q2 en fazla iki doğru içerebilir.");

CorrectMultiSchema.path("q3").validate(function () {
  const a = new Set(this.q3 || []);
  return a.size <= 2;
}, "q3 en fazla iki doğru içerebilir.");

CorrectMultiSchema.pre("validate", function (next) {
  const used = new Set();
  for (const arr of [this.q1 || [], this.q2 || [], this.q3 || []]) {
    for (const ch of arr) {
      if (used.has(ch)) {
        return next(new Error("Aynı harf birden fazla alt soruda kullanılamaz."));
      }
      used.add(ch);
    }
  }
  next();
});

const QuestionSchema = new mongoose.Schema(
  {
    // Konum
    blockId: { type: mongoose.Schema.Types.ObjectId, ref: "Block", required: true },
    topic: { type: String, default: "legacy" },
    blockNumber: { type: Number, default: 0 },

    // Soru görseli
    imageUrl: { type: String, required: true },

    // TEST için doğru cevabın görseli (OPEN için: geçmişte sayı string’i olarak da tutuluyordu)
    answerImageUrl: { type: String, default: null },

    // Şık görselleri (opsiyonel)
    answerImage_A: { type: String, default: null },
    answerImage_B: { type: String, default: null },
    answerImage_C: { type: String, default: null },
    answerImage_D: { type: String, default: null },
    answerImage_E: { type: String, default: null },

    // “örnek” / “ev ödevi”
    type: { type: String, enum: ["example", "homework"], required: true },

    difficulty: { type: String, enum: ["easy", "medium", "hard"], default: "easy" },

    // ❗ KATEGORİ: hem EN hem TR değerleri kabul et
    category: {
      type: String,
      enum: ["math", "geometry", "sayisal", "geometri"],
      default: "math",
    },

    // ✅ multi3 için doğru kümeler
    correctMulti: {
      type: CorrectMultiSchema,
      default: () => ({ q1: [], q2: [], q3: [] }),
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Question", QuestionSchema);
