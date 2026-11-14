const asyncHandler = require("../../utils/asyncHandler");
const ApiResponse = require("../../utils/ApiResponse");
const paymentService = require("./payment.service");

const createCourseOrder = asyncHandler(async (req, res) => {
  const result = await paymentService.createCourseOrder(req.user, req.body.courseId);
  res.status(201).json(new ApiResponse(201, result, "Cashfree payment order created successfully"));
});

const guestCreateCourseOrder = asyncHandler(async (req, res) => {
  const result = await paymentService.guestCreateCourseOrder(req.body.courseId);
  res.status(201).json(new ApiResponse(201, result, "Guest Cashfree payment order created successfully"));
});

const verifyPayment = asyncHandler(async (req, res) => {
  const result = await paymentService.verifyAndFulfill(req.user || null, req.body);
  res.json(new ApiResponse(200, result, "Cashfree payment verified and enrollment processed successfully"));
});

const cashfreeWebhook = asyncHandler(async (req, res) => {
  const signature = req.headers["x-webhook-signature"] || req.headers["x-razorpay-signature"];
  const timestamp = req.headers["x-webhook-timestamp"] || "";
  const result = await paymentService.handleWebhook(req.body, signature, timestamp);
  res.json({ ok: true, ...result });
});

const razorpayWebhook = cashfreeWebhook;

const claimPurchase = asyncHandler(async (req, res) => {
  const enrollment = await paymentService.claimPurchase(req.user, req.body.claimToken);
  res.json(new ApiResponse(200, { enrollment }, "Pending purchase successfully claimed and enrolled"));
});

module.exports = {
  createCourseOrder,
  guestCreateCourseOrder,
  verifyPayment,
  cashfreeWebhook,
  razorpayWebhook,
  claimPurchase,
};
