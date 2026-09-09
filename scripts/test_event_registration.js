const path = require("path");
const projectRoot = path.join(__dirname, "..");
process.chdir(projectRoot);

const mongoose = require("mongoose");
const eventService = require("../src/modules/event/event.service");
const Event = require("../src/modules/event/event.model");
const EventRegistration = require("../src/modules/event/eventRegistration.model");
const razorpayService = require("../src/modules/payment/razorpay.service");

// Mock Razorpay Service methods for testing verification
razorpayService.verifySignature = (orderId, paymentId, signature) => {
  return signature === "valid_signature_mock";
};

razorpayService.fetchOrder = async (orderId) => {
  if (orderId.includes("pitch")) return { id: orderId, amount: 99900 };
  if (orderId.includes("attendee")) return { id: orderId, amount: 49900 };
  if (orderId.includes("investor")) return { id: orderId, amount: 199900 };
  return { id: orderId, amount: 99900 };
};

razorpayService.fetchPayment = async (paymentId) => {
  if (paymentId.includes("mismatch")) {
    return { id: paymentId, status: "captured", amount: 12300, order_id: "order_pitch" };
  }
  if (paymentId.includes("pitch")) return { id: paymentId, status: "captured", amount: 99900, order_id: "order_pitch" };
  if (paymentId.includes("attendee")) return { id: paymentId, status: "captured", amount: 49900, order_id: "order_attendee" };
  if (paymentId.includes("investor")) return { id: paymentId, status: "captured", amount: 199900, order_id: "order_investor" };
  return { id: paymentId, status: "captured", amount: 99900, order_id: "order_mock" };
};

async function runVerificationTests() {
  console.log("\n=======================================================");
  console.log("  RAZORPAY AMOUNT VERIFICATION & FULFILLMENT TEST SUITE  ");
  console.log("=======================================================\n");

  let passesPassed = true;

  const mockEventId = new mongoose.Types.ObjectId();
  const mockEvent = {
    _id: mockEventId,
    title: "National Pitch Summit 2026",
    registeredCount: 0,
    save: async function () {
      return this;
    },
  };

  Event.findById = async () => mockEvent;
  Event.updateOne = async () => ({ modifiedCount: 1 });
  EventRegistration.countDocuments = async () => 1;

  // 1. Test Pitch Performer (₹999 = 99900 paise)
  console.log("1. Testing Pitch Performer Pass (₹999 -> 99900 paise)...");
  const pitchReg = {
    _id: new mongoose.Types.ObjectId(),
    eventId: mockEventId,
    fullName: "Founder One",
    email: "founder1@example.com",
    phoneNumber: "9876543210",
    participantType: "founder",
    selectedPass: "pitch_performer",
    amount: 999,
    orderId: "order_pitch",
    paymentStatus: "pending",
    registrationStatus: "pending",
    receipt: "rcpt_pitch",
    save: async function () {
      return this;
    },
  };

  EventRegistration.findOne = async () => pitchReg;

  const pitchRes = await eventService.verifyAndFulfillRegistration({
    razorpay_order_id: "order_pitch",
    razorpay_payment_id: "pay_pitch",
    razorpay_signature: "valid_signature_mock",
    registrationId: pitchReg._id,
  });

  if (pitchRes.success && pitchReg.paymentStatus === "paid" && pitchReg.registrationStatus === "confirmed") {
    console.log("  ✅ Pitch Performer (₹999) verification & fulfillment succeeded!");
  } else {
    console.error("  ❌ Pitch Performer verification failed:", pitchRes);
    passesPassed = false;
  }

  // 2. Test Attendee Pass (₹499 = 49900 paise)
  console.log("\n2. Testing Attendee Pass (₹499 -> 49900 paise)...");
  const attendeeReg = {
    _id: new mongoose.Types.ObjectId(),
    eventId: mockEventId,
    fullName: "Attendee One",
    email: "attendee1@example.com",
    phoneNumber: "9876543210",
    participantType: "founder",
    selectedPass: "attendee",
    amount: 499,
    orderId: "order_attendee",
    paymentStatus: "pending",
    registrationStatus: "pending",
    receipt: "rcpt_attendee",
    save: async function () {
      return this;
    },
  };

  EventRegistration.findOne = async () => attendeeReg;

  const attendeeRes = await eventService.verifyAndFulfillRegistration({
    razorpay_order_id: "order_attendee",
    razorpay_payment_id: "pay_attendee",
    razorpay_signature: "valid_signature_mock",
    registrationId: attendeeReg._id,
  });

  if (attendeeRes.success && attendeeReg.paymentStatus === "paid") {
    console.log("  ✅ Attendee Pass (₹499) verification & fulfillment succeeded!");
  } else {
    console.error("  ❌ Attendee Pass verification failed:", attendeeRes);
    passesPassed = false;
  }

  // 3. Test Investor Pass (₹1,999 = 199900 paise)
  console.log("\n3. Testing Investor Pass (₹1,999 -> 199900 paise)...");
  const investorReg = {
    _id: new mongoose.Types.ObjectId(),
    eventId: mockEventId,
    fullName: "Investor One",
    email: "investor1@example.com",
    phoneNumber: "9876543210",
    participantType: "investor",
    selectedPass: "investor",
    amount: 1999,
    orderId: "order_investor",
    paymentStatus: "pending",
    registrationStatus: "pending",
    receipt: "rcpt_investor",
    save: async function () {
      return this;
    },
  };

  EventRegistration.findOne = async () => investorReg;

  const investorRes = await eventService.verifyAndFulfillRegistration({
    razorpay_order_id: "order_investor",
    razorpay_payment_id: "pay_investor",
    razorpay_signature: "valid_signature_mock",
    registrationId: investorReg._id,
  });

  if (investorRes.success && investorReg.paymentStatus === "paid") {
    console.log("  ✅ Investor Pass (₹1,999) verification & fulfillment succeeded!");
  } else {
    console.error("  ❌ Investor Pass verification failed:", investorRes);
    passesPassed = false;
  }

  // 4. Test Amount Mismatch Rejection
  console.log("\n4. Testing Amount Mismatch Rejection...");
  process.env.RAZORPAY_KEY_ID = "mock_key";
  process.env.RAZORPAY_KEY_SECRET = "mock_secret";

  const mismatchReg = {
    _id: new mongoose.Types.ObjectId(),
    eventId: mockEventId,
    selectedPass: "pitch_performer",
    amount: 999,
    orderId: "order_pitch",
    paymentStatus: "pending",
    save: async function () {
      return this;
    },
  };

  EventRegistration.findOne = async () => mismatchReg;

  try {
    await eventService.verifyAndFulfillRegistration({
      razorpay_order_id: "order_pitch",
      razorpay_payment_id: "pay_mismatch",
      razorpay_signature: "valid_signature_mock",
      registrationId: mismatchReg._id,
    });
    console.error("  ❌ Amount mismatch test failed: Error was not thrown!");
    passesPassed = false;
  } catch (err) {
    if (err.message.includes("mismatch")) {
      console.log("  ✅ Amount mismatch correctly caught and rejected:", err.message);
    } else {
      console.error("  ❌ Unexpected error:", err.message);
      passesPassed = false;
    }
  }

  console.log("\n=======================================================");
  if (passesPassed) {
    console.log("  ALL PAYMENT VERIFICATION & AMOUNT TESTS PASSED ");
  } else {
    console.log("  SOME PAYMENT VERIFICATION TESTS FAILED ");
    process.exit(1);
  }
  console.log("=======================================================\n");
}

runVerificationTests().catch((err) => {
  console.error("Verification test error:", err);
  process.exit(1);
});
