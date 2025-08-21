// models/Assignment.js
const mongoose = require("mongoose");

const AssignmentSchema = new mongoose.Schema(
  {
    // Hangi gruba verildi (örn: "11/C")
    group: { type: String, required: true, index: true, trim: true },

    // Birden çok konu seçilebiliyor
    topicIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Topic", required: true }],

    // İsteğe bağlı başlık / açıklama / teslim tarihi
    title: { type: String, default: "" },
    note: { type: String, default: "" },
    dueDate: { type: String, default: "" }, // YYYY-MM-DD string olarak tutmak pratik

    // Kategori: "sayisal" | "geometri" (frontend’de işine yarayabilir)
    category: { type: String, enum: ["sayisal", "geometri"], default: "sayisal" },

    // Aktif mi (listelemede filtreliyoruz)
    active: { type: Boolean, default: true },

    // Kim aktifleştirdi
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

// Bir gruba aynı anda çok sayıda ödev olabilir, özel kısıtlama koymuyoruz.
// İstersen gruba + dueDate’e unique koyabilirsin.

module.exports = mongoose.model("Assignment", AssignmentSchema);
