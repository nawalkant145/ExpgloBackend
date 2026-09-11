const mongoose = require("mongoose");

const postSchema = new mongoose.Schema(
  {
    authorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ["images", "text", "investment_intent", "intent"],
      default: "images",
    },
    images: [{ type: String }],                           
    imageKeys: [{ type: String }],
    caption: { type: String, default: "", maxlength: 2200 },
    link: { type: String, default: "" },
    hashtags: [{ type: String }],
    investmentCapacity: { type: String, default: "" },
    targetSectors: [{ type: String }],
    targetStages: [{ type: String }],
    validityDays: { type: Number, default: 30 },
    validUntil: { type: Date },
    likes: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    saves: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    commentCount: { type: Number, default: 0 },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true },
);

postSchema.index({ authorId: 1, createdAt: -1 });
postSchema.index({ createdAt: -1 });

module.exports = mongoose.model("Post", postSchema);
