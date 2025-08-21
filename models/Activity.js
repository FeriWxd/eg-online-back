// models/Activity.js
const mongoose = require("mongoose");

const ActivitySchema = new mongoose.Schema(
  {
    type: { type: String, required: true }, // "Soru", "Ödev", "Kullanıcı", "Grup", "Blok", "Konu", "Sınav" ...
    text: { type: String, required: true }, // “Kesirler – Blok 4” sorusu güncellendi.
    user: {
      id: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      username: String,
      firstName: String,
      lastName: String,
      role: String,
    },
    entity: {
      model: String, // "Question", "Topic", "Block", "User" ...
      id: { type: mongoose.Schema.Types.ObjectId },
      title: String, // başlık/isim
      extra: mongoose.Schema.Types.Mixed,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Activity", ActivitySchema);
