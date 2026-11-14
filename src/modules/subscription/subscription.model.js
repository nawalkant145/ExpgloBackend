const mongoose = require("mongoose");

                                                                            
                                                                     
const subscriptionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    planId: { type: String, required: true },
    itemType: { type: String, enum: ["subscription", "addon"], default: "subscription" },
    addonId: { type: String, default: "" },
    amount: { type: Number, required: true },       
    durationDays: { type: Number, required: true },

    orderId: { type: String, default: "" },
    paymentSessionId: { type: String, default: "" },
    cfPaymentId: { type: String, default: "" },
    razorpayOrderId: { type: String, default: "" },
    razorpayPaymentId: { type: String, default: "" },
    razorpaySignature: { type: String, default: "" },

    status: {
      type: String,
      enum: ["pending", "active", "failed"],
      default: "pending",
      index: true,
    },
    startedAt: { type: Date },
    expiresAt: { type: Date },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Subscription", subscriptionSchema);
