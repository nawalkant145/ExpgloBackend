const mongoose = require("mongoose");

const sanitizeUnverifiedUsers = async () => {
  try {
    const User = require("../modules/user/user.model");
    const res = await User.updateMany(
      {
        role: "founder",
        kycStatus: { $ne: "approved" },
        companyVerificationStatus: { $ne: "approved" },
        "documents.status": { $ne: "approved" },
        $or: [{ isVerified: true }, { verifiedBadge: true }],
      },
      {
        $set: {
          isVerified: false,
          verifiedBadge: false,
          identityVerified: false,
          isBusinessVerified: false,
        },
      }
    );
    if (res.modifiedCount > 0) {
      console.log(`🧹 Sanitized ${res.modifiedCount} unverified founder accounts (removed green tick/isVerified)`);
    }
  } catch (err) {
    console.error("⚠️ Error sanitizing unverified users:", err.message);
  }
};

const connectDB = async () => {
  try {
    const conn = await mongoose.connect(process.env.MONGODB_URI, {
      autoIndex: process.env.NODE_ENV !== "production",
      maxPoolSize: 20,
      minPoolSize: 5,
    });
    console.log(`✅ MongoDB connected: ${conn.connection.host}`);
    sanitizeUnverifiedUsers().catch(() => {});
  } catch (error) {
    console.error(`❌ MongoDB connection failed: ${error.message}`);
    process.exit(1);
  }
};

mongoose.connection.on("disconnected", () => {
  console.warn("⚠️  MongoDB disconnected");
});

mongoose.connection.on("error", (err) => {
  console.error("❌ MongoDB error:", err.message);
});

module.exports = connectDB;
