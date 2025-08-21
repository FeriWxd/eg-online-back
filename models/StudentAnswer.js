// models/StudentAnswer.js
const mongoose = require("mongoose");

const StudentAnswerSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    questionId: { type: mongoose.Schema.Types.ObjectId, ref: "Question", required: true, index: true },

    // Ödev ataması varsa (opsiyonel)
    assignmentId: { type: mongoose.Schema.Types.ObjectId, ref: "Assignment", default: null, index: true },

    // Cevap durumu
    isBlank: { type: Boolean, default: false },    // boş bıraktı mı
    isCorrect: { type: Boolean, default: null },   // doğru/yanlış (null = değerlendirilmemiş/boş)

    // Test için
    choice: { type: String, enum: ["A", "B", "C", "D", "E", null], default: null },

    // Açık uçlu için
    numeric: { type: Number, default: null },
  },
  { timestamps: true }
);

// Aynı öğrenci + aynı soru (+ aynı assignment) kombinasyonu tek olsun.
// assignmentId null olabilir; bu yüzden iki ayrı partial unique index tanımlıyoruz:
StudentAnswerSchema.index(
  { studentId: 1, questionId: 1, assignmentId: 1 },
  {
    unique: true,
    partialFilterExpression: { assignmentId: { $type: "objectId" } },
  }
);
StudentAnswerSchema.index(
  { studentId: 1, questionId: 1 },
  {
    unique: true,
    partialFilterExpression: { assignmentId: { $exists: false } },
  }
);

module.exports = mongoose.model("StudentAnswer", StudentAnswerSchema);
