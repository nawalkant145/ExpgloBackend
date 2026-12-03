const mongoose = require("mongoose");

const paymentSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
    courseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Course",
      required: true,
      index: true,
    },

    orderId: {
      type: String,
      required: true,
      index: true,
      trim: true,
    },
    razorpayOrderId: {
      type: String,
      sparse: true,
      trim: true,
    },
    paymentSessionId: {
      type: String,
      default: "",
    },
    environment: {
      type: String,
      enum: ["sandbox", "production"],
    },
    paymentId: {
      type: String,
      sparse: true,
      trim: true,
    },
    cfPaymentId: {
      type: String,
      sparse: true,
      trim: true,
    },
    razorpayPaymentId: {
      type: String,
      sparse: true,
      trim: true,
    },
    signature: {
      type: String,
      default: "",
    },
    razorpaySignature: {
      type: String,
      default: "",
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    currency: {
      type: String,
      default: "INR",
      uppercase: true,
    },
    status: {
      type: String,
      enum: ["created", "authorized", "captured", "paid", "failed", "claimed", "refunded"],
      default: "created",
      index: true,
    },
    paymentMethod: {
      type: String,
      default: "Cashfree Checkout",
    },
    receipt: {
      type: String,
      default: "",
    },
    verifiedAt: {
      type: Date,
      default: null,
    },
    capturedAt: {
      type: Date,
      default: null,
    },
    enrollmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Enrollment",
      default: null,
    },
    isGuest: {
      type: Boolean,
      default: false,
    },
    claimToken: {
      type: String,
      sparse: true,
      index: true,
    },
    claimedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    claimedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Payment", paymentSchema);
