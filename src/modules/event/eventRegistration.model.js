const mongoose = require("mongoose");

const eventRegistrationSchema = new mongoose.Schema(
  {
    eventId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Event",
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
    fullName: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    phoneNumber: {
      type: String,
      required: true,
      trim: true,
    },
    participantType: {
      type: String,
      enum: ["founder", "investor"],
      required: true,
      index: true,
    },
    selectedPass: {
      type: String,
      required: true,
      trim: true,
      index: true,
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
    orderId: {
      type: String,
      required: true,
      index: true,
    },
    paymentSessionId: {
      type: String,
      default: "",
    },
    cfPaymentId: {
      type: String,
      default: "",
      index: true,
    },
    paymentId: {
      type: String,
      default: "",
      index: true,
    },
    razorpaySignature: {
      type: String,
      default: "",
    },
    receipt: {
      type: String,
      default: "",
    },
    quantity: {
      type: Number,
      default: 1,
      min: 1,
    },
    paymentStatus: {
      type: String,
      enum: ["pending", "paid", "failed"],
      default: "pending",
      index: true,
    },
    registrationStatus: {
      type: String,
      enum: ["pending", "confirmed", "cancelled"],
      default: "pending",
      index: true,
    },
    registeredAt: {
      type: Date,
      default: Date.now,
    },
    paidAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

// Index for eventId + userId (non-unique to allow booking multiple tickets for the same event)
eventRegistrationSchema.index({ eventId: 1, userId: 1 });

// Composite indexes for efficient querying
eventRegistrationSchema.index({ eventId: 1, email: 1, paymentStatus: 1 });
eventRegistrationSchema.index({ eventId: 1, userId: 1, paymentStatus: 1 });

const EventRegistration = mongoose.model("EventRegistration", eventRegistrationSchema);

// Safely drop legacy unique index eventId_1_userId_1 if present in MongoDB collection
EventRegistration.collection?.dropIndex("eventId_1_userId_1").catch(() => {});

module.exports = EventRegistration;
