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
      enum: ["pitch_performer", "attendee", "investor"],
      required: true,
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

// Preserved unique constraint for eventId + userId (sparse for non-authenticated registrations)
eventRegistrationSchema.index({ eventId: 1, userId: 1 }, { unique: true, sparse: true });

// Composite indexes for efficient querying
eventRegistrationSchema.index({ eventId: 1, email: 1, paymentStatus: 1 });
eventRegistrationSchema.index({ eventId: 1, userId: 1, paymentStatus: 1 });

module.exports = mongoose.model("EventRegistration", eventRegistrationSchema);
